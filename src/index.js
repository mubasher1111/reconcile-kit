import { readStatement, readRecords } from './read.js';
import { reconcile, toReportRows } from './match.js';
import { toCSV } from './csv.js';

export { parseCSV, toCSV } from './csv.js';
export { parseAmount, parseDate, formatDate } from './parse.js';
export { readStatement, readRecords, reconcile, toReportRows };

/**
 * One call from two files to a result: reads the bank statement and the
 * invoice list (CSV text, rows or objects) and reconciles them.
 * @param {string|Array} statement
 * @param {string|Array} invoices
 * @param {object} [options]  reconcile() options plus { dayFirst }
 */
export function reconcileFiles(statement, invoices, options = {}) {
  const { dayFirst = true, bankColumns, invoiceColumns, ...rest } = options;
  const s = readStatement(statement, { dayFirst, columns: bankColumns });
  const r = readRecords(invoices, { dayFirst, columns: invoiceColumns });
  const result = reconcile(s.transactions, r.records, rest);
  result.read = { bankColumns: s.columns, bankSkipped: s.skipped, invoiceColumns: r.columns, invoiceSkipped: r.skipped };
  return result;
}

/** Returns the reconciliation report as CSV text, ready to open in Excel. */
export function toReportCSV(result) {
  return toCSV(toReportRows(result));
}
