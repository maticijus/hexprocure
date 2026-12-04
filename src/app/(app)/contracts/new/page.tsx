import Link from "next/link";
import { notFound } from "next/navigation";
import { ContractForm } from "@/components/ContractForm";
import { contractFormOptions } from "@/lib/services/contract-options";
import { getCurrentUser } from "@/lib/session";
import { t } from "@/lib/i18n";

export const dynamic = "force-dynamic";

export default async function NewContractPage() {
  const user = await getCurrentUser();
  if (!user || (user.role !== "ADMIN" && user.role !== "FINANCE")) notFound();
  return (
    <div>
      <Link href="/contracts" className="text-sm text-gray-500 hover:underline">{t("contracts.back")}</Link>
      <h1 className="text-xl font-bold my-4">{t("contracts.new_contract_title")}</h1>
      <ContractForm {...await contractFormOptions()} />
    </div>
  );
}
