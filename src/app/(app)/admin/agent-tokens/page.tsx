import { NoAccess, userWithRole } from "@/components/admin/AdminFrame";
import { AgentTokenForm } from "@/components/admin/AgentTokenForm";
import { Card, TABLE_HEAD } from "@/components/ui";
import { formatMoney } from "@/lib/format";
import { listApiTokens } from "@/lib/services/api-tokens";

export const dynamic = "force-dynamic";

export default async function AdminAgentTokensPage() {
  const user = await userWithRole(["ADMIN"]);
  if (!user) return <NoAccess title="Agent tokens" who="Admin users" />;
  const agents = (await listApiTokens(user.id)).filter((t) => t.kind === "agent");

  return (
    <div>
      <h1 className="text-xl font-bold mb-6">Agent tokens</h1>
      <AgentTokenForm />
      <Card title="Agent tokens">
        <table className="w-full text-sm">
          <thead>
            <tr className={TABLE_HEAD}>
              <th className="px-5 py-3">Agent</th>
              <th className="px-5 py-3">Scopes</th>
              <th className="px-5 py-3">Auto-approve</th>
              <th className="px-5 py-3">Status</th>
            </tr>
          </thead>
          <tbody>
            {agents.map((t) => (
              <tr key={t.id} className="border-t border-gray-50">
                <td className="px-5 py-3 font-medium">{t.agentLabel}</td>
                <td className="px-5 py-3 font-mono text-xs">{t.scopes.join(", ")}</td>
                <td className="px-5 py-3">
                  {t.autoApproveLimitMinor === null || t.autoApproveCurrency === null
                    ? "Off"
                    : `${formatMoney(t.autoApproveLimitMinor, t.autoApproveCurrency)} per order, ${formatMoney(t.autoApproveDailyLimitMinor ?? 0, t.autoApproveCurrency)} per day`}
                </td>
                <td className="px-5 py-3">{t.revokedAt ? "Revoked" : "Active"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
