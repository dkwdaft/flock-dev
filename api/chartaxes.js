import { excludeFromEffects, shortLabel } from './dataLabels.js';
import { COUNT_ROWS, NO_COLUMN, tableColumnIndex } from './chartrows.js';
import { AXIS_COLOUR, AXIS_THICKNESS, AXIS_TITLES, axisGeometry } from './axisgeometry.js';
import { chartData } from './tableViews.js';
import { columnHeading, addTextLabel } from './chartlabels.js';

let flock;

export function setFlockReference(ref) {
  flock = ref;
}

export function clearAxes(chart) {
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

export function drawAxes(chart, axes, z) {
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
  const table = chartData(chart);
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

export function axisTexts(chart) {
  const counting = chart.sizes === COUNT_ROWS;
  const unlabelled = chart.labelColumn === NO_COLUMN;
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

export function readAxisOptions(chart, options) {
  if ('axes' in options) chart.axes = options.axes !== false;
  for (const name of ['labelsTitle', 'amountTitle']) {
    if (name in options) chart[name] = axisTitle(options[name]);
    const text = `${name}Text`;
    if (text in options) chart[text] = String(options[text] ?? '').trim();
  }
}

export function axisTitles(chart, axes) {
  if (!axes) return [];
  const texts = axisTexts(chart);
  return ['value', 'category']
    .filter((axis) => texts[axis])
    .map((axis) => addTextLabel(chart, `${axis}Title`, shortLabel(texts[axis]), axes[axis]));
}
