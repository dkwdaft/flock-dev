import { PIE_COUNT_ROWS, PIE_DEFAULT_COLOURS } from './piegeometry.js';
import { PICTOGRAM_NONE, pictogramRows, ROW_STEP } from './pictogramgeometry.js';
import { MAX_DATA_LENGTH } from '../config.js';
import { drawnLines } from './axisgeometry.js';

export const BAR_LAYOUTS = ['STACK', 'ROW'];
export const BAR_SIZE = 1;
export const BAR_LENGTH = 5;
export const BAR_TICKS = 5;
export const MAX_BARS = 100;

const NICE_STEPS = [1, 2, 2.5, 5];
const EPSILON = 1e-9;

const tidy = (value) => Number(value.toPrecision(12));

export function barColumnDefaults(specs) {
  const names = specs.map((spec) => spec?.name).filter((name) => typeof name === 'string');
  const numeric = specs.find((spec) => ['number', 'money'].includes(spec?.type))?.name;
  const untyped = specs.slice(1).find((spec) => !spec?.type)?.name;
  const colour = specs.find((spec) => spec?.type === 'color')?.name;
  const material = specs.find((spec) => spec?.type === 'material')?.name;
  return {
    LABELS: names[0],
    SIZES: numeric ?? untyped ?? PIE_COUNT_ROWS,
    COLOURS: colour ?? PIE_DEFAULT_COLOURS,
    MATERIAL: material ?? PICTOGRAM_NONE,
  };
}

export function barRows(
  table,
  { labels, sizes, colours = PIE_DEFAULT_COLOURS, material = PICTOGRAM_NONE } = {}
) {
  const options = { labels, sizes, colours, material, signed: true, most: MAX_BARS };
  return pictogramRows(table, options).map(({ emoji: _emoji, ...row }) => row);
}

export function tickStep(largest, whole = false) {
  if (!(largest > 0)) return 1;
  const rough = Math.min(largest, Number.MAX_VALUE) / BAR_TICKS;
  let scale = 10 ** Math.floor(Math.log10(rough));
  if (!(scale > 0)) return largest;
  for (;;) {
    for (const step of NICE_STEPS) {
      const value = tidy(step * scale);
      if (whole && !Number.isInteger(value)) continue;
      if (value >= rough * (1 - EPSILON)) return value;
    }
    scale *= 10;
  }
}

// Divides before subtracting, as the whole range can be too large for a number.
export function unitsPer({ low, high, size, scale }) {
  const range = (per) => high / per - low / per;
  if (Number.isFinite(scale) && scale > 0 && range(scale) <= MAX_DATA_LENGTH) return scale;
  return Math.min(range(BAR_LENGTH * size), Number.MAX_VALUE) || 1;
}

export function scaleMarks({ low, high, per, whole }) {
  const step = tickStep(high - low, whole);
  const first = Math.floor(low / step + EPSILON);
  const last = Math.ceil(high / step - EPSILON);
  const marks = [];
  for (let i = first; i <= last; i++) {
    const value = tidy(i * step);
    if (Number.isFinite(value)) marks.push({ value, along: value / per, room: step / per });
  }
  return marks;
}

export function barLayout(
  rows,
  {
    size = BAR_SIZE,
    layout = 'STACK',
    scale = null,
    numbers: showNumbers = true,
    axes: showAxes = true,
  } = {}
) {
  const count = rows.length;
  const stack = layout !== 'ROW';
  const low = Math.min(0, ...rows.map((row) => row.value));
  const high = Math.max(0, ...rows.map((row) => row.value));
  const per = unitsPer({ low, high, size, scale });
  const whole = rows.every((row) => Number.isInteger(row.value));
  const marks = showNumbers && high > low ? scaleMarks({ low, high, per, whole }) : [];
  const ends = [low / per, high / per, ...marks.map((mark) => mark.along)];
  const from = Math.min(...ends);
  const to = Math.max(...ends);
  const icons = [];
  const labels = [];
  rows.forEach((row, r) => {
    const across = stack ? r * size * ROW_STEP : 0;
    const up = stack ? 0 : (count - 1 - r) * size * ROW_STEP;
    const along = Math.min(0, row.value / per);
    const length = Math.abs(row.value / per);
    if (length > EPSILON) {
      icons.push({
        row: r,
        left: stack ? across : along,
        bottom: stack ? along : up,
        fraction: length / size,
        cut: stack ? 'y' : 'x',
      });
    }
    labels.push(
      stack
        ? { x: across + size / 2, y: from, side: 'below', room: size * ROW_STEP * Math.SQRT1_2 }
        : { x: low / per, y: up + size / 2, side: 'left', room: size * ROW_STEP }
    );
  });
  const top = stack ? high / per : (count - 1) * size * ROW_STEP + size;
  const numbers = marks.map(({ value, along, room }) =>
    stack
      ? { value, room, x: 0, y: along, side: 'left' }
      : { value, room, x: along, y: top, side: 'above', fit: 'width' }
  );
  const width = Math.max(
    size,
    stack ? (count - 1) * size * ROW_STEP + size : high / per - low / per
  );
  const start = -width / 2;
  const zero = stack ? start : start - low / per;
  for (const icon of icons) icon.left += zero;
  for (const label of [...labels, ...numbers]) label.x += zero;
  const axes = showAxes ? barAxes({ stack, start, zero, width, top, from, to, size }) : null;
  return { per, icons, labels, numbers, key: null, start, width, axes };
}

function barAxes({ stack, start, zero, width, top, from, to, size }) {
  const room = size * ROW_STEP;
  if (stack) {
    return {
      lines: drawnLines([
        [start, from, start, to],
        [start, 0, start + width, 0],
      ]),
      value: { x: start, y: to, side: 'above', align: 'end', clear: true, room, title: true },
      category: {
        x: start + width / 2,
        y: from,
        side: 'below',
        flat: true,
        clear: true,
        room,
        title: true,
      },
    };
  }
  return {
    lines: drawnLines([
      [zero + from, top, zero + to, top],
      [zero, 0, zero, top],
    ]),
    value: {
      x: zero + from,
      y: top,
      side: 'above',
      align: 'start',
      clear: true,
      room,
      title: true,
    },
    category: { x: start, y: 0, side: 'below', flat: true, align: 'end', room, title: true },
  };
}
