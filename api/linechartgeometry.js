import { columnIndex, PIE_COUNT_ROWS, PIE_PALETTE, sizeOf } from './piegeometry.js';
import { PICTOGRAM_NONE, ROW_STEP } from './pictogramgeometry.js';
import { BAR_LENGTH, tickStep } from './bargeometry.js';
import { MAX_LINE_POINTS } from './linegeometry.js';
import { MAX_DATA_LENGTH } from '../config.js';
import { drawnLines } from './axisgeometry.js';

export const LINE_CHART_SIZE = 1;
export const LINE_CHART_WIDTH = 0.15;
export const LINE_CHART_COLOUR = PIE_PALETTE[1];

const EPSILON = 1e-9;

const tidy = (value) => Number(value.toPrecision(12));

export function lineChartColumnDefaults(specs) {
  const names = specs.map((spec) => spec?.name).filter((name) => typeof name === 'string');
  const numeric = specs.find((spec) => ['number', 'money'].includes(spec?.type))?.name;
  const untyped = specs.slice(1).find((spec) => !spec?.type)?.name;
  return {
    LABELS: names[0],
    SIZES: numeric ?? untyped ?? PIE_COUNT_ROWS,
  };
}

export function lineChartRows(table, { labels, sizes } = {}) {
  const columns = Array.isArray(table?.columns) ? table.columns.map(String) : [];
  const rows = Array.isArray(table?.rows) ? table.rows : [];
  const unlabelled = labels === PICTOGRAM_NONE;
  const labelAt = unlabelled ? -1 : columnIndex(columns, labels);
  if (!unlabelled && labelAt === -1) return [];
  const counting = sizes === PIE_COUNT_ROWS;
  const sizeAt = counting ? -1 : columnIndex(columns, sizes);
  if (!counting && sizeAt === -1) return [];

  const byLabel = new Map();
  for (const [index, row] of rows.entries()) {
    if (!Array.isArray(row)) continue;
    const raw = unlabelled ? index + 1 : row[labelAt];
    const label = String(raw ?? '').trim();
    if (label === '') continue;
    const value = counting ? 1 : sizeOf(row[sizeAt]);
    if (!Number.isFinite(value)) continue;
    const entry = byLabel.get(label);
    if (entry) {
      entry.value += value;
    } else if (byLabel.size < MAX_LINE_POINTS) {
      const made = { label, value };
      if (typeof raw === 'boolean') made.ticked = raw;
      byLabel.set(label, made);
    }
  }
  return [...byLabel.values()];
}

export function lineChartLayout(
  rows,
  { size = LINE_CHART_SIZE, scale = null, numbers: showNumbers = true, axes: showAxes = true } = {}
) {
  const count = rows.length;
  const step = size * ROW_STEP;
  const low = Math.min(0, ...rows.map((row) => row.value));
  const high = Math.max(0, ...rows.map((row) => row.value));
  const extent = high - low;
  const fits = Number.isFinite(scale) && scale > 0 && extent / scale <= MAX_DATA_LENGTH;
  const per = fits ? scale : extent / (BAR_LENGTH * size) || 1;
  const width = Math.max(size, (count - 1) * step + size);
  const start = -width / 2;
  const along = (r) => start + r * step + size / 2;

  let points = rows.map((row, r) => [along(r), row.value / per, 0]);
  if (points.length < 2) {
    const [x, y] = points[0] ?? [0, 0];
    points = [
      [x - size / 2, y, 0],
      [x + size / 2, y, 0],
    ];
  }
  const labels = rows.map((_, r) => ({
    x: along(r),
    y: low / per,
    side: 'below',
    room: step * Math.SQRT1_2,
  }));
  const numbers = [];
  if (showNumbers && extent > 0) {
    const whole = rows.every((row) => Number.isInteger(row.value));
    const tick = tickStep(extent, whole);
    const first = Math.floor(low / tick + EPSILON);
    const last = Math.ceil(high / tick - EPSILON);
    for (let i = first; i <= last; i++) {
      const value = tidy(i * tick);
      numbers.push({ value, room: tick / per, x: start, y: value / per, side: 'left' });
    }
  }
  const ends = [low, high, ...numbers.map((n) => n.value)].map((value) => value / per);
  const bottom = Math.min(...ends);
  const top = Math.max(...ends);
  const room = step;
  const axes = showAxes
    ? {
        lines: drawnLines([
          [start, bottom, start, top],
          [start, 0, start + width, 0],
        ]),
        value: { x: start, y: top, side: 'above', align: 'end', clear: true, room, title: true },
        category: {
          x: start + width / 2,
          y: low / per,
          side: 'below',
          flat: true,
          clear: true,
          room,
          title: true,
        },
      }
    : null;
  return { per, points, labels, numbers, start, width, bottom: low / per, top: high / per, axes };
}
