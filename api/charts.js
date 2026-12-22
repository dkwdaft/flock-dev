import { liveTable, observeTableRenames, observeTables, tableLabel } from './tables.js';
import { followTable } from './tableViews.js';
import { meshRect } from './boards.js';
import {
  labelAnchor,
  percentText,
  PIE_COUNT_ROWS,
  PIE_DEFAULT_COLOURS,
  PIE_EMPTY_COLOUR,
  PIE_RADIUS,
  PIE_THICKNESS,
  pieGeometry,
  pieSlices,
} from './piegeometry.js';
import {
  iconDepth,
  outlineLayout,
  PICTOGRAM_EACH,
  PICTOGRAM_LAYOUTS,
  PICTOGRAM_NONE,
  PICTOGRAM_SHAPES,
  PICTOGRAM_SIZE,
  pictogramGeometry,
  pictogramLayout,
  pictogramRows,
} from './pictogramgeometry.js';
import { BAR_LAYOUTS, BAR_SIZE, barLayout, barRows } from './bargeometry.js';
import {
  LINE_CHART_COLOUR,
  LINE_CHART_SIZE,
  LINE_CHART_WIDTH,
  lineChartLayout,
  lineChartRows,
} from './linechartgeometry.js';
import { tableColumnIndex } from './chartrows.js';
import { copyScale } from './copies.js';
import { createHullShape } from './physics.js';
import { AXIS_COLOUR, AXIS_THICKNESS, AXIS_TITLES, axisGeometry } from './axisgeometry.js';
import { TEXTURE_TILE_SIZE } from '../config.js';
import {
  registerUITable,
  setUIControlHidden,
  unregisterUIControl,
} from '../accessibility/uiA11y.js';
import { translate } from '../main/translation.js';
import {
  createLabel,
  disposeLabel,
  excludeFromEffects,
  fitLabel,
  LABEL_GAP_SHARE,
  LABEL_HIDE_DISTANCE,
  labelPixels,
  paintLabel,
  sameContent,
  shortLabel,
  whenLabelFontReady,
  worldPerPixel,
} from './dataLabels.js';

let flock;

export function setFlockReference(ref) {
  flock = ref;
}

const REDRAW_INTERVAL = 100;

const charts = new Map();
const dirty = new Set();
let redrawTimer = null;
let stopObserving = null;

const size = (value, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
};

const chartKey = (chart, parts) =>
  JSON.stringify([chart.table, chart.labelColumn, chart.sizes, chart.title, ...parts]);

function pieData(pie) {
  return liveTable(pie.table) ?? { columns: [], rows: [] };
}

function paintColours(pie, slices) {
  const override = pie.mesh.metadata?.pieColours;
  const colours = slices.length
    ? slices.map((slice, i) => {
        if (!override || (slice.other && i >= override.length)) return slice.colour;
        return override[i % override.length];
      })
    : [PIE_EMPTY_COLOUR];
  return colours.map((c) => flock.BABYLON.Color3.FromHexString(flock.getColorFromString(c)));
}

function vertexColours(pie, slices, sliceIndex) {
  const palette = paintColours(pie, slices);
  const data = new Float32Array(sliceIndex.length * 4);
  sliceIndex.forEach((slice, i) => {
    const c = palette[slice];
    data.set([c.r, c.g, c.b, 1], i * 4);
  });
  return data;
}

const isBoxed = (slice) => typeof slice.ticked === 'boolean';

function sliceContent(slice) {
  const percent = percentText(slice.fraction);
  return isBoxed(slice)
    ? { text: percent, ticked: slice.ticked }
    : { text: `${shortLabel(slice.label)} ${percent}` };
}

function sliceName(slice) {
  if (!isBoxed(slice)) return slice.label;
  return translate(slice.ticked ? 'table_checkbox_ticked' : 'table_checkbox_unticked');
}

function chartLabel(chart, part, content, metadata) {
  const name = `${chart.mesh.name}_${part}`;
  const kept = chart.spareLabels.get(name);
  if (!kept) return createLabel(name, content, { parent: chart.mesh, metadata });
  chart.spareLabels.delete(name);
  if (!sameContent(kept.content, content)) {
    kept.content = content;
    Object.assign(kept.plane.metadata, metadata);
    paintLabel(kept, kept.font ?? labelPixels());
  }
  return kept;
}

function renewLabels(chart, makeLabels) {
  chart.spareLabels = new Map(chart.labelParts.map((label) => [label.plane.name, label]));
  chart.labelParts = makeLabels();
  for (const label of chart.spareLabels.values()) disposeLabel(label);
  chart.spareLabels = null;
}

function addLabel(pie, slice, index) {
  const label = chartLabel(pie, `label${index}`, sliceContent(slice), { pieLabel: true });
  return Object.assign(label, { slice });
}

const TITLE_FONT_SHARE = 1.2;
const TITLE_ROOM = 2;
const TITLE_VIEW_SHARE = 0.9;
const TITLE_NUDGE_SHARE = 0.25;
const MAX_TITLE_CHARACTERS = 60;

function readChartTitle(chart, options) {
  if ('title' in options) chart.title = String(options.title ?? '').trim();
}

function chartTitle(chart, place) {
  if (!chart.title) return [];
  const label = addPictogramLabel(
    chart,
    'title',
    shortLabel(chart.title, MAX_TITLE_CHARACTERS),
    place
  );
  return [Object.assign(label, { fontShare: TITLE_FONT_SHARE })];
}

function topTitle(chart, top) {
  return chartTitle(chart, {
    x: chart.layout.start + chart.layout.width / 2,
    y: top,
    start: chart.layout.start,
    side: 'above',
    clear: true,
    room: chart.size * TITLE_ROOM,
    title: true,
    main: true,
  });
}

const meshTop = (mesh) => mesh.getBoundingInfo().boundingBox.maximum.y;

const viewUnit = (label, unit, engine) =>
  unit * Math.min(1, (engine.getRenderWidth() * TITLE_VIEW_SHARE) / label.layout.bubbleWidth);

let worldScale = null;
let basePoint = null;

function sizeLabels(pie) {
  const scene = flock.scene;
  const camera = scene?.activeCamera;
  const engine = scene?.getEngine();
  if (!camera || !engine || !pie.labelParts.length) return;
  const view = worldPerPixel(camera, engine, pie.mesh.getAbsolutePosition());
  if (!view) return;
  worldScale ??= new flock.BABYLON.Vector3();
  pie.mesh.getWorldMatrix().decompose(worldScale);
  const across = (Math.abs(worldScale.x) + Math.abs(worldScale.y)) / 2 || 1;
  const font = labelPixels();
  const near = view.depth <= LABEL_HIDE_DISTANCE;
  let top = pie.radius;
  for (const label of pie.labelParts) {
    if (label.place) {
      placePieTitle(pie, label, { top, font, near, view, across, camera, engine });
      continue;
    }
    const front = pie.frontLabel !== undefined && sliceName(label.slice) === pie.frontLabel;
    if (label.font !== font) paintLabel(label, font);
    label.plane.isVisible = near;
    label.base ??= label.anchor.position.clone();
    basePoint ??= new flock.BABYLON.Vector3();
    flock.BABYLON.Vector3.TransformCoordinatesToRef(
      label.base,
      pie.mesh.getWorldMatrix(),
      basePoint
    );
    const own = worldPerPixel(camera, engine, basePoint);
    const unit = (own ?? view).unit;
    const { bubbleWidth, bubbleHeight } = label.layout;
    const [x, y] = labelAnchor(label.slice, {
      radius: pie.radius,
      width: (bubbleWidth * unit) / across,
      height: (bubbleHeight * unit) / across,
      gap: (font * LABEL_GAP_SHARE * unit) / across,
    });
    top = Math.max(top, y + (bubbleHeight * unit) / across / 2);
    label.base.set(x, y, -pie.thickness / 2);
    label.anchor.position.copyFrom(label.base);
    fitLabel(label, { unit, front, camera, perspective: Boolean(view.depth), scale: worldScale });
  }
}

function placePieTitle(pie, label, { top, font, near, view, across, camera, engine }) {
  const own = font * label.fontShare;
  if (label.font !== own) paintLabel(label, own);
  label.plane.isVisible = near;
  basePoint ??= new flock.BABYLON.Vector3();
  basePoint.set(0, top, -pie.thickness / 2);
  flock.BABYLON.Vector3.TransformCoordinatesToRef(basePoint, pie.mesh.getWorldMatrix(), basePoint);
  const unit = viewUnit(label, (worldPerPixel(camera, engine, basePoint) ?? view).unit, engine);
  const rise = (own * LABEL_GAP_SHARE + label.layout.bubbleHeight / 2) * unit;
  label.anchor.position.set(0, top + rise / across, -pie.thickness / 2);
  fitLabel(label, {
    unit,
    front: false,
    camera,
    perspective: Boolean(view.depth),
    scale: worldScale,
  });
}

function clearLabels(pie) {
  for (const label of pie.labelParts) disposeLabel(label);
  pie.labelParts = [];
}

function columnHeading(pie) {
  return pie.sizes === PIE_COUNT_ROWS ? translate('pie_count_heading') : pie.sizes;
}

function updateTwin(pie, slices) {
  registerUITable(
    pie.twinId,
    {
      caption: pie.title || tableLabel(pie.table),
      columns: [pie.labelColumn, columnHeading(pie), translate('pie_percent_heading')],
      rows: slices.map((slice) => [
        sliceName(slice),
        amountText(slice.value),
        percentText(slice.fraction),
      ]),
      footer: slices.length ? '' : translate('board_no_table'),
    },
    () => meshRect(pie.mesh)
  );
}

function build(pie) {
  const { BABYLON } = flock;
  const slices = pieSlices(pieData(pie), {
    labels: pie.labelColumn,
    sizes: pie.sizes,
    colours: pie.colours,
    other: translate('pie_other'),
  });
  const key = chartKey(pie, [
    slices.map((slice) => [slice.label, slice.value, slice.colour, slice.other, slice.ticked]),
    pie.radius,
    pie.thickness,
  ]);
  if (key === pie.builtKey) return;
  pie.builtKey = key;
  const geometry = pieGeometry(slices, { radius: pie.radius, thickness: pie.thickness });
  const vertexData = new BABYLON.VertexData();
  vertexData.positions = geometry.positions;
  vertexData.normals = geometry.normals;
  vertexData.indices = geometry.indices;
  vertexData.colors = vertexColours(pie, slices, geometry.sliceIndex);
  vertexData.applyToMesh(pie.mesh, true);
  pie.mesh.refreshBoundingInfo();
  pie.sliceIndex = geometry.sliceIndex;
  pie.slices = slices;

  renewLabels(pie, () => [
    ...slices.map((slice, i) => addLabel(pie, slice, i)),
    ...chartTitle(pie, { main: true }),
  ]);
  sizeLabels(pie);
  sizeLabels(pie);
  updateTwin(pie, slices);
}

function repaint(pie) {
  pie.mesh.setVerticesData(
    flock.BABYLON.VertexBuffer.ColorKind,
    vertexColours(pie, pie.slices, pie.sliceIndex),
    true
  );
}

function redrawDirty() {
  redrawTimer = null;
  for (const chart of dirty) {
    if (!charts.has(chart.mesh)) continue;
    followTable(chart);
    chart.rebuild();
  }
  dirty.clear();
}

function markDirty(chart) {
  dirty.add(chart);
  redrawTimer ??= setTimeout(redrawDirty, REDRAW_INTERVAL);
}

observeTableRenames((from, to) => {
  for (const chart of charts.values()) if (chart.table === from) chart.table = to;
});

function tableChanged(name) {
  for (const chart of charts.values()) {
    if (name === null || chart.table === name) markDirty(chart);
  }
}

function whenFontReady(chart) {
  whenLabelFontReady(() => {
    if (!charts.has(chart.mesh)) return;
    for (const label of chart.labelParts) label.font = null;
  });
}

function disposeOwnMaterial(mesh) {
  const material = mesh.material;
  if (!material || material.isDisposed?.()) return;
  const stillUsed = flock.scene?.meshes.some(
    (other) => other !== mesh && !other.isDisposed() && other.material === material
  );
  if (!stillUsed) material.dispose();
}

function sliceAt(pie, pick) {
  if (pick?.pickedMesh !== pie.mesh || pick.faceId == null || pick.faceId < 0) return null;
  const vertex = pie.mesh.getIndices()?.[pick.faceId * 3];
  return vertex === undefined ? null : (pie.slices[pie.sliceIndex[vertex]] ?? null);
}

function watchSliceClicks(pie) {
  const { scene, BABYLON } = flock;
  pie.picker = scene.onPointerObservable.add((info) => {
    const pick = info.pickInfo?.hit ? info.pickInfo : scene.pick(scene.pointerX, scene.pointerY);
    const slice = sliceAt(pie, pick);
    if (slice) pie.frontLabel = sliceName(slice);
  }, BABYLON.PointerEventTypes.POINTERTAP);
}

function removeChart(chart) {
  charts.delete(chart.mesh);
  flock.scene?.onPointerObservable.remove(chart.picker);
  dirty.delete(chart);
  clearLabels(chart);
  clearAxes(chart);
  disposeOwnMaterial(chart.mesh);
  chart.dispose?.();
  flock.scene?.onBeforeRenderObservable.remove(chart.sizer);
  unregisterUIControl(chart.twinId);
  chart.cleanup?.();
  if (charts.size === 0) {
    stopObserving?.();
    stopObserving = null;
  }
}

function pieColourList(input) {
  if (typeof input === 'string') return [input];
  if (Array.isArray(input)) {
    const list = input.flat(Infinity);
    return list.length && list.every((c) => typeof c === 'string') ? list : null;
  }
  return null;
}

const pictogramShape = (shape) => (PICTOGRAM_SHAPES.includes(shape) ? shape : 'cube');
const pictogramArrangement = (layout) => {
  const upper = String(layout ?? '').toUpperCase();
  return PICTOGRAM_LAYOUTS.includes(upper) ? upper : 'ROW';
};

const emptyRow = () => ({
  label: '',
  value: 1,
  emoji: null,
  colour: PIE_EMPTY_COLOUR,
  material: null,
});

function rowName(row) {
  if (typeof row.ticked !== 'boolean') return row.label;
  return translate(row.ticked ? 'table_checkbox_ticked' : 'table_checkbox_unticked');
}

function emojiMaterial(pic, emoji) {
  const kept = pic.emojiMaterials.get(emoji);
  if (kept) return kept;
  const material = flock.getOrCreateTextMaterial(
    {
      text: emoji,
      color: '#000000',
      background: '#ffffff',
      alpha: 0,
      scale: TEXTURE_TILE_SIZE,
      angle: 0,
      size: 0,
    },
    { cached: false }
  );
  material.diffuseTexture.hasAlpha = true;
  material.useAlphaFromDiffuseTexture = true;
  material.transparencyMode = flock.BABYLON.Material.MATERIAL_ALPHABLEND;
  material.needDepthPrePass = false;
  material.metadata.isManaged = false;
  pic.emojiMaterials.set(emoji, material);
  return material;
}

function setLooks(chart, materials) {
  const dropped = new Set(chart.multi.subMaterials);
  chart.multi.subMaterials = materials;
  for (const material of materials) dropped.delete(material);
  for (const material of dropped) flock.disposeOldMaterial(material);
}

function pruneEmojiMaterials(pic, used) {
  for (const [emoji, material] of pic.emojiMaterials) {
    if (used.has(emoji)) continue;
    material.diffuseTexture?.dispose();
    material.dispose();
    pic.emojiMaterials.delete(emoji);
  }
}

function lookMaterial(pic, row, index) {
  const override = pic.override;
  let look;
  if (Array.isArray(override)) look = override[index % override.length];
  else if (override) look = override;
  else if (row.material) look = { color: row.colour ?? '#ffffff', materialName: row.material };
  else look = row.colour ?? '#ffffff';
  return flock.getOrCreateMaterial(look, 1);
}

const LABEL_TILT = Math.PI / 4;
const LABEL_ROOM_SHARE = 0.9;

function amountText(value, step = value) {
  const digits = step ? 2 - Math.floor(Math.log10(Math.abs(step))) : 2;
  return String(Number(value.toFixed(Math.min(100, Math.max(2, digits)))));
}

function addPictogramLabel(pic, name, text, place) {
  const metadata = { [pic.labelTag ?? 'pictogramLabel']: true, text };
  const label = chartLabel(pic, name, { text }, metadata);
  return Object.assign(label, { place });
}

function sizeRowLabels(pic) {
  const scene = flock.scene;
  const camera = scene?.activeCamera;
  const engine = scene?.getEngine();
  if (!camera || !engine || !pic.labelParts.length) return;
  worldScale ??= new flock.BABYLON.Vector3();
  pic.mesh.getWorldMatrix().decompose(worldScale);
  const across = (Math.abs(worldScale.x) + Math.abs(worldScale.y)) / 2 || 1;
  const font = labelPixels();
  const front = pic.front ?? -iconDepth(pic.shape, pic.size) / 2;
  basePoint ??= new flock.BABYLON.Vector3();
  let widest = 0;
  let raised = -Infinity;
  let lowered = Infinity;
  let heading = null;
  for (const label of pic.labelParts) {
    const own = font * (label.fontShare ?? 1);
    if (label.font !== own) paintLabel(label, own);
    if (label.place.fit === 'width') widest = Math.max(widest, label.layout.bubbleWidth);
  }
  for (const label of pic.labelParts) {
    const place = label.place;
    basePoint.set(place.x, place.y, front);
    flock.BABYLON.Vector3.TransformCoordinatesToRef(
      basePoint,
      pic.mesh.getWorldMatrix(),
      basePoint
    );
    const view = worldPerPixel(camera, engine, basePoint);
    label.plane.isVisible = view !== null && view.depth <= LABEL_HIDE_DISTANCE;
    if (!view) continue;
    const extent = place.fit === 'width' ? widest : label.layout.bubbleHeight;
    const fits = (place.room * LABEL_ROOM_SHARE * across) / extent;
    const smallest = Math.min(view.unit, fits);
    const unit = place.main ? viewUnit(label, smallest, engine) : smallest;
    const gap = (label.font * LABEL_GAP_SHARE * unit) / across;
    const width = (label.layout.bubbleWidth * unit) / across;
    const height = (label.layout.bubbleHeight * unit) / across;
    const tilted = place.side === 'below' && !place.flat;
    const shift = { start: width / 2, end: -width / 2 - gap }[place.align] ?? 0;
    const x = place.x + shift;
    label.plane.rotation.z = tilted ? LABEL_TILT : 0;
    if (tilted) {
      const reach = width / 2 - height / 2;
      const y = place.y - gap - height / 2 - reach * Math.sin(LABEL_TILT);
      const drop = (width * Math.sin(LABEL_TILT) + height * Math.cos(LABEL_TILT)) / 2;
      lowered = Math.min(lowered, y - drop);
      label.anchor.position.set(place.x - reach * Math.cos(LABEL_TILT), y, front);
    } else if (place.side === 'below') {
      const y = Math.min(place.y, place.clear ? lowered : Infinity) - gap - height / 2;
      if (!place.title) lowered = Math.min(lowered, y - height / 2);
      label.anchor.position.set(x, y, front);
    } else if (place.side === 'above') {
      let base = Math.max(place.y, place.clear ? raised : -Infinity);
      let nudge = 0;
      if (place.main && heading?.right > Math.min(place.start, x - width / 2 - gap)) {
        nudge = place.start - (x - width / 2);
        if (heading.right > place.start || nudge > width * TITLE_NUDGE_SHARE) {
          nudge = 0;
          base = Math.max(base, heading.top);
        }
      }
      const y = base + gap + height / 2;
      if (!place.title) raised = Math.max(raised, y + height / 2);
      else if (!place.main) heading = { right: x + width / 2, top: y + height / 2 };
      label.anchor.position.set(x + Math.max(0, nudge), y, front);
    } else {
      const side = place.side === 'right' ? 1 : -1;
      if (!place.title) raised = Math.max(raised, place.y + height / 2);
      label.anchor.position.set(place.x + side * (gap + width / 2), place.y, front);
    }
    fitLabel(label, {
      unit,
      front: false,
      camera,
      perspective: Boolean(view.depth),
      scale: worldScale,
    });
  }
}

function updatePictogramTwin(pic, rows) {
  registerUITable(
    pic.twinId,
    {
      caption: pic.title || tableLabel(pic.table),
      columns: [
        pic.labelColumn === PICTOGRAM_NONE ? translate('chart_row_heading') : pic.labelColumn,
        columnHeading(pic),
      ],
      rows: rows.map((row) => [rowName(row), amountText(row.value)]),
      footer: rows.length ? '' : translate('board_no_table'),
    },
    () => meshRect(pic.mesh)
  );
}

function refitBody(chart) {
  const key = JSON.stringify([chart.shape, chart.size, chart.layout.icons]);
  if (chart.bodyKey !== undefined && chart.bodyKey !== key) flock.updatePhysics?.(chart.mesh);
  chart.bodyKey = key;
}

function buildPictogram(pic) {
  const { BABYLON } = flock;
  const found = pictogramRows(pieData(pic), {
    labels: pic.labelColumn,
    sizes: pic.sizes,
    emoji: pic.emoji,
    colours: pic.colours,
    material: pic.material,
  });
  const rows = found.length ? found : [emptyRow()];
  const key = chartKey(pic, [
    rows.map((row) => [row.label, row.value, row.emoji, row.colour, row.material, row.ticked]),
    pic.shape,
    pic.arrangement,
    pic.each,
    pic.size,
    pic.numbers,
    pic.override,
  ]);
  if (key === pic.builtKey) return;
  pic.builtKey = key;

  const layout = pictogramLayout(rows, {
    each: pic.each,
    size: pic.size,
    layout: pic.arrangement,
    numbers: pic.numbers && found.length > 0,
    key: found.length > 0,
  });
  const bodies = rows.map(() => true);
  const decals = rows.map((row) => Boolean(row.emoji));
  const parts = { shape: pic.shape, size: pic.size, bodies, decals };
  const geometry = pictogramGeometry(layout, parts);
  pic.mesh._hullPoints = () => pictogramGeometry(outlineLayout(layout), parts).positions;
  const vertexData = new BABYLON.VertexData();
  vertexData.positions = geometry.positions;
  vertexData.normals = geometry.normals;
  vertexData.uvs = geometry.uvs;
  vertexData.indices = geometry.indices;
  vertexData.applyToMesh(pic.mesh, true);

  const used = new Set();
  const looks = geometry.groups.map((group) => {
    const row = rows[group.row];
    if (!row) return flock.getOrCreateMaterial('#ffffff', 1);
    if (group.part !== 'decal') return lookMaterial(pic, row, group.row);
    used.add(row.emoji);
    return emojiMaterial(pic, row.emoji);
  });
  setLooks(pic, looks);
  pruneEmojiMaterials(pic, used);
  pic.mesh.releaseSubMeshes();
  const vertices = geometry.positions.length / 3;
  geometry.groups.forEach(
    (group, i) => new BABYLON.SubMesh(i, 0, vertices, group.start, group.count, pic.mesh)
  );
  pic.mesh.refreshBoundingInfo();
  pic.rows = found;
  pic.rowIndex = geometry.rowIndex;
  pic.layout = layout;

  renewLabels(pic, () => [
    ...found.map((row, i) =>
      addPictogramLabel(pic, `label${i}`, shortLabel(rowName(row)), layout.labels[i])
    ),
    ...layout.numbers.map((place, i) =>
      addPictogramLabel(pic, `number${i}`, amountText(place.value, layout.each), place)
    ),
    ...(layout.key
      ? [addPictogramLabel(pic, 'key', `= ${amountText(layout.key.value)}`, layout.key)]
      : []),
    ...topTitle(pic, meshTop(pic.mesh)),
  ]);
  sizeRowLabels(pic);
  updatePictogramTwin(pic, found);
  refitBody(pic);
}

function applyPictogramLook(pic, colorInput) {
  const colours = pieColourList(colorInput);
  const described = typeof colorInput === 'object' && colorInput !== null;
  if (!colours && !described) return false;
  pic.override = colours ?? colorInput;
  pic.builtKey = null;
  pic.rebuild();
  return true;
}

function readPictogramOptions(pic, options) {
  if ('table' in options) pic.table = String(options.table ?? '');
  if ('labels' in options) pic.labelColumn = String(options.labels ?? '');
  if ('sizes' in options) pic.sizes = String(options.sizes ?? PIE_COUNT_ROWS);
  if ('emoji' in options) pic.emoji = String(options.emoji ?? PICTOGRAM_NONE);
  if ('colours' in options) pic.colours = String(options.colours ?? PIE_DEFAULT_COLOURS);
  if ('material' in options) pic.material = String(options.material ?? PICTOGRAM_NONE);
  if ('shape' in options) pic.shape = pictogramShape(options.shape);
  if ('layout' in options) pic.arrangement = pictogramArrangement(options.layout);
  if ('each' in options) pic.each = size(options.each, PICTOGRAM_EACH);
  if ('size' in options) pic.size = size(options.size, PICTOGRAM_SIZE);
  if ('numbers' in options) pic.numbers = options.numbers !== false;
  readChartTitle(pic, options);
}

function clearAxes(chart) {
  const mesh = chart.axisMesh;
  if (!mesh) return;
  mesh.material?.dispose();
  if (!mesh.isDisposed()) mesh.dispose();
  chart.axisMesh = null;
}

function axisMesh(chart) {
  if (chart.axisMesh && !chart.axisMesh.isDisposed()) return chart.axisMesh;
  const { BABYLON, scene } = flock;
  const mesh = new BABYLON.Mesh(`${chart.mesh.name}_axes`, scene);
  mesh.parent = chart.mesh;
  mesh.isPickable = false;
  mesh.checkCollisions = false;
  mesh.receiveShadows = false;
  mesh.metadata = { isTextPlane: true, chartAxes: true };
  const material = new BABYLON.StandardMaterial(`${mesh.name}_material`, scene);
  material.disableLighting = true;
  material.diffuseColor = BABYLON.Color3.Black();
  material.specularColor = BABYLON.Color3.Black();
  material.emissiveColor = BABYLON.Color3.FromHexString(AXIS_COLOUR);
  material.backFaceCulling = false;
  mesh.material = material;
  excludeFromEffects(mesh);
  chart.axisMesh = mesh;
  return mesh;
}

function drawAxes(chart, axes, z) {
  const lines = axes?.lines ?? [];
  if (!lines.length) {
    clearAxes(chart);
    return;
  }
  const geometry = axisGeometry(lines, { thickness: AXIS_THICKNESS * chart.size, z });
  const vertexData = new flock.BABYLON.VertexData();
  vertexData.positions = geometry.positions;
  vertexData.normals = geometry.normals;
  vertexData.indices = geometry.indices;
  vertexData.applyToMesh(axisMesh(chart), true);
}

function columnUnit(chart, column) {
  const table = pieData(chart);
  const spec = table.specs?.[tableColumnIndex(table, column)];
  if (spec?.type === 'money') {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: spec.currency,
      currencyDisplay: 'narrowSymbol',
    })
      .formatToParts(0)
      .find((part) => part.type === 'currency')?.value;
  }
  if (spec?.type !== 'number') return '';
  return spec.format === 'percent' ? '%' : (spec.unit ?? '');
}

function axisText(mode, custom, name, unit) {
  if (mode === 'NONE') return '';
  if (mode === 'CUSTOM' && custom) return custom;
  if (!unit || mode === 'NAME') return name;
  return mode === 'UNIT' ? unit : `${name} (${unit})`;
}

function axisTexts(chart) {
  const counting = chart.sizes === PIE_COUNT_ROWS;
  const unlabelled = chart.labelColumn === PICTOGRAM_NONE;
  return {
    value: axisText(
      chart.amountTitle,
      chart.amountTitleText,
      columnHeading(chart),
      counting ? '' : columnUnit(chart, chart.sizes)
    ),
    category: axisText(
      chart.labelsTitle,
      chart.labelsTitleText,
      unlabelled ? '' : chart.labelColumn,
      unlabelled ? '' : columnUnit(chart, chart.labelColumn)
    ),
  };
}

const axisTitle = (value) => {
  const upper = String(value ?? '').toUpperCase();
  return AXIS_TITLES.includes(upper) ? upper : 'BOTH';
};

function readAxisOptions(chart, options) {
  if ('axes' in options) chart.axes = options.axes !== false;
  for (const name of ['labelsTitle', 'amountTitle']) {
    if (name in options) chart[name] = axisTitle(options[name]);
    const text = `${name}Text`;
    if (text in options) chart[text] = String(options[text] ?? '').trim();
  }
}

function axisTitles(chart, axes) {
  if (!axes) return [];
  const texts = axisTexts(chart);
  return ['value', 'category']
    .filter((axis) => texts[axis])
    .map((axis) => addPictogramLabel(chart, `${axis}Title`, shortLabel(texts[axis]), axes[axis]));
}

const barArrangement = (layout) => {
  const upper = String(layout ?? '').toUpperCase();
  return BAR_LAYOUTS.includes(upper) ? upper : 'STACK';
};

function buildBarChart(bar) {
  const { BABYLON } = flock;
  const found = barRows(pieData(bar), {
    labels: bar.labelColumn,
    sizes: bar.sizes,
    colours: bar.colours,
    material: bar.material,
  });
  const drawn = found.some((row) => row.value !== 0);
  const rows = drawn ? found : [emptyRow()];
  const key = chartKey(bar, [
    found.map((row) => [row.label, row.value, row.colour, row.material, row.ticked]),
    bar.arrangement,
    bar.scale,
    bar.size,
    bar.numbers,
    bar.axes,
    bar.axes && axisTexts(bar),
    bar.override,
  ]);
  if (key === bar.builtKey) return;
  bar.builtKey = key;

  const layout = barLayout(rows, {
    size: bar.size,
    layout: bar.arrangement,
    scale: drawn ? bar.scale : 1 / bar.size,
    numbers: bar.numbers && drawn,
    axes: bar.axes && drawn,
  });
  const geometry = pictogramGeometry(layout, {
    shape: 'cube',
    size: bar.size,
    bodies: rows.map(() => true),
  });
  const vertexData = new BABYLON.VertexData();
  vertexData.positions = geometry.positions;
  vertexData.normals = geometry.normals;
  vertexData.uvs = geometry.uvs;
  vertexData.indices = geometry.indices;
  vertexData.applyToMesh(bar.mesh, true);

  setLooks(
    bar,
    geometry.groups.map((group) => lookMaterial(bar, rows[group.row], group.row))
  );
  bar.mesh.releaseSubMeshes();
  const vertices = geometry.positions.length / 3;
  geometry.groups.forEach(
    (group, i) => new BABYLON.SubMesh(i, 0, vertices, group.start, group.count, bar.mesh)
  );
  bar.mesh.refreshBoundingInfo();
  bar.rows = found;
  bar.rowIndex = geometry.rowIndex;
  bar.layout = layout;

  renewLabels(bar, () => [
    ...(drawn
      ? [
          ...found.map((row, i) =>
            addPictogramLabel(bar, `label${i}`, shortLabel(rowName(row)), layout.labels[i])
          ),
          ...layout.numbers.map((place, i) =>
            addPictogramLabel(bar, `number${i}`, amountText(place.value), place)
          ),
          ...axisTitles(bar, layout.axes),
        ]
      : []),
    ...topTitle(bar, meshTop(bar.mesh)),
  ]);
  drawAxes(bar, layout.axes, -iconDepth('cube', bar.size) / 2);
  sizeRowLabels(bar);
  updatePictogramTwin(bar, found);
  refitBody(bar);
}

function readBarChartOptions(bar, options) {
  if ('table' in options) bar.table = String(options.table ?? '');
  if ('labels' in options) bar.labelColumn = String(options.labels ?? '');
  if ('sizes' in options) bar.sizes = String(options.sizes ?? PIE_COUNT_ROWS);
  if ('colours' in options) bar.colours = String(options.colours ?? PIE_DEFAULT_COLOURS);
  if ('material' in options) bar.material = String(options.material ?? PICTOGRAM_NONE);
  if ('layout' in options) bar.arrangement = barArrangement(options.layout);
  if ('scale' in options) bar.scale = copyScale(options.scale);
  if ('size' in options) bar.size = size(options.size, BAR_SIZE);
  if ('numbers' in options) bar.numbers = options.numbers !== false;
  readAxisOptions(bar, options);
  readChartTitle(bar, options);
}

function keepChartBounds(chart) {
  const { BABYLON } = flock;
  const mesh = chart.mesh;
  const refresh = mesh.refreshBoundingInfo.bind(mesh);
  mesh.refreshBoundingInfo = (...args) => {
    refresh(...args);
    const layout = chart.layout;
    if (!layout) return mesh;
    const depth = (LINE_CHART_WIDTH * chart.size) / 2;
    const { minimum, maximum } = mesh.getBoundingInfo();
    const info = new BABYLON.BoundingInfo(
      BABYLON.Vector3.Minimize(minimum, new BABYLON.Vector3(layout.start, layout.bottom, -depth)),
      BABYLON.Vector3.Maximize(
        maximum,
        new BABYLON.Vector3(layout.start + layout.width, layout.top, depth)
      ),
      mesh.getWorldMatrix()
    );
    mesh.setBoundingInfo(info);
    return mesh;
  };
}

function buildLineChart(chart) {
  const found = lineChartRows(pieData(chart), {
    labels: chart.labelColumn,
    sizes: chart.sizes,
  });
  const key = chartKey(chart, [
    found.map((row) => [row.label, row.value, row.ticked]),
    chart.scale,
    chart.size,
    chart.numbers,
    chart.axes,
    chart.axes && axisTexts(chart),
  ]);
  if (key === chart.builtKey) return;
  chart.builtKey = key;

  const layout = lineChartLayout(found, {
    size: chart.size,
    scale: chart.scale,
    numbers: chart.numbers,
    axes: chart.axes,
  });
  const mesh = chart.mesh;
  const width = LINE_CHART_WIDTH * chart.size;
  const kept = mesh.metadata?.line;
  const settings = kept
    ? { ...kept, points: layout.points, widths: [width] }
    : flock.lineSettings({ points: layout.points, color: chart.colour, width });
  chart.rows = found;
  chart.layout = layout;
  flock.setLineShape(mesh, settings);

  const labelled = chart.labelColumn !== PICTOGRAM_NONE;
  renewLabels(chart, () => [
    ...(labelled ? layout.labels : []).map((place) =>
      addPictogramLabel(chart, `label${place.row}`, shortLabel(rowName(found[place.row])), place)
    ),
    ...layout.numbers.map((place, i) =>
      addPictogramLabel(chart, `number${i}`, amountText(place.value), place)
    ),
    ...axisTitles(chart, layout.axes),
    ...topTitle(chart, layout.top),
  ]);
  drawAxes(chart, layout.axes, chart.front);
  sizeRowLabels(chart);
  updatePictogramTwin(chart, found);
}

function readLineChartOptions(chart, options) {
  if ('table' in options) chart.table = String(options.table ?? '');
  if ('labels' in options) chart.labelColumn = String(options.labels ?? '');
  if ('sizes' in options) chart.sizes = String(options.sizes ?? PIE_COUNT_ROWS);
  if ('color' in options) chart.colour = options.color ?? LINE_CHART_COLOUR;
  if ('scale' in options) chart.scale = copyScale(options.scale);
  if ('size' in options) {
    chart.size = size(options.size, LINE_CHART_SIZE);
    chart.front = -LINE_CHART_WIDTH * chart.size;
  }
  if ('numbers' in options) chart.numbers = options.numbers !== false;
  readAxisOptions(chart, options);
  readChartTitle(chart, options);
}

function readPieOptions(pie, options) {
  if ('table' in options) pie.table = String(options.table ?? '');
  if ('labels' in options) pie.labelColumn = String(options.labels ?? '');
  if ('sizes' in options) pie.sizes = String(options.sizes ?? PIE_COUNT_ROWS);
  if ('colours' in options) pie.colours = String(options.colours ?? PIE_DEFAULT_COLOURS);
  if ('radius' in options) pie.radius = size(options.radius, PIE_RADIUS);
  if ('thickness' in options) pie.thickness = size(options.thickness, PIE_THICKNESS);
  readChartTitle(pie, options);
}

function pieMaterial(name) {
  const { BABYLON } = flock;
  const material = new BABYLON.StandardMaterial(`${name}_material`, flock.scene);
  material.diffuseColor = BABYLON.Color3.White();
  material.specularColor = new BABYLON.Color3(0.15, 0.15, 0.15);
  return material;
}

function finishSolidChart(mesh, blockKey, material) {
  mesh.material = material;
  mesh.metadata.blockKey = blockKey;
  mesh.metadata.sectionOwner = flock._currentSection;
  mesh.metadata.sharedMaterial = false;
  mesh.metadata.sharedGeometry = false;
  flock.deferBody(mesh, (target) => flock.applyPhysics(target, createHullShape(target)));
  mesh.metadata.physicsShapeType = 'CONVEX_HULL';
}

function createChart(
  chartId,
  apiName,
  { position = [0, 0, 0], rotation = null, callback = null, hasDo = false },
  spec
) {
  const parsed = flock._parseObjectId(chartId, apiName);
  if (!parsed) return null;
  const { BABYLON, scene } = flock;

  let [name, blockKey] = parsed;
  const groupName = name;
  name = flock._reserveName(name);

  if (flock.maxMeshesReached()) return null;
  flock._recycleOldestByKey(blockKey);

  const mesh = spec.mesh ? spec.mesh(name) : new BABYLON.Mesh(name, scene);
  mesh.metadata = { [spec.flag]: true };
  const chart = {
    kind: spec.kind,
    mesh,
    labelParts: [],
    twinId: `${spec.kind}:${mesh.uniqueId}`,
    isShown: () => flock._isShown(mesh),
    setShown: (shown) => flock._setShown(mesh, shown),
    ...spec.fields(name),
  };
  spec.read(chart);
  chart.rebuild = () => spec.build(chart);
  charts.set(mesh, chart);
  spec.prepare?.(chart);
  spec.build(chart);
  const sizeChartLabels = spec.sizeLabels ?? sizeRowLabels;
  chart.sizer = scene.onBeforeRenderObservable.add(() => sizeChartLabels(chart));

  flock.initializeMesh(mesh, position, null, spec.type, 1, false, { rotation });
  spec.finish(chart, blockKey, name);

  stopObserving ??= observeTables(tableChanged);
  const enabledObserver = mesh.onEnabledStateChangedObservable.add((enabled) =>
    setUIControlHidden(chart.twinId, !enabled)
  );
  chart.cleanup = () => mesh.onEnabledStateChangedObservable.remove(enabledObserver);
  mesh.onDisposeObservable.add(() => removeChart(chart));
  setUIControlHidden(chart.twinId, !mesh.isEnabled());
  whenFontReady(chart);

  flock._awaitDo(mesh, hasDo);
  followTable(chart);
  flock.announceMeshReady(mesh.name, groupName);
  flock._registerInstance(blockKey, mesh.name, mesh);

  if (callback) requestAnimationFrame(() => callback());
  return mesh.name;
}

export const flockCharts = {
  isPieChart(mesh) {
    return charts.get(mesh)?.kind === 'pie';
  },

  isPictogram(mesh) {
    return charts.get(mesh)?.kind === 'pictogram';
  },

  isBarChart(mesh) {
    return charts.get(mesh)?.kind === 'bar';
  },

  isLineChart(mesh) {
    return charts.get(mesh)?.kind === 'line';
  },

  _applyPieColours(mesh, colorInput) {
    const chart = charts.get(mesh);
    if (chart?.kind === 'pictogram' || chart?.kind === 'bar') {
      return applyPictogramLook(chart, colorInput);
    }
    const pie = chart;
    if (!pie) return false;
    const colours = pieColourList(colorInput);
    if (!colours) return false;
    mesh.metadata.pieColours = colours;
    const material = mesh.material;
    if (material?.diffuseColor) material.diffuseColor = flock.BABYLON.Color3.White();
    if (material?.albedoColor) material.albedoColor = flock.BABYLON.Color3.White();
    repaint(pie);
    return true;
  },

  setPieChartShape(mesh, options = {}) {
    const pie = charts.get(mesh);
    if (pie?.kind !== 'pie') return;
    readPieOptions(pie, options);
    followTable(pie);
    build(pie);
  },

  setPictogramShape(mesh, options = {}) {
    const pic = charts.get(mesh);
    if (pic?.kind !== 'pictogram') return;
    readPictogramOptions(pic, options);
    followTable(pic);
    buildPictogram(pic);
  },

  setBarChartShape(mesh, options = {}) {
    const bar = charts.get(mesh);
    if (bar?.kind !== 'bar') return;
    readBarChartOptions(bar, options);
    followTable(bar);
    buildBarChart(bar);
  },

  setLineChartShape(mesh, options = {}) {
    const chart = charts.get(mesh);
    if (chart?.kind !== 'line') return;
    readLineChartOptions(chart, options);
    followTable(chart);
    buildLineChart(chart);
    if ('color' in options) flock.changeLineColor(mesh, chart.colour);
  },

  createLineChart(
    chartId,
    {
      table = '',
      title = '',
      labels = '',
      sizes = PIE_COUNT_ROWS,
      color = LINE_CHART_COLOUR,
      scale = null,
      numbers = true,
      axes = true,
      labelsTitle = 'BOTH',
      labelsTitleText = '',
      amountTitle = 'BOTH',
      amountTitleText = '',
      size: chartSize = LINE_CHART_SIZE,
      ...placing
    } = {}
  ) {
    return createChart(chartId, 'createLineChart', placing, {
      kind: 'line',
      flag: 'lineChart',
      type: 'LineChart',
      mesh: (name) => flock._createGreasedLine(name),
      fields: () => ({ labelTag: 'lineChartLabel', rows: [] }),
      read: (chart) =>
        readLineChartOptions(chart, {
          table,
          title,
          labels,
          sizes,
          color,
          scale,
          numbers,
          axes,
          labelsTitle,
          labelsTitleText,
          amountTitle,
          amountTitleText,
          size: chartSize,
        }),
      prepare: keepChartBounds,
      build: buildLineChart,
      finish: (chart, blockKey) => flock._finishGreasedLine(chart.mesh, blockKey),
    });
  },

  createBarChart(
    barId,
    {
      table = '',
      title = '',
      labels = '',
      sizes = PIE_COUNT_ROWS,
      colours = PIE_DEFAULT_COLOURS,
      material = PICTOGRAM_NONE,
      layout = 'STACK',
      scale = null,
      numbers = true,
      axes = true,
      labelsTitle = 'BOTH',
      labelsTitleText = '',
      amountTitle = 'BOTH',
      amountTitleText = '',
      size: barSize = BAR_SIZE,
      ...placing
    } = {}
  ) {
    return createChart(barId, 'createBarChart', placing, {
      kind: 'bar',
      flag: 'barChart',
      type: 'BarChart',
      fields: (name) => ({
        multi: new flock.BABYLON.MultiMaterial(`${name}_materials`, flock.scene),
        shape: 'cube',
        labelTag: 'barLabel',
        rows: [],
        rowIndex: [],
        override: null,
      }),
      read: (bar) =>
        readBarChartOptions(bar, {
          table,
          title,
          labels,
          sizes,
          colours,
          material,
          layout,
          scale,
          numbers,
          axes,
          labelsTitle,
          labelsTitleText,
          amountTitle,
          amountTitleText,
          size: barSize,
        }),
      build: buildBarChart,
      finish: (bar, blockKey) => finishSolidChart(bar.mesh, blockKey, bar.multi),
    });
  },

  createPictogram(
    pictogramId,
    {
      table = '',
      title = '',
      labels = '',
      sizes = PIE_COUNT_ROWS,
      emoji = PICTOGRAM_NONE,
      colours = PIE_DEFAULT_COLOURS,
      material = PICTOGRAM_NONE,
      shape = 'cube',
      layout = 'ROW',
      numbers = true,
      each = PICTOGRAM_EACH,
      size: iconSize = PICTOGRAM_SIZE,
      ...placing
    } = {}
  ) {
    return createChart(pictogramId, 'createPictogram', placing, {
      kind: 'pictogram',
      flag: 'pictogram',
      type: 'Pictogram',
      fields: (name) => ({
        multi: new flock.BABYLON.MultiMaterial(`${name}_materials`, flock.scene),
        rows: [],
        rowIndex: [],
        emojiMaterials: new Map(),
        override: null,
      }),
      read: (pic) =>
        readPictogramOptions(pic, {
          table,
          title,
          labels,
          sizes,
          emoji,
          colours,
          material,
          shape,
          layout,
          numbers,
          each,
          size: iconSize,
        }),
      prepare: (pic) => {
        pic.dispose = () => pruneEmojiMaterials(pic, new Set());
      },
      build: buildPictogram,
      finish: (pic, blockKey) => finishSolidChart(pic.mesh, blockKey, pic.multi),
    });
  },

  createPieChart(
    pieId,
    {
      table = '',
      title = '',
      labels = '',
      sizes = PIE_COUNT_ROWS,
      colours = PIE_DEFAULT_COLOURS,
      radius = PIE_RADIUS,
      thickness = PIE_THICKNESS,
      ...placing
    } = {}
  ) {
    return createChart(pieId, 'createPieChart', placing, {
      kind: 'pie',
      flag: 'pieChart',
      type: 'PieChart',
      fields: () => ({ labelTag: 'pieTitle', slices: [], sliceIndex: [] }),
      read: (pie) =>
        readPieOptions(pie, { table, title, labels, sizes, colours, radius, thickness }),
      build,
      sizeLabels,
      prepare: watchSliceClicks,
      finish: (pie, blockKey, name) => finishSolidChart(pie.mesh, blockKey, pieMaterial(name)),
    });
  },
};
