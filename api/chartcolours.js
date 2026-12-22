export const DEFAULT_COLOURS = '__default__';
export const CHART_PALETTE = [
  '#ef476f',
  '#118ab2',
  '#ffd166',
  '#06d6a0',
  '#9b5de5',
  '#f78c6b',
  '#073b4c',
];
export const EMPTY_COLOUR = '#9ca3af';

export function paletteColours(count) {
  const colours = Array.from({ length: count }, (_, i) => CHART_PALETTE[i % CHART_PALETTE.length]);
  if (count > 1 && colours[count - 1] === colours[0]) {
    colours[count - 1] = CHART_PALETTE[count % CHART_PALETTE.length];
  }
  return colours;
}
