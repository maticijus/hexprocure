import Link from "next/link";
import { StatusPill, TABLE_HEAD } from "@/components/ui";
import { getCurrentUser } from "@/lib/session";
import { listRfqs } from "@/lib/services/sourcing";
import { t } from "@/lib/i18n";
import { formatDateValue } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function SourcingPage() {
  await getCurrentUser();
  const rows = await listRfqs({ limit: 100, offset: 0 });
  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-xl font-bold">{t("sourcing.title")}</h1>
        <Link
          href="/sourcing/new"
          className="rounded-lg bg-[var(--brand)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--brand-dark)]"
        >
          {t("sourcing.new_rfq")}
        </Link>
      </div>
      <div className="rounded-xl bg-white shadow-sm border border-gray-100 overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className={TABLE_HEAD}>
              <th className="px-5 py-3">{t("sourcing.rfq")}</th>
              <th className="px-5 py-3">{t("sourcing.col_title")}</th>
              <th className="px-5 py-3">{t("common.status")}</th>
              <th className="px-5 py-3">{t("sourcing.col_due")}</th>
              <th className="px-5 py-3">{t("sourcing.col_suppliers")}</th>
              <th className="px-5 py-3">{t("sourcing.col_quotes")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t border-gray-50 hover:bg-gray-50/60">
                <td className="px-5 py-3 font-mono text-xs">
                  <Link href={`/sourcing/${r.id}`} className="text-[var(--brand)] hover:underline">{r.number}</Link>
                </td>
                <td className="px-5 py-3 font-medium">{r.title}</td>
                <td className="px-5 py-3"><StatusPill status={r.status} /></td>
                <td className="px-5 py-3 text-gray-500">{r.dueDate ? formatDateValue(r.dueDate) : "-"}</td>
                <td className="px-5 py-3">{r.supplierCount}</td>
                <td className="px-5 py-3">{r.quoteCount}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan={6} className="px-5 py-8 text-center text-gray-400">{t("sourcing.no_rfqs")}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
