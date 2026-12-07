// CSV Export Utility
// Protects against spreadsheet formula injection by prefixing dangerous values

export function escapeCsvValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  // Prefix values that could be interpreted as formulas
  if (str.startsWith('=') || str.startsWith('+') || str.startsWith('-') || str.startsWith('@') || str.startsWith('\t') || str.startsWith('\r') || str.startsWith('\n')) {
    return "'" + str;
  }
  // Escape quotes
  if (str.includes('"') || str.includes(',') || str.includes('\n') || str.includes('\r')) {
    return '"' + str.replace(/"/g, '""') + '"';
  }
  return str;
}

export function generateCsv<T>(headers: string[], rows: T[], rowMapper: (item: T) => string[]): string {
  const headerRow = headers.map(escapeCsvValue).join(',');
  const dataRows = rows.map(row => rowMapper(row).map(escapeCsvValue).join(','));
  return [headerRow, ...dataRows].join('\n');
}

export function downloadCsv(csvContent: string, filename: string) {
  // Add BOM for UTF-8 support in Excel
  const bom = '\uFEFF';
  const blob = new Blob([bom + csvContent], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// Convenience function for direct array of arrays
export function downloadCsvFromArrays(headers: string[], rows: string[][], filename: string) {
  const csv = generateCsv(headers, rows, (r) => r);
  downloadCsv(csv, filename);
}