import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  parseCSV, toCSV, parseAmount, parseDate, formatDate,
  readStatement, readRecords, reconcile, reconcileFiles, toReportRows, toReportCSV,
} from '../src/index.js';

const ex = (f) => readFileSync(new URL(`../examples/${f}`, import.meta.url), 'utf8');

test('csv: quotes, commas, newlines, delimiters', () => {
  assert.deepEqual(parseCSV('a,"b,c","d ""q"""\n1,2,3\n'), [['a', 'b,c', 'd "q"'], ['1', '2', '3']]);
  assert.deepEqual(parseCSV('"multi\nline",x\r\n\r\ny,z'), [['multi\nline', 'x'], ['y', 'z']]);
  assert.deepEqual(parseCSV('a;b;c\n1;2;3'), [['a', 'b', 'c'], ['1', '2', '3']]);
  assert.deepEqual(parseCSV('a\tb\n1\t2'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(parseCSV('﻿Date,Amount\n'), [['Date', 'Amount']]);
  assert.equal(toCSV([['a', 'b,c', 'say "hi"']]), 'a,"b,c","say ""hi"""\r\n');
});

test('amounts', () => {
  assert.equal(parseAmount('1,50,000.00'), 150000);
  assert.equal(parseAmount('Rs. 1,000'), 1000);
  assert.equal(parseAmount('PKR 2,500.50'), 2500.5);
  assert.equal(parseAmount('(2,500)'), -2500);
  assert.equal(parseAmount('2,500-'), -2500);
  assert.equal(parseAmount('500 Dr'), -500);
  assert.equal(parseAmount('500 CR'), 500);
  assert.equal(parseAmount('-75'), -75);
  assert.equal(parseAmount(42), 42);
  assert.ok(Number.isNaN(parseAmount('')));
  assert.ok(Number.isNaN(parseAmount('-')));
  assert.ok(Number.isNaN(parseAmount('abc')));
});

test('dates', () => {
  const d = (s, o) => formatDate(parseDate(s, o));
  assert.equal(d('05/11/2026'), '2026-11-05');
  assert.equal(d('05/11/2026', { dayFirst: false }), '2026-05-11');
  assert.equal(d('25/11/2026', { dayFirst: false }), '2026-11-25'); // unambiguous
  assert.equal(d('05-11-26'), '2026-11-05');
  assert.equal(d('05.11.2026'), '2026-11-05');
  assert.equal(d('2026-11-05'), '2026-11-05');
  assert.equal(d('05-Nov-2026'), '2026-11-05');
  assert.equal(d('5 November 2026'), '2026-11-05');
  assert.equal(d('Nov 5, 2026'), '2026-11-05');
  assert.equal(d('46331'), '2026-11-05'); // Excel serial
  assert.equal(parseDate('31/02/2026'), null);
  assert.equal(parseDate('hello'), null);
});

test('statement: finds header below a title block and reads Dr/Cr', () => {
  const s = readStatement(ex('bank-statement.csv'));
  assert.deepEqual(s.columns, { date: 0, description: 2, debit: 4, credit: 5, reference: 3, balance: 6 });
  assert.equal(s.transactions.length, 12);
  assert.equal(s.skipped, 1); // opening balance row
  assert.equal(s.transactions[0].amount, 150000);
  assert.equal(s.transactions[2].amount, -18450);
  assert.equal(s.transactions[9].reference, '445566');
});

test('statement: single signed Amount column and objects', () => {
  const rows = [['Txn Date', 'Particulars', 'Amount'], ['01/11/2026', 'IN', '1,000'], ['02/11/2026', 'OUT', '-250']];
  assert.deepEqual(readStatement(rows).transactions.map((t) => t.amount), [1000, -250]);
  const objs = [{ Date: '2026-11-01', Narration: 'x', Credit: '500', Debit: '' }];
  assert.equal(readStatement(objs).transactions[0].amount, 500);
  assert.throws(() => readStatement('Foo,Bar\n1,2'), /Could not find the statement columns/);
});

test('records: invoice columns', () => {
  const r = readRecords(ex('invoices.csv'));
  assert.deepEqual(r.columns, { number: 0, date: 1, party: 2, amount: 3 });
  assert.equal(r.records.length, 10);
  assert.equal(r.records[0].amount, 150000);
  assert.equal(formatDate(r.records[0].date), '2026-11-01');
});

test('reconcile: sample files', () => {
  const r = reconcileFiles(ex('bank-statement.csv'), ex('invoices.csv'));
  const byInv = (n) => r.matches.find((m) => m.records.some((x) => x.number === n));

  const m1 = byInv('INV-1001');
  assert.equal(m1.confidence, 'high');
  assert.equal(m1.type, 'one-to-one');

  assert.equal(byInv('INV-1005').confidence, 'high'); // digits of invoice no. + party
  assert.equal(byInv('INV-1002').bank[0].description, 'CASH DEPOSIT BILAL TRADERS');

  const group = byInv('INV-1003');
  assert.equal(group.type, 'one-to-many');
  assert.deepEqual(group.records.map((x) => x.number).sort(), ['INV-1003', 'INV-1004']);

  const inst = byInv('INV-1006');
  assert.equal(inst.type, 'many-to-one');
  assert.equal(inst.bank.length, 2);

  // Two invoices of Rs 12,000 and a cheque that names neither: matched, but flagged low.
  const cheque = r.matches.find((m) => m.bank[0].description === 'CHQ DEPOSIT');
  assert.equal(cheque.confidence, 'low');
  assert.match(cheque.reasons.join(' '), /same amount: please check/);

  assert.deepEqual(r.unmatchedBank.map((b) => b.description).sort(),
    ['BANK CHARGES / FED', 'IBFT FROM 03001234567', 'K-ELECTRIC BILL PAYMENT', 'SALARY TRANSFER NOV']);
  assert.equal(r.unmatchedRecords.length, 2);
  assert.ok(r.unmatchedRecords.some((x) => x.number === 'INV-1008'));
  assert.equal(r.summary.matchedBankAmount, r.summary.matchedRecordAmount);
});

test('reconcile: options', () => {
  const bank = readStatement([['Date', 'Narration', 'Credit', 'Debit'], ['10/11/2026', 'ALI', '999', ''], ['10/11/2026', 'RENT', '', '999']]).transactions;
  const recs = readRecords([['Invoice', 'Date', 'Amount'], ['A1', '01/11/2026', '1,000']]).records;
  assert.equal(reconcile(bank, recs).matches.length, 0);
  assert.equal(reconcile(bank, recs, { tolerance: 1 }).matches.length, 1);
  assert.equal(reconcile(bank, recs, { tolerance: 1, direction: 'in' }).matches[0].bank[0].description, 'ALI');
  assert.equal(reconcile(bank, recs, { tolerance: 1, direction: 'out' }).matches[0].bank[0].description, 'RENT');
  assert.equal(reconcile(bank, recs, { tolerance: 1, daysAfter: 5 }).matches.length, 0);
});

test('reconcile: numeric invoice number is not matched inside longer numbers', () => {
  const bank = readStatement([['Date', 'Narration', 'Credit'], ['10/11/2026', 'IBFT A/C 0012345678', '500']]).transactions;
  const recs = readRecords([['Invoice', 'Date', 'Amount'], ['2345', '09/11/2026', '500'], ['2346', '09/11/2026', '500']]).records;
  const r = reconcile(bank, recs);
  assert.equal(r.matches[0].confidence, 'low');
  assert.doesNotMatch(r.matches[0].reasons.join(' '), /invoice no/);
});

test('report rows and CSV', () => {
  const r = reconcileFiles(ex('bank-statement.csv'), ex('invoices.csv'));
  const rows = toReportRows(r);
  assert.equal(rows[0][0], 'Status');
  assert.equal(rows.filter((x) => x[0] === 'Bank entry not matched').length, 4);
  assert.equal(rows.filter((x) => x[0] === 'Invoice not matched').length, 2);
  assert.ok(toReportCSV(r).startsWith('Status,Confidence,Score'));
});

test('cli: prints summary and writes report', () => {
  const bin = fileURLToPath(new URL('../bin/reconcile-kit.js', import.meta.url));
  const bankFile = fileURLToPath(new URL('../examples/bank-statement.csv', import.meta.url));
  const invFile = fileURLToPath(new URL('../examples/invoices.csv', import.meta.url));
  const out = execFileSync(process.execPath, [bin, bankFile, invFile], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  assert.match(out, /Matched: 7 \(high 2, medium 4, low 1\)/);
  assert.match(out, /Invoices not matched/);
  const json = JSON.parse(execFileSync(process.execPath, [bin, bankFile, invFile, '--json'], { encoding: 'utf8' }));
  assert.equal(json.summary.matches, 7);
});

test('options passed as undefined keep their defaults', () => {
  const tx = readStatement([['Date', 'Narration', 'Credit', 'Debit'], ['02/11/2026', 'ALI', '1,000', '']]).transactions;
  const rec = readRecords([['Invoice', 'Date', 'Amount'], ['A1', '01/11/2026', '1,000']]).records;
  const r = reconcile(tx, rec, { tolerance: undefined, daysBefore: undefined, daysAfter: undefined, direction: undefined });
  assert.equal(r.options.tolerance, 0);
  assert.equal(r.options.daysAfter, 60);
  assert.equal(r.options.direction, 'both');
  assert.equal(r.matches.length, 1);
});
