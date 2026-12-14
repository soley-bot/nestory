import { beforeEach, expect, it, vi } from "vitest";
const { readBoundary } = vi.hoisted(() => ({ readBoundary: vi.fn() }));
vi.mock("@/lib/finance/financial-write-context.server", () => ({ withFinancialIntentReadContext: readBoundary }));
beforeEach(() => { readBoundary.mockReset(); readBoundary.mockImplementation(async (_org, _intent, read) => read()); });
import { requirePermission } from "@/lib/auth/context";
import { createSupabaseServerClient } from "@/lib/db/server";
import { loadManualChargeInvoiceContext } from "./manual-charge-invoice-context";

vi.mock("@/lib/auth/context", () => ({ requirePermission: vi.fn() }));
vi.mock("@/lib/db/server", () => ({ createSupabaseServerClient: vi.fn() }));
const leaseId = "10000000-0000-0000-0000-000000000001";
const invoiceId = "20000000-0000-0000-0000-000000000001";
const row = { id: invoiceId, organization_id: "org", lease_id: leaseId, billing_period_start: "2026-08-01", invoice_number: "OLD-PAID-INVOICE", due_date: "2026-08-25", payment_status: "paid" };
beforeEach(() => { vi.clearAllMocks(); vi.mocked(requirePermission).mockResolvedValue({ organizationId: "org" } as never); });
function client(data: unknown, error: unknown = null, rentLines: { count: number | null; error: unknown } = { count: 1, error: null }) {
  const query = { select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn().mockResolvedValue({ data, error }) };
  query.select.mockReturnValue(query); query.eq.mockReturnValue(query);
  const lines = { select: vi.fn(), eq: vi.fn(), then: (resolve: (value: unknown) => void) => resolve(rentLines) };
  lines.select.mockReturnValue(lines); lines.eq.mockReturnValue(lines);
  vi.mocked(createSupabaseServerClient).mockResolvedValue({ from: vi.fn((table: string) => table === "tenant_invoice_lines" ? lines : query) } as never);
  return Object.assign(query, { lines });
}
it("rejects obsolete intent before looking up an invoice and checks the requested period", async () => {
  readBoundary.mockRejectedValueOnce(new Error("The financial session changed"));
  const intent = new FormData(); intent.set("__financialGeneration", "1");
  await expect(loadManualChargeInvoiceContext({ leaseId, billingPeriod: "2026-08" }, intent)).rejects.toThrow("session changed");
  expect(readBoundary).toHaveBeenCalledWith("org", intent, expect.any(Function), "2026-08-01");
  expect(createSupabaseServerClient).not.toHaveBeenCalled();
});
it("finds a paid off-page invoice independently of register filters and inherits its due date", async () => {
  const query = client(row);
  await expect(loadManualChargeInvoiceContext({ leaseId, billingPeriod: "2026-08" })).resolves.toEqual({ id: invoiceId, invoiceNumber: "OLD-PAID-INVOICE", dueDate: "2026-08-25", hasRentLine: true });
  expect(query.lines.eq.mock.calls).toEqual([["organization_id", "org"], ["invoice_id", invoiceId], ["line_type", "rent"]]);
  expect(requirePermission).toHaveBeenCalledWith("finance.record_payments");
  expect(query.eq.mock.calls).toEqual([["organization_id", "org"], ["lease_id", leaseId], ["billing_period_start", "2026-08-01"]]);
  expect(query.maybeSingle).toHaveBeenCalledOnce();
});
it("distinguishes a verified absent invoice from a failed lookup", async () => {
  client(null);
  await expect(loadManualChargeInvoiceContext({ leaseId, billingPeriod: "2026-08" })).resolves.toBeNull();
  client(null, { message: "timeout" });
  await expect(loadManualChargeInvoiceContext({ leaseId, billingPeriod: "2026-08" })).rejects.toThrow("Could not check");
});
it.each([{ ...row, id: "bad-id" }, { ...row, organization_id: "foreign" }, { ...row, lease_id: "another-lease" }, { ...row, billing_period_start: "2026-09-01" }, { ...row, due_date: "bad-date" }, { ...row, payment_status: "voided" }])("rejects mismatched or unavailable context %#", async data => {
  client(data);
  await expect(loadManualChargeInvoiceContext({ leaseId, billingPeriod: "2026-08" })).rejects.toThrow();
});
it("reports an invoice with no rent line and fails closed when the rent line check fails", async () => {
  client(row, null, { count: 0, error: null });
  await expect(loadManualChargeInvoiceContext({ leaseId, billingPeriod: "2026-08" })).resolves.toMatchObject({ hasRentLine: false });
  client(row, null, { count: null, error: { message: "timeout" } });
  await expect(loadManualChargeInvoiceContext({ leaseId, billingPeriod: "2026-08" })).rejects.toThrow("Could not check");
});
