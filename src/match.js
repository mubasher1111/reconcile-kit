// Matching engine: pairs bank transactions with invoices/bills.
//
// 1. One-to-one: same amount (within tolerance), scored by invoice number in
//    the narration, party name in the narration, and how close the dates are.
// 2. One payment for several invoices (e.g. one transfer clearing 3 invoices).
// 3. Several payments for one invoice (instalments), only when the narration
//    names the invoice or the party, to avoid coincidental sums.
// Every match carries a score (0-100), a confidence label and plain reasons.

import { daysBetween, formatDate } from './parse.js';

const STOPWORDS = new Set([
  'ltd', 'pvt', 'private', 'limited', 'co', 'company', 'the', 'and', 'traders', 'trading', 'enterprises',
  'enterprise', 'sons', 'bros', 'brothers', 'store', 'stores', 'shop', 'corporation', 'corp', 'international',
  'industries', 'group', 'mr', 'mrs', 'ms', 'messrs', 'pakistan', 'pk', 'llc', 'inc', 'services', 'solutions',
]);

const lower = (s) => String(s ?? '').toLowerCase();
const alnum = (s) => lower(s).replace(/[^a-z0-9]/g, '');
const tokens = (s) => lower(s).split(/[^a-z0-9]+/).filter(Boolean);
const money = (n) => Math.round(n * 100) / 100;

function bankText(t) {
  return `${t.description} ${t.reference}`;
}

/** How strongly the invoice number appears in the bank text: 0, 'digits' or 'full'. */
function numberHit(number, text) {
  const num = alnum(number);
  if (num.length < 3) return 0;
  const textTokens = tokens(text);
  if (/[a-z]/.test(num)) {
    if (alnum(text).includes(num)) return 'full';
    const digits = num.replace(/[a-z]/g, '');
    if (digits.length >= 3 && textTokens.some((tk) => tk === digits || (tk.endsWith(digits) && /[a-z]$/.test(tk.slice(0, -digits.length))))) return 'digits';
    return 0;
  }
  // Purely numeric invoice numbers must appear as a whole token (or after letters,
  // like "inv1045"), so "1045" doesn't match inside an account number.
  return textTokens.some((tk) => tk === num || (tk.endsWith(num) && /[a-z]$/.test(tk.slice(0, -num.length)))) ? 'full' : 0;
}

/** Fraction (0-1) of the party's meaningful name words found in the bank text. */
function partyHit(party, text) {
  const words = tokens(party).filter((w) => w.length >= 3 && !STOPWORDS.has(w) && !/^\d+$/.test(w));
  if (!words.length) return 0;
  const textTokens = tokens(text);
  let found = 0;
  for (const w of words) {
    // Narrations are often truncated: "AHMED TEXT" for "Ahmed Textiles".
    if (textTokens.some((tk) => tk === w || (tk.length >= 4 && w.startsWith(tk)) || (w.length >= 4 && tk.startsWith(w)))) found++;
  }
  return found / words.length;
}

function dateFit(bank, record, opt) {
  if (!record.date || !bank.date) return { ok: true, points: 0, diff: null };
  const diff = daysBetween(record.date, bank.date); // positive: paid after the invoice date
  const ok = diff >= -opt.daysBefore && diff <= opt.daysAfter;
  const span = diff >= 0 ? opt.daysAfter : opt.daysBefore;
  const points = ok ? Math.round(10 * (1 - Math.abs(diff) / (span + 1))) : 0;
  return { ok, points, diff };
}

function confidence(score) {
  return score >= 80 ? 'high' : score >= 60 ? 'medium' : 'low';
}

function directionOk(t, opt) {
  return opt.direction === 'both' || (opt.direction === 'in' ? t.amount > 0 : t.amount < 0);
}

function describeDays(diff) {
  if (diff === null) return null;
  if (diff === 0) return 'same date';
  return diff > 0 ? `paid ${diff} day${diff === 1 ? '' : 's'} after invoice date` : `paid ${-diff} day${diff === -1 ? '' : 's'} before invoice date`;
}

function scorePair(bank, record, opt) {
  const text = bankText(bank);
  const reasons = [];
  const diffAmount = money(Math.abs(bank.amount) - Math.abs(record.amount));
  if (Math.abs(diffAmount) > opt.tolerance) return null;

  let score = diffAmount === 0 ? 50 : 45;
  reasons.push(diffAmount === 0 ? 'same amount' : `amount differs by ${Math.abs(diffAmount)}`);

  const num = numberHit(record.number, text);
  if (num === 'full') { score += 35; reasons.push(`invoice no. ${record.number} in narration`); }
  else if (num === 'digits') { score += 20; reasons.push(`digits of ${record.number} in narration`); }

  const party = partyHit(record.party, text);
  if (party > 0) { score += Math.round(15 * party); reasons.push(party === 1 ? `party "${record.party}" in narration` : `part of party name in narration`); }

  const d = dateFit(bank, record, opt);
  if (!d.ok && !num) return null; // far apart in time with nothing else linking them
  score += d.points;
  const dayText = describeDays(d.diff);
  if (dayText) reasons.push(d.ok ? dayText : `${dayText} (outside the usual window)`);

  return { score: Math.min(100, score), reasons, difference: diffAmount, numberHit: num, partyHit: party, dateOk: d.ok };
}

/** Finds up to `max` items from `items` whose |amount| sums to target (within tolerance). */
function findSubset(items, target, tolerance, minSize, maxSize) {
  const sorted = [...items].sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
  const amounts = sorted.map((x) => Math.abs(x.amount));
  const suffix = amounts.map((_, i) => amounts.slice(i).reduce((s, v) => s + v, 0));
  const chosen = [];
  let result = null;
  function dfs(start, sum) {
    if (result) return;
    if (chosen.length >= minSize && Math.abs(sum - target) <= tolerance + 1e-9) { result = chosen.map((i) => sorted[i]); return; }
    if (chosen.length === maxSize) return;
    for (let i = start; i < sorted.length; i++) {
      if (sum + amounts[i] > target + tolerance + 1e-9) continue;
      if (sum + suffix[i] < target - tolerance - 1e-9) return;
      chosen.push(i);
      dfs(i + 1, sum + amounts[i]);
      chosen.pop();
      if (result) return;
    }
  }
  dfs(0, 0);
  return result;
}

/**
 * Reconciles bank transactions against invoices/bills.
 * @param {Array} transactions  from readStatement().transactions
 * @param {Array} records       from readRecords().records
 * @param {object} [options]
 * @param {number} [options.tolerance=0]   Allowed amount difference (e.g. 1 for rounding, or bank charges)
 * @param {number} [options.daysBefore=7]  Payment may be this many days before the invoice date
 * @param {number} [options.daysAfter=60]  Payment may be this many days after the invoice date
 * @param {'both'|'in'|'out'} [options.direction='both']  Match money in (credits), money out (debits), or both
 * @param {number} [options.maxGroup=4]    Max invoices settled by one payment (or payments for one invoice)
 * @param {boolean} [options.groups=true]  Look for one-to-many and many-to-one matches
 */
export function reconcile(transactions, records, options = {}) {
  // Options passed as undefined (e.g. from a form or CLI) keep their defaults.
  const given = Object.fromEntries(Object.entries(options).filter(([, v]) => v !== undefined));
  const opt = { tolerance: 0, daysBefore: 7, daysAfter: 60, direction: 'both', maxGroup: 4, groups: true, ...given };
  const bank = transactions.filter((t) => directionOk(t, opt));
  const usedBank = new Set();
  const usedRec = new Set();
  const matches = [];

  // ---- 1. One-to-one ----
  const candidates = [];
  const sameAmountCount = new Map();
  for (const b of bank) {
    for (const r of records) {
      const s = scorePair(b, r, opt);
      if (!s) continue;
      candidates.push({ b, r, ...s });
      sameAmountCount.set(b.id, (sameAmountCount.get(b.id) ?? 0) + 1);
    }
  }
  for (const c of candidates) {
    // Several invoices with the same amount and nothing else to tell them apart.
    if (sameAmountCount.get(c.b.id) > 1 && !c.numberHit && c.partyHit < 0.5) {
      c.score = Math.min(c.score, 55);
      c.reasons.push('other invoices have the same amount: please check');
    }
  }
  candidates.sort((x, y) => y.score - x.score || Math.abs(x.difference) - Math.abs(y.difference));
  for (const c of candidates) {
    if (usedBank.has(c.b.id) || usedRec.has(c.r.id)) continue;
    usedBank.add(c.b.id);
    usedRec.add(c.r.id);
    matches.push({ type: 'one-to-one', bank: [c.b], records: [c.r], score: c.score, confidence: confidence(c.score), reasons: c.reasons, difference: c.difference });
  }

  if (opt.groups && opt.maxGroup >= 2) {
    // ---- 2. One payment, several invoices ----
    for (const b of [...bank].sort((x, y) => Math.abs(y.amount) - Math.abs(x.amount))) {
      if (usedBank.has(b.id)) continue;
      const text = bankText(b);
      const pool = records
        .filter((r) => !usedRec.has(r.id) && Math.abs(r.amount) <= Math.abs(b.amount) + opt.tolerance && dateFit(b, r, opt).ok)
        .map((r) => ({ r, party: partyHit(r.party, text), num: numberHit(r.number, text) }));
      // Prefer invoices of the party named in the narration, then all others.
      const named = pool.filter((p) => p.party >= 0.5 || p.num);
      const tries = named.length >= 2 ? [named, pool] : [pool];
      for (const group of tries) {
        const limited = group.slice(0, 18).map((p) => p.r);
        const found = findSubset(limited, Math.abs(b.amount), opt.tolerance, 2, opt.maxGroup);
        if (!found) continue;
        const info = found.map((r) => pool.find((p) => p.r === r));
        const parties = new Set(found.map((r) => lower(r.party)).filter(Boolean));
        let score = 45;
        const reasons = [`${found.length} invoices add up to the payment`];
        const nums = info.filter((p) => p.num).length;
        if (nums) { score += Math.round(30 * nums / found.length); reasons.push(`${nums} of ${found.length} invoice numbers in narration`); }
        if (info.every((p) => p.party >= 0.5)) { score += 15; reasons.push('party named in narration'); }
        else if (parties.size === 1 && found[0].party) { score += 8; reasons.push(`all invoices are for ${found[0].party}`); }
        const diff = money(Math.abs(b.amount) - found.reduce((s, r) => s + Math.abs(r.amount), 0));
        usedBank.add(b.id);
        found.forEach((r) => usedRec.add(r.id));
        matches.push({ type: 'one-to-many', bank: [b], records: found, score: Math.min(100, score), confidence: confidence(score), reasons, difference: diff });
        break;
      }
    }

    // ---- 3. Several payments, one invoice (instalments) ----
    for (const r of records) {
      if (usedRec.has(r.id)) continue;
      const pool = bank.filter((b) => {
        if (usedBank.has(b.id) || Math.abs(b.amount) > Math.abs(r.amount) + opt.tolerance || !dateFit(b, r, opt).ok) return false;
        const text = bankText(b);
        return numberHit(r.number, text) || partyHit(r.party, text) >= 0.5;
      });
      if (pool.length < 2) continue;
      const found = findSubset(pool.slice(0, 18), Math.abs(r.amount), opt.tolerance, 2, Math.min(opt.maxGroup, 4));
      if (!found) continue;
      const nums = found.filter((b) => numberHit(r.number, bankText(b))).length;
      const score = Math.min(100, 50 + Math.round(30 * nums / found.length) + 10);
      const diff = money(found.reduce((s, b) => s + Math.abs(b.amount), 0) - Math.abs(r.amount));
      found.forEach((b) => usedBank.add(b.id));
      usedRec.add(r.id);
      matches.push({
        type: 'many-to-one', bank: found, records: [r], score, confidence: confidence(score), difference: diff,
        reasons: [`${found.length} payments add up to the invoice`, nums ? `invoice no. in ${nums} narration(s)` : 'party named in narrations'],
      });
    }
  }

  const unmatchedBank = transactions.filter((t) => !usedBank.has(t.id));
  const unmatchedRecords = records.filter((r) => !usedRec.has(r.id));
  const sum = (xs) => money(xs.reduce((s, x) => s + Math.abs(x.amount), 0));
  const order = { high: 0, medium: 1, low: 2 };
  matches.sort((a, b) => order[a.confidence] - order[b.confidence] || a.bank[0].date - b.bank[0].date);

  return {
    matches,
    unmatchedBank,
    unmatchedRecords,
    summary: {
      bankTransactions: transactions.length,
      records: records.length,
      matches: matches.length,
      byConfidence: {
        high: matches.filter((m) => m.confidence === 'high').length,
        medium: matches.filter((m) => m.confidence === 'medium').length,
        low: matches.filter((m) => m.confidence === 'low').length,
      },
      matchedBankAmount: sum(matches.flatMap((m) => m.bank)),
      matchedRecordAmount: sum(matches.flatMap((m) => m.records)),
      unmatchedBankCount: unmatchedBank.length,
      unmatchedBankAmount: sum(unmatchedBank),
      unmatchedRecordCount: unmatchedRecords.length,
      unmatchedRecordAmount: sum(unmatchedRecords),
    },
    options: opt,
  };
}

/** Flattens a result into rows for a CSV/Excel report (first row is the header). */
export function toReportRows(result) {
  const rows = [['Status', 'Confidence', 'Score', 'Bank date', 'Bank description', 'Bank amount', 'Invoice no.', 'Invoice date', 'Party', 'Invoice amount', 'Difference', 'Reason']];
  for (const m of result.matches) {
    const n = Math.max(m.bank.length, m.records.length);
    for (let i = 0; i < n; i++) {
      const b = m.bank[i];
      const r = m.records[i];
      rows.push([
        i === 0 ? `Matched (${m.type})` : '',
        i === 0 ? m.confidence : '',
        i === 0 ? m.score : '',
        b ? formatDate(b.date) : '', b ? b.description : '', b ? b.amount : '',
        r ? r.number : '', r ? formatDate(r.date) : '', r ? r.party : '', r ? r.amount : '',
        i === 0 ? m.difference : '',
        i === 0 ? m.reasons.join('; ') : '',
      ]);
    }
  }
  for (const b of result.unmatchedBank) {
    rows.push(['Bank entry not matched', '', '', formatDate(b.date), b.description, b.amount, '', '', '', '', '', '']);
  }
  for (const r of result.unmatchedRecords) {
    rows.push(['Invoice not matched', '', '', '', '', '', r.number, formatDate(r.date), r.party, r.amount, '', '']);
  }
  return rows;
}
