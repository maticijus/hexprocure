import { test, expect } from "@playwright/test";
import { login } from "./helpers";

const DAY = 86_400_000;
const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY).toISOString().slice(0, 10);
const pretty = (isoDate: string) =>
  new Date(`${isoDate}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });

test("contract: create, attach the signed file, activate, see it flagged expiring, terminate", async ({ page }) => {
  const start = iso(-300);
  const end = iso(30);
  const noticeBy = iso(20);

  await login(page, "fiona@hexprocure.dev");
  await page.getByRole("link", { name: "Contracts" }).click();
  await expect(page.getByRole("heading", { name: "Contracts" })).toBeVisible();
  await page.getByRole("link", { name: "+ New contract" }).click();
  await page.waitForLoadState("networkidle");

  await page.getByLabel("Supplier").selectOption({ label: "Acme Office GmbH" });
  await page.getByLabel("Title").fill("E2E office cleaning");
  await page.getByLabel("Owner").selectOption({ label: "Fiona Finance" });
  await page.getByLabel("Starts").fill(start);
  await page.getByLabel("Ends").fill(end);
  await page.getByLabel("Notice period (days)").fill("10");
  await page.getByLabel("Total value (optional)").fill("1200.50");
  await page.getByRole("button", { name: "Save contract" }).click();

  await page.waitForURL(/\/contracts\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("contract-status")).toHaveText("Draft");
  await expect(page.getByText("€1,200.50")).toBeVisible();

  await page.locator("#contract-file").setInputFiles({
    name: "signed-contract.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("signed copy for the e2e run"),
  });
  await page.getByRole("button", { name: "Upload" }).click();
  await expect(page.getByTestId("contract-attachments").getByText("signed-contract.txt")).toBeVisible();

  await page.getByRole("button", { name: "Activate" }).click();
  await expect(page.getByTestId("contract-status")).toHaveText("Expiring");
  const timeline = page.getByTestId("contract-timeline");
  await expect(timeline).toContainText(`${pretty(noticeBy)}: last day to give notice (Days left: 20)`);
  await expect(timeline).toContainText(`${pretty(end)}: contract ends`);

  await page.goto("/dashboard");
  await expect(page.getByTestId("contracts-attention")).toContainText("E2E office cleaning");
  await page.goto("/contracts?status=EXPIRING");
  await expect(page.getByRole("row", { name: /E2E office cleaning/ })).toContainText(pretty(noticeBy));

  await page.getByRole("link", { name: /CTR-\d{4}/ }).first().click();
  await page.getByRole("button", { name: "Terminate" }).click();
  await page.getByLabel("Reason for termination").fill("Replaced by a new supplier");
  await page.getByRole("button", { name: "Terminate contract" }).click();
  await expect(page.getByTestId("contract-status")).toHaveText("Terminated");
  await expect(page.getByText("Terminated: Replaced by a new supplier")).toBeVisible();
});
