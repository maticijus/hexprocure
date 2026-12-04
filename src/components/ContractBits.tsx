import Link from "next/link";
import type { ContractTimeline } from "@/domain/contracts";
import { formatDate } from "@/lib/format";
import { enumLabel, t } from "@/lib/i18n";

const STYLES: Record<string, string> = {
  DRAFT: "bg-gray-100 text-gray-700",
  ACTIVE: "bg-green-50 text-green-700",
  EXPIRING: "bg-amber-100 text-amber-800 ring-1 ring-amber-400",
  EXPIRED: "bg-red-50 text-red-700 ring-1 ring-red-300",
  TERMINATED: "bg-gray-100 text-gray-500",
};

/** The label carries the meaning; colour and the ring only reinforce it. */
export function ContractStatusPill({ status }: { status: string }) {
  return (
    <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${STYLES[status] ?? "bg-gray-100"}`}>
      {enumLabel("contractStatus", status)}
    </span>
  );
}

export function daysText(days: number): string {
  if (days === 0) return t("contracts.due_today");
  return days > 0 ? t("contracts.days_left", { days }) : t("contracts.days_past", { days: -days });
}

export function NoticeBy({ timeline }: { timeline: Pick<ContractTimeline, "noticeDeadline" | "daysToDeadline"> }) {
  if (!timeline.noticeDeadline || timeline.daysToDeadline === null) return <span className="text-gray-400">-</span>;
  return (
    <div>
      <div className="whitespace-nowrap">{formatDate(timeline.noticeDeadline)}</div>
      <div className="text-xs text-gray-500">{daysText(timeline.daysToDeadline)}</div>
    </div>
  );
}

export function ContractLink({ id, children }: { id: string; children: React.ReactNode }) {
  return <Link href={`/contracts/${id}`} className="text-[var(--brand)] hover:underline">{children}</Link>;
}
