import { getCurrentUser } from "@/lib/session";
import { formatMoney } from "@/lib/format";
import { spendByGroup, type AnalyticsGroupBy } from "@/lib/services/analytics";
import { t } from "@/lib/i18n";

export const dynamic = "force-dynamic";


export default async function AnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{ by?: string; level?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user || (user.role !== "FINANCE" && user.role !== "ADMIN")) {
    return (
      <div>
        <h1 className="text-xl font-bold mb-6">{t("analytics.analytics")}</h1>
        <p className="rounded-xl bg-white p-6 shadow-sm border border-gray-100 text-gray-500">
          {t("analytics.spend_analytics_are_available_to")}
        </p>
      </div>
    );
  }

  const { by = "supplier", level } = await searchParams;
  const validBy = ["supplier", "costCenter", "category", "month"].includes(by) ? by : "supplier";
  const validLevel = level === "leaf" ? "leaf" : "top";

  const rows = (await spendByGroup({ groupBy: validBy as AnalyticsGroupBy, level: validLevel })).sort(
    (x, y) => x.currency.localeCompare(y.currency) || y.totalMinor - x.totalMinor,
  );

  const maxByCurrency = new Map<string, number>();
  for (const r of rows) {
    maxByCurrency.set(r.currency, Math.max(maxByCurrency.get(r.currency) ?? 1, r.totalMinor));
  }
  const labels: Record<string, string> = {
    supplier: t("common.supplier"),
    costCenter: t("common.cost_center"),
    category: t("categories.by_category"),
    month: t("analytics.month"),
  };
  const label = labels[validBy];
  const rowLabel = (r: (typeof rows)[number]) => (validBy === "category" && r.categoryId === null ? t("categories.uncategorised") : r.key);
  const link = (b: string, label: string, query = "") => (
    <a
      href={`/analytics?by=${b}${query}`}
      className={`px-3 py-1.5 rounded-lg text-sm font-medium ${validBy === b ? "bg-[var(--brand)] text-white" : "bg-white border border-gray-200 text-gray-600 hover:bg-gray-50"}`}
    >
      {label}
    </a>
  );

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-xl font-bold">{t("analytics.spend_analytics")}</h1>
        <div className="flex gap-2">
          {link("supplier", t("common.supplier"))}
          {link("costCenter", t("common.cost_center"))}
          {link("category", t("categories.by_category"))}
          {link("month", t("analytics.month"))}
        </div>
      </div>

      {validBy === "category" && (
        <div className="flex gap-2 mb-4 text-sm">
          {(["top", "leaf"] as const).map((l) => (
            <a
              key={l}
              href={`/analytics?by=category&level=${l}`}
              className={`px-3 py-1 rounded-lg ${validLevel === l ? "font-semibold text-[var(--brand)]" : "text-gray-500 hover:underline"}`}
            >
              {l === "top" ? t("categories.level_top") : t("categories.level_leaf")}
            </a>
          ))}
        </div>
      )}
      <div className="rounded-xl bg-white shadow-sm border border-gray-100 p-5 space-y-3">
        {rows.map((r) => (
          <div key={`${r.key}|${r.currency}`}>
            <div className="flex justify-between text-sm mb-1">
              <span className="font-medium">{rowLabel(r)}</span>
              <span className="text-gray-500">
                {t("analytics.spend_line", { amount: formatMoney(r.totalMinor, r.currency), count: r.documentCount })}
              </span>
            </div>
            <div className="h-2.5 rounded-full bg-gray-100 overflow-hidden">
              <div
                className="h-full rounded-full bg-[var(--brand)]"
                style={{ width: `${(r.totalMinor / (maxByCurrency.get(r.currency) ?? 1)) * 100}%` }}
              />
            </div>
          </div>
        ))}
        {rows.length === 0 && (
          <p className="text-center text-gray-400 py-8">{t("analytics.no_approved_invoices_yet")}</p>
        )}
      </div>

      <table className="mt-8 w-full text-sm rounded-xl overflow-hidden shadow-sm border border-gray-100 bg-white">
        <thead>
          <tr className="text-left text-xs uppercase tracking-wide text-gray-500 bg-gray-50">
            <th className="px-5 py-3">{label}</th>
            <th className="px-5 py-3">{t("analytics.approved_spend")}</th>
            <th className="px-5 py-3">{t("common.invoices")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.key}|${r.currency}`} className="border-t border-gray-50">
              <td className="px-5 py-3 font-medium">{rowLabel(r)}</td>
              <td className="px-5 py-3">{formatMoney(r.totalMinor, r.currency)}</td>
              <td className="px-5 py-3">{r.documentCount}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
