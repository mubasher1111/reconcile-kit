// Type definitions for reconcile-kit

export interface BankTransaction {
  id: string;
  /** 1-based row number in the source file */
  row: number;
  /** UTC midnight */
  date: Date;
  description: string;
  reference: string;
  /** Positive = money in (credit), negative = money out (debit) */
  amount: number;
}

export interface InvoiceRecord {
  id: string;
  row: number;
  number: string;
  date: Date | null;
  party: string;
  description: string;
  amount: number;
}

export type ColumnMap = Partial<Record<string, number>>;
export type TableInput = string | Array<Array<string | number | Date | null>> | Array<Record<string, unknown>>;

export interface ReconcileOptions {
  /** Allowed amount difference, e.g. 1 for rounding. Default 0 */
  tolerance?: number;
  /** Payment may be this many days before the invoice date. Default 7 */
  daysBefore?: number;
  /** Payment may be this many days after the invoice date. Default 60 */
  daysAfter?: number;
  /** 'in' = credits only, 'out' = debits only. Default 'both' */
  direction?: 'both' | 'in' | 'out';
  /** Max invoices per payment (or payments per invoice). Default 4 */
  maxGroup?: number;
  /** Look for one-to-many and many-to-one matches. Default true */
  groups?: boolean;
}

export interface Match {
  type: 'one-to-one' | 'one-to-many' | 'many-to-one';
  bank: BankTransaction[];
  records: InvoiceRecord[];
  /** 0-100 */
  score: number;
  confidence: 'high' | 'medium' | 'low';
  reasons: string[];
  /** Bank total minus invoice total (absolute amounts) */
  difference: number;
}

export interface ReconcileResult {
  matches: Match[];
  unmatchedBank: BankTransaction[];
  unmatchedRecords: InvoiceRecord[];
  summary: {
    bankTransactions: number;
    records: number;
    matches: number;
    byConfidence: { high: number; medium: number; low: number };
    matchedBankAmount: number;
    matchedRecordAmount: number;
    unmatchedBankCount: number;
    unmatchedBankAmount: number;
    unmatchedRecordCount: number;
    unmatchedRecordAmount: number;
  };
  options: Required<ReconcileOptions>;
  read?: { bankColumns: ColumnMap; bankSkipped: number; invoiceColumns: ColumnMap; invoiceSkipped: number };
}

export function parseCSV(text: string, options?: { delimiter?: string }): string[][];
export function toCSV(rows: unknown[][]): string;
export function parseAmount(input: string | number | null | undefined): number;
export function parseDate(input: string | number | Date | null | undefined, options?: { dayFirst?: boolean }): Date | null;
export function formatDate(date: Date | null): string;

export function readStatement(input: TableInput, options?: { dayFirst?: boolean; columns?: ColumnMap }): {
  transactions: BankTransaction[]; columns: ColumnMap; skipped: number;
};
export function readRecords(input: TableInput, options?: { dayFirst?: boolean; columns?: ColumnMap }): {
  records: InvoiceRecord[]; columns: ColumnMap; skipped: number;
};
export function reconcile(transactions: BankTransaction[], records: InvoiceRecord[], options?: ReconcileOptions): ReconcileResult;
export function reconcileFiles(
  statement: TableInput,
  invoices: TableInput,
  options?: ReconcileOptions & { dayFirst?: boolean; bankColumns?: ColumnMap; invoiceColumns?: ColumnMap },
): ReconcileResult;
export function toReportRows(result: ReconcileResult): Array<Array<string | number>>;
export function toReportCSV(result: ReconcileResult): string;
