import Link from "next/link";
import { ContractLink, ContractStatusPill, NoticeBy } from "@/components/ContractBits";
import { Card } from "@/components/ui";
import { contractView } from "@/domain/contracts";
import { getCurrentUser } from "@/lib/session";
import { contractAlertDays, expiringContracts } from "@/lib/services/contracts";
import { t } from "@/lib/i18n";

const MAX_ROWS = 5;

export async function ContractsAttentionCard() {
  const user = await getCurrentUser();
  const found = await expiringContracts(contractAlertDays(), undefined, { limit: MAX_ROWS });
  const rows = user ? found.map((c) => contractView(user, c)) : [];
  return (
    <Card title={t("contracts.attention_title")}>
      <ul className="divide-y divide-gray-50 text-sm" data-testid="contracts-attention">
        {rows.map((c) => (
          <li key={c.id} className="flex items-center justify-between gap-4 px-5 py-3">
            <div>
              <ContractLink id={c.id}>{c.number}</ContractLink>
              <span className="ml-2 font-medium">{c.title}</span>
              <div className="text-xs text-gray-500">{c.supplierName}</div>
            </div>
            <div className="flex items-center gap-4">
              <NoticeBy timeline={c} />
              <ContractStatusPill status={c.effectiveStatus} />
            </div>
          </li>
        ))}
        {rows.length === 0 && <li className="px-5 py-6 text-center text-gray-400">{t("contracts.attention_empty")}</li>}
      </ul>
      <div className="border-t border-gray-100 px-5 py-3 text-sm">
        <Link href="/contracts" className="text-[var(--brand)] hover:underline">{t("dashboard.view_all")}</Link>
      </div>
    </Card>
  );
}
