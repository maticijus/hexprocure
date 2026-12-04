export const CONTRACT_TYPES = ["MSA", "SUPPLY", "SERVICE", "LICENCE", "LEASE", "NDA", "OTHER"] as const;
export type ContractType = (typeof CONTRACT_TYPES)[number];

export const STORED_STATUSES = ["DRAFT", "ACTIVE", "TERMINATED"] as const;
export type StoredStatus = (typeof STORED_STATUSES)[number];
export type EffectiveStatus = StoredStatus | "EXPIRING" | "EXPIRED";

export const DEFAULT_ALERT_DAYS = 60;

/** Dates are calendar dates as YYYY-MM-DD strings; "today" is always passed in. */
export interface ContractTerms {
  status: StoredStatus;
  startDate: string;
  endDate: string | null;
  noticePeriodDays: number | null;
  autoRenew: boolean;
  renewalTermMonths: number | null;
}

export interface ContractTimeline {
  effectiveStatus: EffectiveStatus;
  /** End of the running term; rolls forward for auto-renewing contracts. */
  currentEnd: string | null;
  noticeDeadline: string | null;
  /** End date the contract gets if it renews at currentEnd; null unless auto-renewing. */
  nextRenewalEnd: string | null;
  daysToDeadline: number | null;
  daysToEnd: number | null;
}

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

const toUtc = (iso: string) => {
  const [, y, m, d] = ISO.exec(iso)!;
  return Date.UTC(Number(y), Number(m) - 1, Number(d));
};
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function isValidIsoDate(value: string): boolean {
  return ISO.test(value) && fromUtc(toUtc(value)) === value;
}

export function addDaysIso(iso: string, days: number): string {
  return fromUtc(toUtc(iso) + days * DAY_MS);
}

/** Clamps to the last day of a shorter month: 2026-01-31 + 1 month = 2026-02-28. */
export function addMonthsIso(iso: string, months: number): string {
  const [, y, m, d] = ISO.exec(iso)!;
  const total = Number(y) * 12 + (Number(m) - 1) + months;
  const year = Math.floor(total / 12);
  const month = total % 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return fromUtc(Date.UTC(year, month, Math.min(Number(d), lastDay)));
}

export function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((toUtc(toIso) - toUtc(fromIso)) / DAY_MS);
}

/** Rolls from the stored end date, never from a clamped one, so month-end days do not drift. */
function runningTermEnd(terms: ContractTerms, today: string): string | null {
  const { endDate, autoRenew, renewalTermMonths } = terms;
  if (!endDate || !autoRenew || !renewalTermMonths || endDate >= today) return endDate;
  let k = Math.max(0, Math.floor(((daysBetween(endDate, today) - 1) / 31) / renewalTermMonths));
  while (addMonthsIso(endDate, k * renewalTermMonths) < today) k += 1;
  return addMonthsIso(endDate, k * renewalTermMonths);
}

function nextRenewal(terms: ContractTerms, currentEnd: string | null): string | null {
  if (!terms.autoRenew || !terms.endDate || !currentEnd || !terms.renewalTermMonths) return null;
  const k = Math.round(monthsBetween(terms.endDate, currentEnd) / terms.renewalTermMonths);
  return addMonthsIso(terms.endDate, (k + 1) * terms.renewalTermMonths);
}

function monthsBetween(fromIso: string, toIso: string): number {
  const [fy, fm] = fromIso.split("-").map(Number);
  const [ty, tm] = toIso.split("-").map(Number);
  return (ty - fy) * 12 + (tm - fm);
}

function effectiveStatus(
  terms: ContractTerms,
  today: string,
  alertDays: number,
  currentEnd: string | null,
  deadline: string | null,
): EffectiveStatus {
  if (terms.status !== "ACTIVE" || !currentEnd || !deadline) return terms.status;
  if (today > currentEnd) return "EXPIRED";
  return today >= addDaysIso(deadline, -alertDays) ? "EXPIRING" : "ACTIVE";
}

export function analyzeContract(terms: ContractTerms, today: string, alertDays = DEFAULT_ALERT_DAYS): ContractTimeline {
  const currentEnd = runningTermEnd(terms, today);
  const noticeDeadline = currentEnd ? addDaysIso(currentEnd, -(terms.noticePeriodDays ?? 0)) : null;
  return {
    effectiveStatus: effectiveStatus(terms, today, alertDays, currentEnd, noticeDeadline),
    currentEnd,
    noticeDeadline,
    nextRenewalEnd: nextRenewal(terms, currentEnd),
    daysToDeadline: noticeDeadline ? daysBetween(today, noticeDeadline) : null,
    daysToEnd: currentEnd ? daysBetween(today, currentEnd) : null,
  };
}

/** Running contracts whose deadline is at most `days` away, including ones already past their notice deadline. */
export function isInAttentionWindow(timeline: ContractTimeline, today: string, days: number): boolean {
  const { effectiveStatus: status, noticeDeadline } = timeline;
  if ((status !== "ACTIVE" && status !== "EXPIRING") || !noticeDeadline) return false;
  return noticeDeadline <= addDaysIso(today, days);
}

export function allowedTransitions(status: StoredStatus): StoredStatus[] {
  if (status === "DRAFT") return ["ACTIVE"];
  if (status === "ACTIVE") return ["TERMINATED"];
  return [];
}

export function canDelete(status: StoredStatus): boolean {
  return status === "DRAFT";
}

export function validateTerms(terms: Omit<ContractTerms, "status">): string[] {
  const errors: string[] = [];
  if (terms.endDate && terms.endDate < terms.startDate) errors.push("endDate must not be before startDate");
  if (terms.autoRenew) {
    if (!terms.renewalTermMonths || terms.renewalTermMonths < 1) {
      errors.push("renewalTermMonths is required when autoRenew is true");
    }
    if (!terms.endDate) errors.push("endDate is required when autoRenew is true");
  } else if (terms.renewalTermMonths !== null) {
    errors.push("renewalTermMonths only applies when autoRenew is true");
  }
  return errors;
}
