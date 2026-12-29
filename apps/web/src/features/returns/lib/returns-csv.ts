/**
 * Returns CSV (#4624 E7)
 *
 * The selected list rows as a spreadsheet. Product names and buyer names come
 * from shops and marketplaces, so a cell opening like a formula is neutralised
 * with Excel's own "treat as text" prefix (the duplicate-positions export rule).
 *
 * @module apps/web/src/features/returns/lib
 */

const FORMULA_PREFIX = /^[=+\-@\t\r]/;

export function csvCell(value: string | number | null): string {
  const raw = value === null ? '' : String(value);
  const safe = typeof value === 'string' && FORMULA_PREFIX.test(raw) ? `'${raw}` : raw;
  return /["\r\n,]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function buildCsv(header: readonly string[], rows: ReadonlyArray<ReadonlyArray<string | number | null>>): string {
  return [header.map(csvCell).join(','), ...rows.map((row) => row.map(csvCell).join(','))].join('\n');
}

/** Downloads an in-memory CSV; the BOM makes Excel read it as UTF-8. */
export function downloadCsv(csv: string, filename: string): void {
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8;' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
