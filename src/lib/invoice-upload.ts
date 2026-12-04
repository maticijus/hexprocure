import { t } from "@/lib/i18n";
export const MAX_INVOICE_FILE_BYTES = 10 * 1024 * 1024;
export const INVOICE_FILE_TYPES = ["application/pdf", "image/png", "image/jpeg"];

export function invoiceFileProblem(file: { size: number; type: string }): string | null {
  if (!INVOICE_FILE_TYPES.includes(file.type)) return t("invoices.file_type_problem");
  if (file.size > MAX_INVOICE_FILE_BYTES) return t("invoices.file_size_problem");
  return null;
}
