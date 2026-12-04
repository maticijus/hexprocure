import Link from "next/link";
import { StatusPill } from "@/components/ui";
import { formatMoney } from "@/lib/format";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { monthlyBudgetOverview } from "@/lib/services/analytics";
import { getCurrentUser } from "@/lib/session";
import { QboStatusCard } from "@/components/QboStatusCard";
import { ContractsAttentionCard } from "@/components/ContractsAttentionCard";
import { t } from "@/lib/i18n";

export const dynamic = "force-dynamic";




export default async function DashboardPage() {
  const user = await getCurrentUser();
  if (!user) return null;

  const month = new Date().toISOString().slice(0, 7);
  const [counts] = (await db.execute(sql`
    SELECT
      (SELECT COUNT(*) FROM requisitions WHERE status IN ('DRAFT','SUBMITTED')) AS open_reqs,
      (SELECT COUNT(*) FROM invoices WHERE status = 'EXCEPTION') AS exception_invoices
  `).then((r) => r.rows)) as {
    open_reqs: number; exception_invoices: number;
  }[];

  const { totals: budgetRows, featured: budget } = await monthlyBudgetOverview(month);

  const recentReqs = (
    await db.execute(sql`
      SELECT r.id, r.status, r.created_at, r.currency,
             s.name AS supplier_name,
             COALESCE(SUM(rl.quantity * rl.unit_price_minor), 0) AS total_minor
      FROM requisitions r
      LEFT JOIN suppliers s ON s.id = r.supplier_id
      LEFT JOIN requisition_lines rl ON rl.requisition_id = r.id
      GROUP BY r.id, s.name
      ORDER BY r.created_at DESC
      LIMIT 6
    `)
  ).rows as {
    id: string; status: string; created_at: string; currency: string; supplier_name: string | null; total_minor: string;
  }[];

  const usage = budgetRows.find((b) => b.currency === budget?.currency);
  const usedPct =
    usage && Number(usage.budget_minor) > 0
      ? Math.min(100, Math.round((Number(usage.reserved_minor) / Number(usage.budget_minor)) * 100))
      : 0;
  const perCurrency = (pick: (b: (typeof budgetRows)[number]) => string) =>
    budgetRows.length === 0
      ? [formatMoney(0, "EUR")]
      : budgetRows.map((b) => formatMoney(Number(pick(b)), b.currency));

  const cards: { label: string; values: string[]; accent: string }[] = [
    { label: t("dashboard.open_requisitions"), values: [String(counts?.open_reqs ?? 0)], accent: "text-[var(--brand)]" },
    { label: t("dashboard.monthly_budget"), values: perCurrency((b) => b.budget_minor), accent: "" },
    { label: t("dashboard.reserved_this_month"), values: perCurrency((b) => b.reserved_minor), accent: "" },
    { label: t("dashboard.invoice_exceptions"), values: [String(counts?.exception_invoices ?? 0)], accent: "text-amber-600" },
  ];

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-xl font-bold">{t("dashboard.welcome", { name: user.name.split(" ")[0] })}</h1>
          <p className="text-sm text-gray-500">{t("dashboard.spend_overview", { month })}</p>
        </div>
        <Link
          href="/requisitions/new"
          className="rounded-lg bg-[var(--brand)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--brand-dark)]"
        >
          {t("common.new_requisition")}
        </Link>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-8">
        {cards.map((c) => (
          <div key={c.label} className="rounded-xl bg-white p-5 shadow-sm border border-gray-100">
            <div className="text-xs font-medium uppercase tracking-wide text-gray-500">{c.label}</div>
            {c.values.map((v) => (
              <div key={v} className={`mt-2 text-2xl font-bold ${c.accent}`}>{v}</div>
            ))}
          </div>
        ))}
      </div>

      {(user.role === "FINANCE" || user.role === "ADMIN") && <QboStatusCard isAdmin={user.role === "ADMIN"} />}

      <ContractsAttentionCard />

      {budget && (
        <div className="rounded-xl bg-white p-5 shadow-sm border border-gray-100 mb-8">
          <div className="flex justify-between text-sm mb-2">
            <span className="font-medium">{t("dashboard.budget_utilization", { cc: budget.cc, currency: budget.currency })}</span>
            <span className="text-gray-500">{usedPct}%</span>
          </div>
          <div className="h-3 rounded-full bg-gray-100 overflow-hidden">
            <div
              className="h-full rounded-full bg-[var(--brand)] transition-all"
              style={{ width: `${usedPct}%` }}
            />
          </div>
        </div>
      )}

      <div className="rounded-xl bg-white shadow-sm border border-gray-100 overflow-hidden">
        <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
          <h2 className="font-semibold">{t("dashboard.recent_requisitions")}</h2>
          <Link href="/requisitions" className="text-sm text-[var(--brand)] hover:underline">
            {t("dashboard.view_all")}
          </Link>
        </div>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wide text-gray-500 bg-gray-50">
              <th className="px-5 py-3">{t("common.supplier")}</th>
              <th className="px-5 py-3">{t("common.total")}</th>
              <th className="px-5 py-3">{t("common.status")}</th>
              <th className="px-5 py-3">{t("common.created")}</th>
            </tr>
          </thead>
          <tbody>
            {recentReqs.map((r) => (
              <tr key={r.id} className="border-t border-gray-50 hover:bg-gray-50/60">
                <td className="px-5 py-3 font-medium">
                  <Link href={`/requisitions/${r.id}`} className="text-[var(--brand)] hover:underline">{r.supplier_name ?? "-"}</Link>
                </td>
                <td className="px-5 py-3">{formatMoney(Number(r.total_minor), r.currency)}</td>
                <td className="px-5 py-3"><StatusPill status={r.status} /></td>
                <td className="px-5 py-3 text-gray-500">
                  {new Date(r.created_at).toLocaleDateString("en-GB")}
                </td>
              </tr>
            ))}
            {recentReqs.length === 0 && (
              <tr><td colSpan={4} className="px-5 py-8 text-center text-gray-400">{t("common.no_requisitions_yet")}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
