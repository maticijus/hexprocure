"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { INPUT } from "@/components/RequisitionLineFields";
import { ErrorNote } from "@/components/ui";
import { postJson } from "@/lib/client-api";
import { SUPPORTED_CURRENCIES, toMinorUnits } from "@/lib/format";
import { SCOPES } from "@/domain/scopes";

const TEXT = {
  title: "Create an agent token",
  name: "Token name",
  label: "Agent name shown in the audit trail",
  scopes: "Scopes (the agent can never do more than its owner's role allows)",
  limits: "Auto-approve limits (leave blank so every order goes through normal approval)",
  perOrder: "Per order",
  perDay: "Per 24 hours, all orders together",
  currency: "Currency",
  submit: "Create token",
  shownOnce: "Copy this token now. It is shown once.",
};

export function AgentTokenForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [agentLabel, setAgentLabel] = useState("");
  const [scopes, setScopes] = useState<string[]>([]);
  const [perOrder, setPerOrder] = useState("");
  const [perDay, setPerDay] = useState("");
  const [currency, setCurrency] = useState("EUR");
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const withLimits = perOrder.trim() !== "" || perDay.trim() !== "";
    const result = await postJson<{ plaintext: string }>("/api/v1/auth/tokens", {
      name,
      kind: "agent",
      agentLabel,
      scopes,
      autoApprove: withLimits
        ? { limitMinor: toMinorUnits(Number(perOrder), currency), dailyLimitMinor: toMinorUnits(Number(perDay), currency), currency }
        : undefined,
    });
    if (!result.ok) return setError(result.message);
    setCreated(result.body.plaintext);
    router.refresh();
  }

  const toggle = (s: string) => setScopes((cur) => (cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]));

  return (
    <form onSubmit={submit} className="space-y-4 rounded-xl bg-white p-6 shadow-sm border border-gray-100 mb-6">
      <h2 className="text-sm font-semibold">{TEXT.title}</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-sm font-medium text-gray-700">
          {TEXT.name}
          <input required value={name} onChange={(e) => setName(e.target.value)} className={INPUT} />
        </label>
        <label className="block text-sm font-medium text-gray-700">
          {TEXT.label}
          <input required value={agentLabel} onChange={(e) => setAgentLabel(e.target.value)} className={INPUT} />
        </label>
      </div>
      <fieldset>
        <legend className="text-sm font-medium text-gray-700">{TEXT.scopes}</legend>
        <div className="mt-2 grid gap-1 sm:grid-cols-2">
          {SCOPES.map((s) => (
            <label key={s} className="text-sm font-mono">
              <input type="checkbox" checked={scopes.includes(s)} onChange={() => toggle(s)} /> {s}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="text-sm font-medium text-gray-700">{TEXT.limits}</legend>
        <div className="mt-2 grid gap-4 sm:grid-cols-3">
          <label className="block text-sm">
            {TEXT.perOrder}
            <input type="number" min="0" step="0.01" value={perOrder} onChange={(e) => setPerOrder(e.target.value)} className={INPUT} />
          </label>
          <label className="block text-sm">
            {TEXT.perDay}
            <input type="number" min="0" step="0.01" value={perDay} onChange={(e) => setPerDay(e.target.value)} className={INPUT} />
          </label>
          <label className="block text-sm">
            {TEXT.currency}
            <select value={currency} onChange={(e) => setCurrency(e.target.value)} className={INPUT}>
              {SUPPORTED_CURRENCIES.map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
        </div>
      </fieldset>
      <ErrorNote message={error} />
      {created && (
        <p className="rounded-lg bg-green-50 text-green-800 text-sm px-3 py-2 break-all">
          {TEXT.shownOnce} <code>{created}</code>
        </p>
      )}
      <button type="submit" className="rounded-lg bg-[var(--brand)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--brand-dark)]">
        {TEXT.submit}
      </button>
    </form>
  );
}
