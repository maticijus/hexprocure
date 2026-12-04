import { CONTRACT_TYPES, type ContractType } from "@/domain/contracts";
import { BodyReader, definedOnly } from "@/lib/api/validate";

export interface ContractInput {
  supplierId: string;
  title: string;
  type: ContractType;
  startDate: string;
  endDate: string | null;
  noticePeriodDays: number | null;
  autoRenew: boolean;
  renewalTermMonths: number | null;
  totalValueMinor: number | null;
  currency: string;
  ownerUserId: string;
  costCenterId: string | null;
  notes: string | null;
}

const MAX_MINOR = Number.MAX_SAFE_INTEGER;

export function parseContractInput(body: unknown, partial = false): Partial<ContractInput> {
  const withDefaults =
    !partial && typeof body === "object" && body !== null && !Array.isArray(body)
      ? { autoRenew: false, currency: "EUR", ...body }
      : body;
  const r = new BodyReader(withDefaults, partial);
  const input = definedOnly({
    supplierId: r.uuid("supplierId"),
    title: r.string("title"),
    type: r.oneOf("type", CONTRACT_TYPES),
    startDate: r.isoDate("startDate"),
    endDate: r.optionalIsoDate("endDate"),
    noticePeriodDays: r.optionalNonNegativeInt("noticePeriodDays", 3650),
    autoRenew: r.boolean("autoRenew"),
    renewalTermMonths: r.optionalNonNegativeInt("renewalTermMonths", 120),
    totalValueMinor: r.optionalNonNegativeInt("totalValueMinor", MAX_MINOR),
    currency: r.currency("currency"),
    ownerUserId: r.uuid("ownerUserId"),
    costCenterId: r.optionalUuid("costCenterId"),
    notes: r.optionalString("notes"),
  });
  r.done();
  return input;
}

export function parseRenewInput(body: unknown): string {
  const r = new BodyReader(body);
  const endDate = r.isoDate("endDate");
  r.done();
  return endDate!;
}

export function parseTerminateInput(body: unknown): string {
  const r = new BodyReader(body);
  const reason = r.string("reason", 1000);
  r.done();
  return reason!;
}
