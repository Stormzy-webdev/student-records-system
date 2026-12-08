// RFC 4180 CSV with protection against spreadsheet formula injection: a text
// cell starting with = + - @ (or tab/CR) would run as a formula when opened in
// Excel, so it is prefixed with a single quote. Numbers are left alone.
const FORMULA_START = /^[=+\-@\t\r]/;

function cell(value) {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'number') return String(value);
  let text = String(value);
  if (FORMULA_START.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** columns: [[key, label]], rows: objects. */
export function toCsv(columns, rows) {
  const lines = [columns.map(([, label]) => cell(label)).join(',')];
  for (const row of rows) lines.push(columns.map(([key]) => cell(row[key])).join(','));
  return `${lines.join('\r\n')}\r\n`;
}
