import { PIE_COUNT_ROWS, PIE_DEFAULT_COLOURS } from './piegeometry.js';
import { PICTOGRAM_NONE, pictogramRows, ROW_STEP } from './pictogramgeometry.js';
import { MAX_DATA_LENGTH } from '../config.js';
import { drawnLines } from './axisgeometry.js';

export const BAR_LAYOUTS = ['STACK', 'ROW'];
export const BAR_SIZE = 1;
export const BAR_LENGTH = 5;
export const BAR_TICKS = 5;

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
  return pictogramRows(table, { labels, sizes, colours, material, zero: true }).map(
    ({ emoji: _emoji, ...row }) => row
  );
}

export function tickStep(largest, whole = false) {
  if (!(largest > 0)) return 1;
  const rough = largest / BAR_TICKS;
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
  const largest = Math.max(0, ...rows.map((row) => row.value));
  const fits = Number.isFinite(scale) && scale > 0 && largest / scale <= MAX_DATA_LENGTH;
  const per = fits ? scale : largest / (BAR_LENGTH * size) || 1;
  const icons = [];
  const labels = [];
  const numbers = [];
  let longest = 0;
  rows.forEach((row, r) => {
    const across = stack ? r * size * ROW_STEP : 0;
    const up = stack ? 0 : (count - 1 - r) * size * ROW_STEP;
    const length = row.value / per;
    longest = Math.max(longest, length);
    if (length > EPSILON) {
      icons.push({
        row: r,
        left: across,
        bottom: up,
        fraction: length / size,
        cut: stack ? 'y' : 'x',
      });
    }
    labels.push(
      stack
        ? { x: across + size / 2, y: 0, side: 'below', room: size * ROW_STEP * Math.SQRT1_2 }
        : { x: 0, y: up + size / 2, side: 'left', room: size * ROW_STEP }
    );
  });
  const top = stack ? longest : (count - 1) * size * ROW_STEP + size;
  if (showNumbers && largest > 0) {
    const whole = rows.every((row) => Number.isInteger(row.value));
    const step = tickStep(largest, whole);
    const ticks = Math.ceil(largest / step - EPSILON);
    const room = step / per;
    for (let i = 0; i <= ticks; i++) {
      const value = tidy(i * step);
      const along = value / per;
      numbers.push(
        stack
          ? { value, room, x: 0, y: along, side: 'left' }
          : { value, room, x: along, y: top, side: 'above', fit: 'width' }
      );
    }
  }
  const width = stack
    ? Math.max(size, (count - 1) * size * ROW_STEP + size)
    : Math.max(size, longest);
  const start = -width / 2;
  for (const icon of icons) icon.left += start;
  for (const label of [...labels, ...numbers]) label.x += start;
  const end = Math.max(longest, ...numbers.map((n) => n.value / per));
  const axes = showAxes ? barAxes({ stack, start, width, top, end, size }) : null;
  return { per, icons, labels, numbers, key: null, start, width, axes };
}

function barAxes({ stack, start, width, top, end, size }) {
  const room = size * ROW_STEP;
  if (stack) {
    return {
      lines: drawnLines([
        [start, 0, start, end],
        [start, 0, start + width, 0],
      ]),
      value: { x: start, y: end, side: 'above', align: 'end', clear: true, room, title: true },
      category: {
        x: start + width / 2,
        y: 0,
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
      [start, top, start + end, top],
      [start, 0, start, top],
    ]),
    value: { x: start, y: top, side: 'above', align: 'start', clear: true, room, title: true },
    category: { x: start, y: 0, side: 'below', flat: true, align: 'end', room, title: true },
  };
}
