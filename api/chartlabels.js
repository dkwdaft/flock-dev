import {
  createLabel,
  disposeLabel,
  fitLabel,
  LABEL_GAP_SHARE,
  LABEL_HIDE_DISTANCE,
  labelPixels,
  paintLabel,
  sameContent,
  shortLabel,
  worldPerPixel,
} from './dataLabels.js';
import { COUNT_ROWS } from './chartrows.js';
import { labelAnchor, percentText } from './piegeometry.js';
import { iconDepth } from './pictogramgeometry.js';
import { translate } from '../main/translation.js';

let flock;

export function setFlockReference(ref) {
  flock = ref;
}

const isBoxed = (slice) => typeof slice.ticked === 'boolean';

export function rowName(row) {
  if (!isBoxed(row)) return row.label;
  return translate(row.ticked ? 'table_checkbox_ticked' : 'table_checkbox_unticked');
}

export function columnHeading(chart) {
  return chart.sizes === COUNT_ROWS ? translate('pie_count_heading') : chart.sizes;
}

export function amountText(value, step = value) {
  const digits = step ? 2 - Math.floor(Math.log10(Math.abs(step))) : 2;
  return String(Number(value.toFixed(Math.min(100, Math.max(2, digits)))));
}

function sliceContent(slice) {
  const percent = percentText(slice.fraction);
  return isBoxed(slice)
    ? { text: percent, ticked: slice.ticked }
    : { text: `${shortLabel(slice.label)} ${percent}` };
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

export function renewLabels(chart, makeLabels) {
  chart.spareLabels = new Map(chart.labelParts.map((label) => [label.plane.name, label]));
  chart.labelParts = makeLabels();
  for (const label of chart.spareLabels.values()) disposeLabel(label);
  chart.spareLabels = null;
}

export function clearLabels(chart) {
  for (const label of chart.labelParts) disposeLabel(label);
  chart.labelParts = [];
}

export function addTextLabel(chart, name, text, place) {
  const metadata = { [chart.labelTag]: true, text };
  const label = chartLabel(chart, name, { text }, metadata);
  return Object.assign(label, { place });
}

export function addSliceLabel(pie, slice, index) {
  const label = chartLabel(pie, `label${index}`, sliceContent(slice), { pieLabel: true });
  return Object.assign(label, { slice });
}

const TITLE_FONT_SHARE = 1.2;
const TITLE_ROOM = 2;
const TITLE_VIEW_SHARE = 0.9;
const TITLE_NUDGE_SHARE = 0.25;
const MAX_TITLE_CHARACTERS = 60;

export function readChartTitle(chart, options) {
  if ('title' in options) chart.title = String(options.title ?? '').trim();
}

export function chartTitle(chart, place) {
  if (!chart.title) return [];
  const label = addTextLabel(chart, 'title', shortLabel(chart.title, MAX_TITLE_CHARACTERS), place);
  return [Object.assign(label, { fontShare: TITLE_FONT_SHARE })];
}

export function topTitle(chart, top) {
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

const viewUnit = (label, unit, engine) =>
  unit * Math.min(1, (engine.getRenderWidth() * TITLE_VIEW_SHARE) / label.layout.bubbleWidth);

let worldScale = null;
let basePoint = null;

export function sizePieLabels(pie) {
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
    const front = pie.frontLabel !== undefined && rowName(label.slice) === pie.frontLabel;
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

const LABEL_TILT = Math.PI / 4;
const LABEL_ROOM_SHARE = 0.9;

export function sizeRowLabels(chart) {
  const scene = flock.scene;
  const camera = scene?.activeCamera;
  const engine = scene?.getEngine();
  if (!camera || !engine || !chart.labelParts.length) return;
  worldScale ??= new flock.BABYLON.Vector3();
  chart.mesh.getWorldMatrix().decompose(worldScale);
  const across = (Math.abs(worldScale.x) + Math.abs(worldScale.y)) / 2 || 1;
  const font = labelPixels();
  const front = chart.front ?? -iconDepth(chart.shape, chart.size) / 2;
  basePoint ??= new flock.BABYLON.Vector3();
  let widest = 0;
  let raised = -Infinity;
  let lowered = Infinity;
  let heading = null;
  for (const label of chart.labelParts) {
    const own = font * (label.fontShare ?? 1);
    if (label.font !== own) paintLabel(label, own);
    if (label.place.fit === 'width') widest = Math.max(widest, label.layout.bubbleWidth);
  }
  for (const label of chart.labelParts) {
    const place = label.place;
    basePoint.set(place.x, place.y, front);
    flock.BABYLON.Vector3.TransformCoordinatesToRef(
      basePoint,
      chart.mesh.getWorldMatrix(),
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
