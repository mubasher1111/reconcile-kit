// Turns raw rows from a bank statement or an invoice/ledger export into clean
// transaction objects, by finding the header row and recognising column names.

import { parseCSV } from './csv.js';
import { parseAmount, parseDate } from './parse.js';

const norm = (h) => String(h ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Column names seen in Pakistani bank statements (HBL, Meezan, UBL, MCB,
// Alfalah, JazzCash, Easypaisa...) and accounting software exports.
const BANK_COLUMNS = {
  date: ['date', 'txn date', 'transaction date', 'trans date', 'posting date', 'post date', 'value date', 'booking date', 'tran date'],
  description: ['description', 'narration', 'particulars', 'details', 'transaction details', 'remarks', 'transaction description', 'narrative', 'memo', 'transaction type', 'type'],
  debit: ['debit', 'debits', 'withdrawal', 'withdrawals', 'dr', 'debit amount', 'withdrawal amount', 'paid out', 'money out', 'debit pkr', 'withdrawal dr'],
  credit: ['credit', 'credits', 'deposit', 'deposits', 'cr', 'credit amount', 'deposit amount', 'paid in', 'money in', 'credit pkr', 'deposit cr'],
  amount: ['amount', 'transaction amount', 'amount pkr', 'txn amount'],
  reference: ['reference', 'ref', 'ref no', 'reference no', 'reference number', 'cheque no', 'chq no', 'cheque number', 'instrument no', 'instrument number', 'transaction id', 'txn id', 'tid', 'stan'],
  balance: ['balance', 'running balance', 'closing balance', 'available balance'],
};

const RECORD_COLUMNS = {
  number: ['invoice', 'invoice no', 'invoice number', 'invoice id', 'inv no', 'bill no', 'bill number', 'number', 'no', 'doc no', 'document no', 'voucher no', 'reference', 'ref', 'ref no', 'order no', 'order id'],
  date: ['date', 'invoice date', 'bill date', 'doc date', 'document date', 'issue date', 'order date', 'due date'],
  party: ['customer', 'customer name', 'client', 'client name', 'party', 'party name', 'vendor', 'vendor name', 'supplier', 'supplier name', 'name', 'payee', 'account name', 'bill to'],
  amount: ['amount', 'total', 'invoice total', 'invoice amount', 'grand total', 'net amount', 'amount due', 'balance due', 'total amount', 'bill amount', 'amount pkr', 'total pkr'],
  description: ['description', 'details', 'memo', 'notes', 'narration', 'particulars'],
};

function mapColumns(header, spec) {
  const map = {};
  const used = new Set();
  const headers = header.map(norm);
  // Exact names first, then "starts/ends with" matches, so "Debit" beats "Debit Card No".
  // Within a field, names are tried in priority order ("Narration" before "Type").
  for (const pass of ['exact', 'contains']) {
    for (const [field, names] of Object.entries(spec)) {
      if (map[field] !== undefined) continue;
      for (const name of names) {
        const idx = headers.findIndex((n, i) => !used.has(i) && (pass === 'exact'
          ? n === name
          : name.length > 2 && (n.startsWith(name + ' ') || n.endsWith(' ' + name))));
        if (idx >= 0) { map[field] = idx; used.add(idx); break; }
      }
    }
  }
  return map;
}

function toRows(input) {
  if (Array.isArray(input)) {
    if (input.length && !Array.isArray(input[0]) && typeof input[0] === 'object') {
      const keys = Object.keys(input[0]);
      return [keys, ...input.map((o) => keys.map((k) => o[k]))];
    }
    return input.map((r) => r.map((c) => (c === null || c === undefined ? '' : c instanceof Date ? c : String(c))));
  }
  return parseCSV(input);
}

function findHeader(rows, spec, required) {
  // Banks often put an account summary above the table: scan the first 30 rows.
  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const map = mapColumns(rows[i], spec);
    if (required(map)) return { index: i, map };
  }
  return null;
}

const cell = (row, idx) => (idx === undefined ? '' : row[idx] ?? '');

/**
 * Reads a bank statement.
 * @param {string|Array} input  CSV text, an array of rows, or an array of objects
 * @param {{ dayFirst?: boolean, columns?: object }} [options]
 *   columns: override detection, e.g. { date: 0, description: 2, debit: 3, credit: 4 }
 * @returns {{ transactions: Array, columns: object, skipped: number }}
 *   Each transaction: { id, row, date, description, reference, amount } where
 *   amount is positive for money in (credit) and negative for money out (debit).
 */
export function readStatement(input, { dayFirst = true, columns } = {}) {
  const rows = toRows(input);
  const found = columns
    ? { index: -1, map: columns }
    : findHeader(rows, BANK_COLUMNS, (m) => m.date !== undefined && (m.amount !== undefined || m.debit !== undefined || m.credit !== undefined));
  if (!found) throw new Error('Could not find the statement columns. Expected a Date column and Debit/Credit or Amount columns.');

  const { map } = found;
  const transactions = [];
  let skipped = 0;
  for (let r = found.index + 1; r < rows.length; r++) {
    const row = rows[r];
    const date = parseDate(cell(row, map.date), { dayFirst });
    let amount = NaN;
    if (map.debit !== undefined || map.credit !== undefined) {
      const cr = parseAmount(cell(row, map.credit));
      const dr = parseAmount(cell(row, map.debit));
      if (!Number.isNaN(cr) && cr !== 0) amount = Math.abs(cr);
      else if (!Number.isNaN(dr) && dr !== 0) amount = -Math.abs(dr);
    }
    if (Number.isNaN(amount) && map.amount !== undefined) amount = parseAmount(cell(row, map.amount));
    if (!date || Number.isNaN(amount) || amount === 0) { skipped++; continue; }
    transactions.push({
      id: `B${transactions.length + 1}`,
      row: r + 1,
      date,
      description: String(cell(row, map.description)).trim(),
      reference: String(cell(row, map.reference)).trim(),
      amount: Math.round(amount * 100) / 100,
    });
  }
  return { transactions, columns: map, skipped };
}

/**
 * Reads invoices, bills or ledger entries to match against the statement.
 * @param {string|Array} input  CSV text, an array of rows, or an array of objects
 * @param {{ dayFirst?: boolean, columns?: object }} [options]
 * @returns {{ records: Array, columns: object, skipped: number }}
 *   Each record: { id, row, number, date, party, description, amount }
 */
export function readRecords(input, { dayFirst = true, columns } = {}) {
  const rows = toRows(input);
  const found = columns
    ? { index: -1, map: columns }
    : findHeader(rows, RECORD_COLUMNS, (m) => m.amount !== undefined && (m.number !== undefined || m.party !== undefined || m.date !== undefined));
  if (!found) throw new Error('Could not find the invoice columns. Expected an Amount column and an Invoice No, Customer or Date column.');

  const { map } = found;
  const records = [];
  let skipped = 0;
  for (let r = found.index + 1; r < rows.length; r++) {
    const row = rows[r];
    const amount = parseAmount(cell(row, map.amount));
    if (Number.isNaN(amount) || amount === 0) { skipped++; continue; }
    records.push({
      id: `R${records.length + 1}`,
      row: r + 1,
      number: String(cell(row, map.number)).trim(),
      date: parseDate(cell(row, map.date), { dayFirst }),
      party: String(cell(row, map.party)).trim(),
      description: String(cell(row, map.description)).trim(),
      amount: Math.round(amount * 100) / 100,
    });
  }
  return { records, columns: map, skipped };
}
