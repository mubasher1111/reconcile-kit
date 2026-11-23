// Generates the sample files in /examples with a correct running balance.
import { writeFileSync, mkdirSync } from 'node:fs';
import { toCSV } from '../src/csv.js';

const fmt = (n) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const txns = [
  ['04-Nov-2026', 'IBFT FROM AHMED TEXT INV-1001', '', 'cr', 150000],
  ['06-Nov-2026', 'CASH DEPOSIT BILAL TRADERS', '', 'cr', 45500],
  ['07-Nov-2026', 'K-ELECTRIC BILL PAYMENT', '', 'dr', 18450],
  ['10-Nov-2026', 'RAAST P2P CRESCENT GARMENTS', '', 'cr', 100000],
  ['12-Nov-2026', 'IBFT 1005 DAWOOD', '', 'cr', 75000],
  ['14-Nov-2026', 'INWARD REMITTANCE NOOR FAB', '', 'cr', 30000],
  ['15-Nov-2026', 'SALARY TRANSFER NOV', '', 'dr', 95000],
  ['18-Nov-2026', 'FT AHMED TEXTILES', '', 'cr', 32250],
  ['20-Nov-2026', 'NOOR FAB INV-1006 BAL', '', 'cr', 30000],
  ['20-Nov-2026', 'CHQ DEPOSIT', '445566', 'cr', 12000],
  ['25-Nov-2026', 'IBFT FROM 03001234567', '', 'cr', 9999],
  ['30-Nov-2026', 'BANK CHARGES / FED', '', 'dr', 150],
];

let balance = 500000;
const statement = [
  ['Meezan Bank Limited', '', '', '', '', '', ''],
  ['Account Statement for the period 01-Nov-2026 to 30-Nov-2026', '', '', '', '', '', ''],
  ['Account Title: ZEXCART TRADING', '', '', '', '', '', ''],
  ['Date', 'Value Date', 'Narration', 'Cheque No', 'Debit', 'Credit', 'Balance'],
  ['01-Nov-2026', '01-Nov-2026', 'OPENING BALANCE', '', '', '', fmt(balance)],
];
for (const [date, text, chq, side, amt] of txns) {
  balance += side === 'cr' ? amt : -amt;
  statement.push([date, date, text, chq, side === 'dr' ? fmt(amt) : '', side === 'cr' ? fmt(amt) : '', fmt(balance)]);
}

const invoices = [
  ['Invoice No', 'Invoice Date', 'Customer', 'Amount (PKR)'],
  ['INV-1001', '01/11/2026', 'Ahmed Textiles', '1,50,000'],
  ['INV-1002', '02/11/2026', 'Bilal Traders', '45,500'],
  ['INV-1003', '03/11/2026', 'Crescent Garments', '80,000'],
  ['INV-1004', '05/11/2026', 'Crescent Garments', '20,000'],
  ['INV-1005', '06/11/2026', 'Dawood Enterprises', '75,000'],
  ['INV-1006', '08/11/2026', 'Noor Fabrics', '60,000'],
  ['INV-1007', '10/11/2026', 'Ahmed Textiles', '32,250'],
  ['INV-1008', '12/11/2026', 'Faisal & Sons', '25,000'],
  ['INV-1009', '15/11/2026', 'Ghani Store', '12,000'],
  ['INV-1010', '15/11/2026', 'Hassan Brothers', '12,000'],
];

mkdirSync(new URL('../examples/', import.meta.url), { recursive: true });
writeFileSync(new URL('../examples/bank-statement.csv', import.meta.url), toCSV(statement));
writeFileSync(new URL('../examples/invoices.csv', import.meta.url), toCSV(invoices));
console.log('examples written; closing balance', fmt(balance));
