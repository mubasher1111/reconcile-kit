// Parsing amounts and dates the way they appear in Pakistani (and most South
// Asian) bank statements and accounting exports.

const MONTHS = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
  january: 1, february: 2, march: 3, april: 4, june: 6, july: 7, august: 8, september: 9, october: 10,
  november: 11, december: 12,
};

/**
 * Parses an amount string. Handles "1,50,000.00", "Rs. 1,000", "PKR 500",
 * "(2,500)" and "2,500-" (negative), "500 Dr" / "500 Cr", and "-500".
 * Returns NaN for empty or invalid input.
 */
export function parseAmount(input) {
  if (typeof input === 'number') return input;
  if (input === null || input === undefined) return NaN;
  let s = String(input).trim();
  if (!s || s === '-' || s === '--') return NaN;
  let sign = 1;
  if (/^\(.*\)$/.test(s)) { sign = -1; s = s.slice(1, -1); }
  if (/\bdr\.?$/i.test(s)) { sign = -1; s = s.replace(/\bdr\.?$/i, ''); }
  s = s.replace(/\bcr\.?$/i, '');
  if (/-\s*$/.test(s)) { sign = -sign; s = s.replace(/-\s*$/, ''); }
  s = s.replace(/(pkr|rs\.?|₨)/gi, '').replace(/[,\s]/g, '');
  if (s.startsWith('-')) { sign = -sign; s = s.slice(1); }
  if (s.startsWith('+')) s = s.slice(1);
  if (!/^\d*\.?\d+$/.test(s)) return NaN;
  return sign * Number(s);
}

function makeDate(y, m, d) {
  if (y < 100) y += y < 70 ? 2000 : 1900;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return date;
}

/**
 * Parses a date into a UTC Date at midnight, or null.
 * Accepts 05/11/2026, 05-11-2026, 05.11.2026 (day first by default),
 * 2026-11-05, 05-Nov-2026, 5 Nov 2026, Nov 5, 2026, and Excel serial numbers.
 * @param {string|number|Date} input
 * @param {{ dayFirst?: boolean }} [options]  dayFirst=false for US-style MM/DD/YYYY
 */
export function parseDate(input, { dayFirst = true } = {}) {
  if (input instanceof Date) return Number.isNaN(input.getTime()) ? null : new Date(Date.UTC(input.getFullYear(), input.getMonth(), input.getDate()));
  if (input === null || input === undefined) return null;
  const s = String(input).trim();
  if (!s) return null;

  // Excel serial date (days since 1899-12-30)
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const n = Math.floor(Number(s));
    if (n > 20000 && n < 80000) return new Date(Date.UTC(1899, 11, 30) + n * 86400000);
  }

  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s);
  if (m) return makeDate(+m[1], +m[2], +m[3]);

  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/.exec(s);
  if (m) {
    let [a, b] = [+m[1], +m[2]];
    if (a > 12 && b <= 12) return makeDate(+m[3], b, a);
    if (b > 12 && a <= 12) return makeDate(+m[3], a, b);
    return dayFirst ? makeDate(+m[3], b, a) : makeDate(+m[3], a, b);
  }

  m = /^(\d{1,2})[-\s/.]([a-z]{3,9})[-\s/.,]+(\d{2,4})/i.exec(s);
  if (m && MONTHS[m[2].toLowerCase()]) return makeDate(+m[3], MONTHS[m[2].toLowerCase()], +m[1]);

  m = /^([a-z]{3,9})[-\s.]+(\d{1,2}),?[-\s]+(\d{2,4})/i.exec(s);
  if (m && MONTHS[m[1].toLowerCase()]) return makeDate(+m[3], MONTHS[m[1].toLowerCase()], +m[2]);

  return null;
}

/** Formats a UTC date as YYYY-MM-DD. */
export function formatDate(date) {
  return date ? date.toISOString().slice(0, 10) : '';
}

/** Whole days from a to b (b - a). */
export function daysBetween(a, b) {
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}
