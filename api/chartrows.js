export const COUNT_ROWS = '__count_rows__';
export const NO_COLUMN = '__none__';

export const columnOfType = (specs, ...types) =>
  specs.find((spec) => types.includes(spec?.type))?.name;

export function columnDefaults(specs) {
  const untyped = specs.slice(1).find((spec) => !spec?.type)?.name;
  return {
    LABELS: specs.map((spec) => spec?.name).find((name) => typeof name === 'string'),
    SIZES: columnOfType(specs, 'number', 'money') ?? untyped ?? COUNT_ROWS,
  };
}

function columnIndex(columns, name) {
  if (typeof name !== 'string' || name === '') return -1;
  const exact = columns.indexOf(name);
  if (exact !== -1) return exact;
  const lower = name.toLowerCase();
  return columns.findIndex((c) => String(c).toLowerCase() === lower);
}

function sizeOf(value) {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string' || value.trim() === '') return NaN;
  return Number(value);
}

const addAmounts = (a, b) => Math.max(-Number.MAX_VALUE, Math.min(Number.MAX_VALUE, a + b));

const columnNames = (table) => (Array.isArray(table?.columns) ? table.columns.map(String) : []);

export const tableColumnIndex = (table, name) => columnIndex(columnNames(table), name);

// One entry per label, in table order, with its amounts added up. Each extra is
// [column, read], and comes from the first row of its label.
export function chartRows(
  table,
  { labels, sizes, signed = false, most = Infinity, rowNumbers = false, extras = {} } = {}
) {
  const columns = columnNames(table);
  const labelAt = rowNumbers ? -1 : columnIndex(columns, labels);
  if (!rowNumbers && labelAt === -1) return [];
  const counting = sizes === COUNT_ROWS;
  const sizeAt = counting ? -1 : columnIndex(columns, sizes);
  if (!counting && sizeAt === -1) return [];
  const readers = Object.entries(extras).map(([key, [column, read]]) => {
    const at = columnIndex(columns, column);
    return [key, (row) => (at === -1 ? null : read(String(row[at] ?? '')))];
  });

  const byLabel = new Map();
  for (const [index, row] of (Array.isArray(table?.rows) ? table.rows : []).entries()) {
    if (!Array.isArray(row)) continue;
    const raw = rowNumbers ? index + 1 : row[labelAt];
    const label = String(raw ?? '').trim();
    if (label === '') continue;
    const value = counting ? 1 : sizeOf(row[sizeAt]);
    if (!Number.isFinite(value) || (value <= 0 && !signed)) continue;
    const entry = byLabel.get(label);
    if (entry) {
      entry.value = addAmounts(entry.value, value);
    } else if (byLabel.size < most) {
      const made = { label, value };
      for (const [key, read] of readers) made[key] = read(row);
      if (typeof raw === 'boolean') made.ticked = raw;
      byLabel.set(label, made);
    }
  }
  return [...byLabel.values()];
}
