#!/usr/bin/env node
// reconcile-kit CLI: match a bank statement CSV against an invoices CSV.
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { reconcileFiles, toReportCSV, formatDate } from '../src/index.js';

const HELP = `
reconcile-kit: match bank statement entries with invoices or bills

Usage:
  npx reconcile-kit <bank-statement.csv> <invoices.csv> [options]

Options:
  -o, --out <file>        Save the full report as CSV (opens in Excel)
  -t, --tolerance <n>     Allowed amount difference, e.g. 1 for rounding (default 0)
      --days-after <n>    Payment can be up to n days after the invoice date (default 60)
      --days-before <n>   Payment can be up to n days before the invoice date (default 7)
      --direction <d>     in = money received, out = money paid, both (default)
      --us-dates          Read 03/04/2026 as March 4 (default: 3 April)
      --json              Print the full result as JSON
  -h, --help              Show this help

Example:
  npx reconcile-kit statement.csv invoices.csv --out report.csv
`;

let args;
try {
  args = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: 'string', short: 'o' },
      tolerance: { type: 'string', short: 't' },
      'days-after': { type: 'string' },
      'days-before': { type: 'string' },
      direction: { type: 'string' },
      'us-dates': { type: 'boolean' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });
} catch (err) {
  console.error(err.message + '\n' + HELP);
  process.exit(2);
}

const { values: v, positionals } = args;
if (v.version) {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  console.log(pkg.version);
  process.exit(0);
}
if (v.help || positionals.length !== 2) {
  console.log(HELP);
  process.exit(v.help ? 0 : 2);
}

const num = (s, name) => {
  if (s === undefined) return undefined;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) { console.error(`--${name} must be a number`); process.exit(2); }
  return n;
};
if (v.direction && !['in', 'out', 'both'].includes(v.direction)) {
  console.error('--direction must be in, out or both');
  process.exit(2);
}

const options = Object.fromEntries(Object.entries({
  tolerance: num(v.tolerance, 'tolerance'),
  daysAfter: num(v['days-after'], 'days-after'),
  daysBefore: num(v['days-before'], 'days-before'),
  direction: v.direction,
  dayFirst: !v['us-dates'],
}).filter(([, x]) => x !== undefined));

let result;
try {
  result = reconcileFiles(readFileSync(positionals[0], 'utf8'), readFileSync(positionals[1], 'utf8'), options);
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}

if (v.json) {
  console.log(JSON.stringify(result, null, 2));
} else {
  const s = result.summary;
  const pk = (n) => Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  const cut = (t, n) => (t.length > n ? t.slice(0, n - 1) + '…' : t.padEnd(n));
  console.log(`\nBank entries: ${s.bankTransactions}   Invoices: ${s.records}`);
  console.log(`Matched: ${s.matches} (high ${s.byConfidence.high}, medium ${s.byConfidence.medium}, low ${s.byConfidence.low}) worth Rs ${pk(s.matchedBankAmount)}`);
  console.log(`Not matched: ${s.unmatchedBankCount} bank entries (Rs ${pk(s.unmatchedBankAmount)}), ${s.unmatchedRecordCount} invoices (Rs ${pk(s.unmatchedRecordAmount)})\n`);
  for (const m of result.matches) {
    const bank = m.bank.map((b) => `${formatDate(b.date)} ${b.description}`).join(' + ');
    console.log(`  ${m.confidence.toUpperCase().padEnd(6)} ${cut(bank, 52)} → ${m.records.map((r) => r.number || r.party).join(' + ')}`);
  }
  if (result.unmatchedBank.length) {
    console.log('\n  Bank entries not matched:');
    for (const b of result.unmatchedBank) console.log(`    ${formatDate(b.date)}  ${cut(b.description, 40)} ${pk(b.amount).padStart(12)}`);
  }
  if (result.unmatchedRecords.length) {
    console.log('\n  Invoices not matched:');
    for (const r of result.unmatchedRecords) console.log(`    ${cut(r.number, 12)} ${cut(r.party, 28)} ${pk(r.amount).padStart(12)}`);
  }
  console.log('');
}

if (v.out) {
  writeFileSync(v.out, '﻿' + toReportCSV(result)); // BOM so Excel reads Urdu/UTF-8 correctly
  console.error(`Report saved to ${v.out}`);
} else if (!v.json) {
  console.error('Tip: add --out report.csv to save the full report for Excel.');
}
