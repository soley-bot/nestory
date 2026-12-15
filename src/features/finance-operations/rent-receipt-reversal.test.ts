import { describe, expect, it, vi } from "vitest";
import { OWNER_ALLOCATION_REQUIRED, reverseRentReceipt } from "./rent-receipt-reversal";

function client(results: Array<{ data: unknown; error: { message: string } | null }>, tables: Record<string, unknown[]>) {
  const rpc = vi.fn(async () => results.shift() ?? { data: "ok", error: null });
  const from = vi.fn((table: string) => {
    const query = { select: () => query, eq: () => query, is: () => query, in: () => query,
      then: (resolve: (value: unknown) => void) => resolve({ data: tables[table] ?? [], error: null }) };
    return query;
  });
  return { rpc, from } as unknown as Parameters<typeof reverseRentReceipt>[0] & { rpc: typeof rpc };
}
const input = { organizationId: "org", paymentId: "payment", reversalDate: "2026-10-05", reason: "Entered twice", idempotencyKey: "remove-key" };

describe("reverseRentReceipt", () => {
  it("cancels directly when the payment is already shared to the owner", async () => {
    const c = client([{ data: "reversal", error: null }], {});
    expect(await reverseRentReceipt(c, input)).toEqual({ data: "reversal", error: null });
    expect(c.rpc).toHaveBeenCalledOnce();
    expect(c.rpc).toHaveBeenCalledWith("reverse_tenant_invoice_payment", {
      p_organization_id: "org", p_payment_id: "payment", p_reversal_date: "2026-10-05", p_reason: "Entered twice", p_idempotency_key: "remove-key",
    });
  });

  it("shares only the rent lines to the owner first, then cancels", async () => {
    const c = client([{ data: null, error: { message: OWNER_ALLOCATION_REQUIRED } }, { data: {}, error: null }, { data: "reversal", error: null }], {
      tenant_invoice_payment_allocations: [{ id: "alloc-rent", invoice_line_id: "line-rent" }, { id: "alloc-water", invoice_line_id: "line-water" }],
      tenant_invoice_lines: [{ id: "line-rent", line_type: "rent" }, { id: "line-water", line_type: "utility" }],
    });
    expect((await reverseRentReceipt(c, input)).error).toBeNull();
    expect(c.rpc).toHaveBeenCalledTimes(3);
    expect(c.rpc).toHaveBeenNthCalledWith(2, "allocate_owner_event", {
      p_organization_id: "org", p_source_type: "tenant_rent_receipt", p_source_line_id: "alloc-rent", p_idempotency_key: "remove-key:owner:alloc-rent",
    });
    expect(c.rpc).toHaveBeenNthCalledWith(3, "reverse_tenant_invoice_payment", expect.objectContaining({ p_payment_id: "payment" }));
  });

  it("skips rent lines that are already shared to the owner", async () => {
    const c = client([{ data: null, error: { message: OWNER_ALLOCATION_REQUIRED } }, { data: {}, error: null }, { data: "reversal", error: null }], {
      tenant_invoice_payment_allocations: [{ id: "alloc-a", invoice_line_id: "line-a" }, { id: "alloc-b", invoice_line_id: "line-b" }],
      tenant_invoice_lines: [{ id: "line-a", line_type: "rent" }, { id: "line-b", line_type: "rent" }],
      owner_event_allocation_sets: [{ source_line_id: "alloc-a" }],
    });
    expect((await reverseRentReceipt(c, input)).error).toBeNull();
    expect(c.rpc).toHaveBeenCalledTimes(3);
    expect(c.rpc).toHaveBeenNthCalledWith(2, "allocate_owner_event", expect.objectContaining({ p_source_line_id: "alloc-b" }));
  });

  it("stops and returns the owner sharing error without cancelling", async () => {
    const c = client([{ data: null, error: { message: OWNER_ALLOCATION_REQUIRED } }, { data: null, error: { message: "owner_roster_missing" } }], {
      tenant_invoice_payment_allocations: [{ id: "alloc-rent", invoice_line_id: "line-rent" }],
      tenant_invoice_lines: [{ id: "line-rent", line_type: "rent" }],
    });
    expect((await reverseRentReceipt(c, input)).error).toEqual({ message: "owner_roster_missing" });
    expect(c.rpc).toHaveBeenCalledTimes(2);
  });

  it("returns other errors as they are", async () => {
    const c = client([{ data: null, error: { message: "Financial month is locked" } }], {});
    expect((await reverseRentReceipt(c, input)).error).toEqual({ message: "Financial month is locked" });
    expect(c.from).not.toHaveBeenCalled();
  });
});
