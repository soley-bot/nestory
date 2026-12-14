// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { strToU8, zipSync } from "fflate";
import { afterEach, expect, it, vi } from "vitest";
import { previewRentFileAction, recordTenantInvoicePaymentAction } from "../actions";
import { RentFileImport } from "./rent-file-import";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("../actions", () => ({ previewRentFileAction: vi.fn(), recordTenantInvoicePaymentAction: vi.fn() }));
vi.mock("@/lib/finance/financial-write-provider", () => ({
  useFinancialWriteContext: () => ({ context: { status: "open" }, invalid: false }),
  useFinancialFormData: () => () => { const form = new FormData(); form.set("__financialGeneration", "8"); return form; },
}));
vi.mock("@/components/ui/month-picker-field", () => ({
  MonthPickerField: (props: { ariaLabel: string; defaultValue: string; onValueChange: (value: string) => void }) =>
    <input aria-label={props.ariaLabel} defaultValue={props.defaultValue} onChange={(event) => props.onValueChange(event.target.value)} />,
}));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

function monthlyFile() {
  const rows = [
    ["No.", "Code", "Owner", "Unit ID", "Rental Fee", "Collect Payment", "Payment Date", "Detail of rent collected"],
    [1, "PM-0001", "Owner", "House St. 65", 700, 700, 46325, "Monthly rent in Nov"],
    [2, "PM-0001", "Owner", "House E0", 600, 600, 46344, "Monthly rent in Nov"],
    [3, "PM-0001", "Owner", "House E1", 900, 925, 46330, "Parking"],
  ];
  const sheet = rows.map((row, index) => `<row r="${index + 2}">${row.map((cell, column) => {
    const at = `${String.fromCharCode(65 + column)}${index + 2}`;
    return typeof cell === "number" ? `<c r="${at}"><v>${cell}</v></c>` : `<c r="${at}" t="inlineStr"><is><t>${cell}</t></is></c>`;
  }).join("")}</row>`).join("");
  const bytes = zipSync({
    "xl/workbook.xml": strToU8('<workbook><sheets><sheet name="Rent Collect" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    "xl/_rels/workbook.xml.rels": strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
    "xl/worksheets/sheet1.xml": strToU8(`<worksheet><sheetData>${sheet}</sheetData></worksheet>`),
  });
  const file = new File([bytes as BlobPart], "November.xlsx");
  if (!file.arrayBuffer) Object.defineProperty(file, "arrayBuffer", { value: async () => bytes.buffer });
  return file;
}

const bill = (id: string, unitId: string, totalAmount: number, balanceDue: number) =>
  ({ balanceDue, collectionRoute: "through_ips" as const, id, invoiceNumber: `INV-${id}`, paymentCount: 0, propertyId: "p1", totalAmount, unitId });

async function openFile() {
  vi.mocked(previewRentFileAction).mockResolvedValue({ data: [bill("a", "u1", 700, 700), bill("b", "u2", 600, 0), bill("c", "u3", 900, 900)] });
  render(<RentFileImport
    payFromAccounts={[
      { id: "bank", displayName: "Operating account", propertyId: null, accountClass: "asset", accountSubtype: "bank" },
      { id: "fees", displayName: "Fee income", propertyId: null, accountClass: "income", accountSubtype: "income" },
    ] as never}
    propertyOptions={[{ id: "p1", label: "House — PM-0001" }]}
    unitOptions={[
      { id: "u1", label: "Unit House St. 65 — PM-0001", propertyId: "p1" }, { id: "u2", label: "Unit House E0 — PM-0001", propertyId: "p1" },
      { id: "u3", label: "Unit House E1 — PM-0001", propertyId: "p1" },
    ]}
  />);
  fireEvent.click(screen.getByRole("button", { name: "Add rent from Excel" }));
  fireEvent.change(screen.getByLabelText("Monthly Excel file"), { target: { files: [monthlyFile()] } });
  await screen.findByText("1 ready · 1 already paid in Nestory · 1 to check");
  expect(previewRentFileAction).toHaveBeenCalledWith("2026-11");
}

it("records only exact payments, on the first day of the month when the tenant paid early", async () => {
  vi.mocked(recordTenantInvoicePaymentAction).mockResolvedValue({ status: "success" } as never);
  await openFile();
  const record = screen.getByRole("button", { name: "Record 1 payment" }) as HTMLButtonElement;
  expect(record.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText(/This rent was received into Operating account/));
  fireEvent.click(record);
  await screen.findByText(/1 payment recorded/);
  expect(recordTenantInvoicePaymentAction).toHaveBeenCalledTimes(1);
  expect(Object.fromEntries(vi.mocked(recordTenantInvoicePaymentAction).mock.calls[0][1])).toEqual({
    __financialGeneration: "8", amount: "700.00", idempotencyKey: "rent-file-a-2026-11-01-70000-0", invoiceId: "a",
    receivingAccountId: "bank", reference: "Rent collect in Nov 2026 (Excel file) (paid 30 Oct)", settlementDate: "2026-11-01",
  });
});

it("shows the rows that were not recorded and loads the bills again for another month", async () => {
  vi.mocked(recordTenantInvoicePaymentAction).mockResolvedValue({ status: "error", message: "This month is locked." } as never);
  await openFile();
  fireEvent.change(screen.getByLabelText("Rent month"), { target: { value: "2026-12" } });
  await waitFor(() => expect(previewRentFileAction).toHaveBeenLastCalledWith("2026-12"));
  fireEvent.change(screen.getByLabelText("Rent month"), { target: { value: "2026-11" } });
  await screen.findByText("1 ready · 1 already paid in Nestory · 1 to check");
  fireEvent.click(screen.getByLabelText(/This rent was received into Operating account/));
  fireEvent.click(screen.getByRole("button", { name: "Record 1 payment" }));
  await screen.findByText(/0 payments recorded/);
  expect(screen.getByRole("alert").textContent).toContain("Row 3 · PM-0001 · House St. 65");
  expect(screen.getByRole("alert").textContent).toContain("This month is locked.");
});

it("says which recorded payments still need a receipt", async () => {
  vi.mocked(recordTenantInvoicePaymentAction).mockResolvedValue({ status: "success", publicationStatus: "failed", message: "Payment recorded. Receipt unavailable." } as never);
  await openFile();
  fireEvent.click(screen.getByLabelText(/This rent was received into Operating account/));
  fireEvent.click(screen.getByRole("button", { name: "Record 1 payment" }));
  await screen.findByText(/1 payment recorded .* 1 without a receipt/);
  expect(screen.getByText(/Row 3 · PM-0001 · House St. 65 · INV-a: Payment recorded. Receipt unavailable./)).toBeTruthy();
});
