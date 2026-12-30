/**
 * Pure TypeScript Loan Rules, Paise-Exact Calculations, and IST Calendar Helpers.
 * Parity-aligned with web `src/lib/weeklyLoan.ts`, `dailyLoan.ts`,
 * `applicationLoanOptions.ts`, `loanApplicationEditing.ts`, and `formatters.ts`.
 */

export const WEEKLY_LOAN_TYPE = "weekly";
export const DAILY_LOAN_TYPE = "daily";
export const STANDARD_LOAN_TYPE = "standard";
export const INTEREST_ONLY_LOAN_TYPE = "interest_only";

export const DEFAULT_WEEKLY_WEEKS = 30;
export const DEFAULT_WEEKLY_MONTHLY_RATE = 5;
export const DEFAULT_WEEKLY_FEE = 3;
export const MAX_WEEKS = 360;

export const DEFAULT_DAILY_TENURE_DAYS = 120;
export const DEFAULT_DAILY_FLAT_RATE = 20;
export const MAX_DAILY_DAYS = 730;

export const MONTHLY_TERM_OPTIONS = [12, 18, 24, 30, 36, 48, 60, 84] as const;

export const LOAN_PURPOSES = [
  "Debt Consolidation",
  "Home Improvement",
  "Business Expansion",
  "Medical Expenses",
  "Education",
  "Major Purchase",
  "Personal Expenses",
  "Other",
] as const;

export type LoanTypeKey = "standard" | "interest_only" | "weekly" | "daily";

export interface LoanOption {
  value: string;
  active: boolean;
  rates: { rate: number; active: boolean }[];
}

export interface LoanChoice {
  loan_type: string;
  interest_rate: string;
}

export const loanLabels: Record<LoanTypeKey, string> = {
  standard: "Standard (Principal + Interest)",
  interest_only: "Interest Only",
  weekly: "Weekly Loan",
  daily: "Daily Loan (Daily EMI)",
};

export const isScheduledLoan = (type?: string | null) =>
  type === DAILY_LOAN_TYPE || type === WEEKLY_LOAN_TYPE;

export const validWeeks = (weeks: number) =>
  Number.isInteger(weeks) && weeks >= 1 && weeks <= MAX_WEEKS;

export const validDailyDays = (days: number) =>
  Number.isInteger(days) && days >= 1 && days <= MAX_DAILY_DAYS;

export const twoDecimals = (value: number) =>
  Number.isFinite(value) && Math.round(value * 100) / 100 === value;

export const validWeeklyFee = (rate: number) =>
  twoDecimals(rate) && rate >= 0 && rate < 100;

export const validMonthlyRate = (rate: number) =>
  twoDecimals(rate) && rate >= 0 && rate <= 100;

export function rateLabel(kind: string): string {
  if (kind === WEEKLY_LOAN_TYPE) return "Monthly flat interest (%)";
  if (kind === DAILY_LOAN_TYPE) return "Flat interest for full tenure (%)";
  return "Annual interest (%)";
}

export function activeOptions(rows: LoanOption[]): LoanOption[] {
  return rows
    .filter((t) => t.active && Object.prototype.hasOwnProperty.call(loanLabels, t.value))
    .map((t) => ({ ...t, rates: (t.rates ?? []).filter((r) => r.active) }));
}

export function selectType(options: LoanOption[], kind: string): LoanChoice {
  const item = options.find((t) => t.value === kind);
  return {
    loan_type: item?.value ?? "",
    interest_rate: item?.rates.length === 1 ? String(item.rates[0]?.rate) : "",
  };
}

export function initialChoice(options: LoanOption[], preferred: string): LoanChoice {
  const first =
    options.find((t) => t.value === preferred && t.rates.length > 0) ??
    options.find((t) => t.rates.length > 0) ??
    options[0];
  return selectType(options, first?.value ?? "");
}

export function availableChoice(options: LoanOption[], choice: LoanChoice) {
  const type = options.find((t) => t.active && t.value === choice.loan_type);
  const rates = type?.rates.filter((r) => r.active) ?? [];
  const valid = rates.some((r) => String(r.rate) === choice.interest_rate);
  return { type, rates, valid };
}

export function validRateInput(text: string, type: string): boolean {
  const rate = Number(text);
  return (
    /^\d+(\.\d{1,2})?$/.test(text) &&
    Number.isSafeInteger(Math.round(rate * 100)) &&
    Math.round(rate * 100) / 100 === rate &&
    (type !== WEEKLY_LOAN_TYPE || rate <= 100)
  );
}

export function getApplicationTermMonths(
  loanType: string,
  termMonths: number,
  tenureDays: number,
  tenureWeeks?: number
): number {
  if (loanType === WEEKLY_LOAN_TYPE) {
    if (!tenureWeeks || !validWeeks(tenureWeeks)) {
      throw new Error("Invalid weekly tenure");
    }
    return Math.max(12, Math.ceil((tenureWeeks * 7) / 30));
  }
  if (loanType === DAILY_LOAN_TYPE) {
    return Math.max(12, Math.ceil(tenureDays / 30));
  }
  return termMonths;
}

// =====================================================================
// Weekly Loan (Exact Paise Arithmetic matching approve_weekly_loan RPC)
// =====================================================================

export interface WeeklyTerms {
  principal: number;
  weeks: number;
  monthlyRate: number;
  feeRate: number;
  interest: number;
  fee: number;
  net: number;
  total: number;
  emi: number;
  finalEmi: number;
}

export function weeklyError(amount: number, weeks: number, rate: number): string {
  if (!twoDecimals(amount) || amount < 1000 || amount > 500000) {
    return "Enter ₹1,000 to ₹5,00,000 with at most two decimal places.";
  }
  if (!validWeeks(weeks)) {
    return `Enter a whole number of weeks from 1 to ${MAX_WEEKS}.`;
  }
  if (!validMonthlyRate(rate)) {
    return "Enter a monthly rate from 0% to 100% with at most two decimal places.";
  }
  return "";
}

export function weeklyTerms(
  principal: number,
  weeks: number,
  monthlyRate: number,
  feeRate: number
): WeeklyTerms | null {
  if (weeklyError(principal, weeks, monthlyRate) || !validWeeklyFee(feeRate)) return null;
  const paise = Math.round(principal * 100);
  const interest = Math.round((paise * Math.round(monthlyRate * 100) * weeks * 7) / 300000);
  const fee = Math.round((paise * Math.round(feeRate * 100)) / 10000);
  const total = paise + interest;
  const emi = Math.round(total / weeks);
  return {
    principal,
    weeks,
    monthlyRate,
    feeRate,
    interest: interest / 100,
    fee: fee / 100,
    net: (paise - fee) / 100,
    total: total / 100,
    emi: emi / 100,
    finalEmi: (total - emi * (weeks - 1)) / 100,
  };
}

export function weeklyDueDate(startDateIso: string, installmentNo: number): string {
  const date = new Date(`${startDateIso.slice(0, 10)}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 7 * installmentNo);
  return date.toISOString().slice(0, 10);
}

// =====================================================================
// Daily Loan (Flat tenure interest + processing_fee_percent)
// =====================================================================

export interface DailyTerms {
  principal: number;
  flatRate: number;
  tenureDays: number;
  feeRate: number;
  fee: number;
  net: number;
  interest: number;
  totalRepayable: number;
  dailyEmi: number;
  finalEmi: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function calculateDailyTerms(
  principal: number,
  flatRate: number,
  tenureDays: number,
  feeRate: number
): DailyTerms | null {
  if (!twoDecimals(principal) || principal < 1000 || principal > 500000) return null;
  if (!twoDecimals(flatRate) || flatRate < 0) return null;
  if (!validDailyDays(tenureDays)) return null;
  if (!twoDecimals(feeRate) || feeRate < 0 || feeRate >= 100) return null;

  const totalRepayable = round2(principal * (1 + flatRate / 100));
  const dailyEmi = round2(totalRepayable / tenureDays);
  const fee = round2(principal * (feeRate / 100));
  const totalPaise = Math.round(totalRepayable * 100);
  const emiPaise = Math.round(dailyEmi * 100);
  const finalEmi = (totalPaise - emiPaise * (tenureDays - 1)) / 100;

  return {
    principal,
    flatRate,
    tenureDays,
    feeRate,
    fee,
    net: round2(principal - fee),
    interest: round2(totalRepayable - principal),
    totalRepayable,
    dailyEmi,
    finalEmi: round2(finalEmi),
  };
}

// =====================================================================
// Standard & Interest-Only Loan Quotes (Annual Interest)
// =====================================================================

export interface StandardQuote {
  principal: number;
  annualRate: number;
  termMonths: number;
  feeRate: number;
  fee: number;
  net: number;
  monthlyEmi: number;
  estimatedTotalInterest: number;
  estimatedTotalRepayable: number;
}

export function calculateStandardTerms(
  principal: number,
  annualRate: number,
  termMonths: number,
  feeRate: number
): StandardQuote | null {
  if (!twoDecimals(principal) || principal < 1000 || principal > 500000) return null;
  if (!twoDecimals(annualRate) || annualRate < 0) return null;
  if (!Number.isInteger(termMonths) || termMonths < 1 || termMonths > 84) return null;
  if (!twoDecimals(feeRate) || feeRate < 0 || feeRate >= 100) return null;

  const fee = round2(principal * (feeRate / 100));
  const monthlyRate = annualRate / 100 / 12;
  const rawEmi =
    monthlyRate === 0
      ? principal / termMonths
      : (principal * monthlyRate * Math.pow(1 + monthlyRate, termMonths)) /
        (Math.pow(1 + monthlyRate, termMonths) - 1);

  const monthlyEmi = round2(rawEmi);
  const estimatedTotalRepayable = round2(rawEmi * termMonths);
  const estimatedTotalInterest = round2(Math.max(0, estimatedTotalRepayable - principal));

  return {
    principal,
    annualRate,
    termMonths,
    feeRate,
    fee,
    net: round2(principal - fee),
    monthlyEmi,
    estimatedTotalInterest,
    estimatedTotalRepayable,
  };
}

export interface InterestOnlyQuote {
  principal: number;
  annualRate: number;
  termMonths: number;
  feeRate: number;
  fee: number;
  net: number;
  monthlyInterestDue: number;
  principalDueAtMaturity: number;
}

export function calculateInterestOnlyTerms(
  principal: number,
  annualRate: number,
  termMonths: number,
  feeRate: number
): InterestOnlyQuote | null {
  if (!twoDecimals(principal) || principal < 1000 || principal > 500000) return null;
  if (!twoDecimals(annualRate) || annualRate < 0) return null;
  if (!Number.isInteger(termMonths) || termMonths < 1 || termMonths > 84) return null;
  if (!twoDecimals(feeRate) || feeRate < 0 || feeRate >= 100) return null;

  const fee = round2(principal * (feeRate / 100));
  const monthlyInterestDue = round2((principal * annualRate) / 1200);

  return {
    principal,
    annualRate,
    termMonths,
    feeRate,
    fee,
    net: round2(principal - fee),
    monthlyInterestDue,
    principalDueAtMaturity: principal,
  };
}

// =====================================================================
// Unified Quote Builder for Preview & Terms Acceptance
// =====================================================================

export interface LoanCostQuote {
  loanType: LoanTypeKey;
  principal: number;
  interestRate: number;
  interestBasisLabel: string;
  durationLabel: string;
  repaymentFrequency: "weekly" | "daily" | "monthly";
  processingFeePercent: number;
  processingFeeAmount: number;
  netProceeds: number;
  regularInstalment: number;
  finalInstalment: number | null;
  totalInterest: number | null;
  totalPayable: number | null;
  isEstimate: boolean;
  estimatedFirstDueDate: string | null;
  estimatedLastDueDate: string | null;
}

export function buildLoanQuote(params: {
  loanType: LoanTypeKey;
  principal: number;
  interestRate: number;
  feePercent: number;
  tenureWeeks?: number;
  tenureDays?: number;
  termMonths?: number;
  sampleDisbursementDate?: string | null;
}): LoanCostQuote | null {
  const { loanType, principal, interestRate, feePercent } = params;

  if (loanType === WEEKLY_LOAN_TYPE) {
    const weeks = params.tenureWeeks ?? DEFAULT_WEEKLY_WEEKS;
    const t = weeklyTerms(principal, weeks, interestRate, feePercent);
    if (!t) return null;
    const start = params.sampleDisbursementDate ?? null;
    return {
      loanType,
      principal: t.principal,
      interestRate: t.monthlyRate,
      interestBasisLabel: "Monthly flat interest (30-day month)",
      durationLabel: `${t.weeks} weeks (${t.weeks * 7} days)`,
      repaymentFrequency: "weekly",
      processingFeePercent: t.feeRate,
      processingFeeAmount: t.fee,
      netProceeds: t.net,
      regularInstalment: t.emi,
      finalInstalment: t.finalEmi !== t.emi ? t.finalEmi : null,
      totalInterest: t.interest,
      totalPayable: t.total,
      isEstimate: true,
      estimatedFirstDueDate: start ? weeklyDueDate(start, 1) : null,
      estimatedLastDueDate: start ? weeklyDueDate(start, t.weeks) : null,
    };
  }

  if (loanType === DAILY_LOAN_TYPE) {
    const days = params.tenureDays ?? DEFAULT_DAILY_TENURE_DAYS;
    const t = calculateDailyTerms(principal, interestRate, days, feePercent);
    if (!t) return null;
    return {
      loanType,
      principal: t.principal,
      interestRate: t.flatRate,
      interestBasisLabel: "Flat interest for full tenure",
      durationLabel: `${t.tenureDays} days`,
      repaymentFrequency: "daily",
      processingFeePercent: t.feeRate,
      processingFeeAmount: t.fee,
      netProceeds: t.net,
      regularInstalment: t.dailyEmi,
      finalInstalment: t.finalEmi !== t.dailyEmi ? t.finalEmi : null,
      totalInterest: t.interest,
      totalPayable: t.totalRepayable,
      isEstimate: true,
      estimatedFirstDueDate: null,
      estimatedLastDueDate: null,
    };
  }

  if (loanType === STANDARD_LOAN_TYPE) {
    const months = params.termMonths ?? 36;
    const t = calculateStandardTerms(principal, interestRate, months, feePercent);
    if (!t) return null;
    return {
      loanType,
      principal: t.principal,
      interestRate: t.annualRate,
      interestBasisLabel: "Annual reducing interest",
      durationLabel: `${t.termMonths} months`,
      repaymentFrequency: "monthly",
      processingFeePercent: t.feeRate,
      processingFeeAmount: t.fee,
      netProceeds: t.net,
      regularInstalment: t.monthlyEmi,
      finalInstalment: null,
      totalInterest: t.estimatedTotalInterest,
      totalPayable: t.estimatedTotalRepayable,
      isEstimate: true,
      estimatedFirstDueDate: null,
      estimatedLastDueDate: null,
    };
  }

  const months = params.termMonths ?? 12;
  const t = calculateInterestOnlyTerms(principal, interestRate, months, feePercent);
  if (!t) return null;
  return {
    loanType: INTEREST_ONLY_LOAN_TYPE,
    principal: t.principal,
    interestRate: t.annualRate,
    interestBasisLabel: "Annual rate (monthly interest; principal repaid separately)",
    durationLabel: `${t.termMonths} months`,
    repaymentFrequency: "monthly",
    processingFeePercent: t.feeRate,
    processingFeeAmount: t.fee,
    netProceeds: t.net,
    regularInstalment: t.monthlyInterestDue,
    finalInstalment: null,
    totalInterest: null,
    totalPayable: null,
    isEstimate: true,
    estimatedFirstDueDate: null,
    estimatedLastDueDate: null,
  };
}

// =====================================================================
// Indian Currency & IST Date Formatting
// =====================================================================

export function formatINR(value: number | null | undefined): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return "₹0";
  const rounded = Math.round(num * 100) / 100;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: Number.isInteger(rounded) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(rounded);
}

/**
 * Returns today's calendar date (YYYY-MM-DD) in Asia/Kolkata (IST).
 */
export function todayISTDate(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const y = parts.find((p) => p.type === "year")?.value ?? "1970";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}

/**
 * Formats a plain SQL DATE (YYYY-MM-DD) without timezone day-shift.
 */
export function formatSqlDate(dateStr?: string | null): string {
  if (!dateStr) return "—";
  const dateOnly = dateStr.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateOnly)) {
    const [y, m, d] = dateOnly.split("-").map(Number);
    const utc = new Date(Date.UTC(y!, m! - 1, d!));
    return utc.toLocaleDateString("en-IN", {
      timeZone: "UTC",
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  }
  return formatTimestampIST(dateStr);
}

export function formatTimestampIST(ts?: string | null): string {
  if (!ts) return "—";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

// =====================================================================
// Schedule Status & Non-Scheduled Loan Outstanding Calculation
// =====================================================================

export type EmiFilter = "all" | "upcoming" | "due" | "overdue" | "paid";

export interface ScheduleRowInput {
  id: string;
  installment_no: number;
  due_date: string;
  amount: number;
  paid_amount: number;
  paid_date?: string | null;
  payment_id?: string | null;
  status: string;
}

export function deriveEmiStatus(
  row: ScheduleRowInput,
  todayIst: string = todayISTDate()
): "paid" | "overdue" | "due" | "upcoming" | "partial" {
  const paid = Math.round(Number(row.paid_amount || 0) * 100);
  const amount = Math.round(Number(row.amount || 0) * 100);
  if (row.status === "paid" || (amount > 0 && paid >= amount)) return "paid";
  const dueDate = row.due_date.slice(0, 10);
  if (dueDate < todayIst) return "overdue";
  if (dueDate === todayIst) return "due";
  if (paid > 0) return "partial";
  return "upcoming";
}

export function computeRowOutstanding(row: ScheduleRowInput): number {
  if (row.status === "paid") return 0;
  const diffPaise = Math.max(
    0,
    Math.round(Number(row.amount || 0) * 100) - Math.round(Number(row.paid_amount || 0) * 100)
  );
  return diffPaise / 100;
}

export function computeNonScheduledOutstanding(params: {
  status: string;
  remainingBalance: number;
  interestRate: number;
  startDate: string;
  settledInterestCyclesCount: number;
  today?: Date;
}): number {
  if (params.status === "paid_off") return 0;
  const currentPrincipal = Math.max(0, Number(params.remainingBalance || 0));
  const loanDate = new Date(params.startDate);
  if (Number.isNaN(loanDate.getTime())) return round2(currentPrincipal);

  const today = params.today ?? new Date();
  let completedCycles =
    (today.getFullYear() - loanDate.getFullYear()) * 12 +
    (today.getMonth() - loanDate.getMonth());
  if (today.getDate() < loanDate.getDate()) completedCycles -= 1;
  completedCycles = Math.max(0, completedCycles);

  const chargeableCycles = completedCycles + 1;
  const monthlyRate = Number(params.interestRate || 0) / 100 / 12;
  const unpaidCycles = Math.max(0, chargeableCycles - params.settledInterestCyclesCount);
  const accruedInterest = currentPrincipal * monthlyRate * unpaidCycles;
  return Math.max(0, round2(currentPrincipal + accruedInterest));
}
