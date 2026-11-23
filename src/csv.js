// Small RFC 4180 CSV parser and writer (quoted fields, embedded commas,
// quotes and newlines). Auto-detects comma, semicolon or tab delimiters.

function detectDelimiter(text) {
  const firstLines = text.split(/\r?\n/).slice(0, 10).join('\n');
  const counts = { ',': 0, ';': 0, '\t': 0 };
  let inQuotes = false;
  for (const ch of firstLines) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && ch in counts) counts[ch]++;
  }
  const [best, count] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return count > 0 ? best : ',';
}

/**
 * Parses CSV text into an array of rows (arrays of strings).
 * Empty lines are skipped.
 * @param {string} text
 * @param {{ delimiter?: string }} [options]
 */
export function parseCSV(text, { delimiter } = {}) {
  const s = String(text ?? '').replace(/^﻿/, '');
  const d = delimiter ?? detectDelimiter(s);
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field === '') inQuotes = true;
    else if (ch === d) { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

function escapeField(value) {
  const v = value === null || value === undefined ? '' : String(value);
  return /[",\r\n]/.test(v) || /^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** Converts rows (arrays) to CSV text with CRLF line endings (Excel-friendly). */
export function toCSV(rows) {
  return rows.map((r) => r.map(escapeField).join(',')).join('\r\n') + '\r\n';
}
