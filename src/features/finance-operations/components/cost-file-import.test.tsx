// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { strToU8, zipSync } from "fflate";
import { afterEach, expect, it, vi } from "vitest";
import { submitExpenseAction } from "../actions";
import { CostFileImport } from "./cost-file-import";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), replace }) }));
vi.mock("../actions", () => ({ submitExpenseAction: vi.fn() }));
vi.mock("@/lib/finance/financial-write-provider", () => ({
  useFinancialWriteContext: () => ({ context: { status: "open" }, invalid: false }),
  useFinancialFormData: () => () => { const form = new FormData(); form.set("__financialGeneration", "8"); return form; },
}));
vi.mock("@/components/ui/date-picker-field", () => ({
  DatePickerField: (props: { ariaLabel: string; onValueChange: (value: string) => void }) =>
    <input aria-label={props.ariaLabel} onChange={(event) => props.onValueChange(event.target.value)} />,
}));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

function monthlyFile() {
  const rows = [
    ["No.", "Code", "Owner Name/Property Name", "Unit ID", "Type of expense", "Supplier", "Detail of the monthly expense", "Amount"],
    [1, "PM-0001", "Owner", "House St. 65", "Montly expense-Petty cash", "Pat", "Salary cleaning in Oct", 40],
    [2, "PM-0001", "Owner", "House St. 65", "Montly expense", "", "Owner request cash withdrawal $500", 500],
    [3, "PM-0001", "Owner", "House St. 65", "Montly expense-Petty cash", "EDC", "Electricity in Oct", 18],
    [4, "PM-0099", "Owner", "New flat", "Commission fee", "", "Pay commission fee", 100],
  ];
  const sheet = rows.map((row, index) => `<row r="${index + 2}">${row.map((cell, column) => {
    const at = `${String.fromCharCode(65 + column)}${index + 2}`;
    return typeof cell === "number" ? `<c r="${at}"><v>${cell}</v></c>` : `<c r="${at}" t="inlineStr"><is><t>${cell}</t></is></c>`;
  }).join("")}</row>`).join("");
  const bytes = zipSync({
    "xl/workbook.xml": strToU8('<workbook><sheets><sheet name="Monthly expense" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    "xl/_rels/workbook.xml.rels": strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
    "xl/worksheets/sheet1.xml": strToU8(`<worksheet><sheetData>${sheet}</sheetData></worksheet>`),
  });
  const file = new File([bytes as BlobPart], "November.xlsx");
  if (!file.arrayBuffer) Object.defineProperty(file, "arrayBuffer", { value: async () => bytes.buffer });
  return file;
}

const category = (id: string, displayName: string) => ({ id, displayName, propertyId: null }) as never;
function renderImport(canPostExpense: boolean) {
  return render(<CostFileImport
    canPostExpense={canPostExpense}
    expenseAccounts={[category("cat-clean", "Cleaning"), category("cat-other", "Other expenses"), category("cat-util", "Utilities")]}
    expenseMonth="2026-11"
    expenseSubmissions={[{
      id: "e1", status: "approved", date: "2026-11-02", internalCost: 18, propertyId: "p1", unitId: "u1",
      lines: [{ amount: 18, propertyId: "p1", unitId: "u1" }],
    } as never]}
    payFromAccounts={[{ id: "bank", displayName: "Operating account", propertyId: null } as never]}
    peopleOptions={[{ id: "v-pat", label: "Pat", roles: ["vendor"] }, { id: "v-general", label: "General Supplier", roles: ["vendor"] }] as never}
    propertyOptions={[{ id: "p1", label: "House — PM-0001" }]}
    unitOptions={[{ id: "u1", label: "Unit House St. 65 — PM-0001", propertyId: "p1" }]}
  />);
}

async function openFile() {
  fireEvent.click(screen.getByRole("button", { name: "Add costs from Excel" }));
  fireEvent.change(screen.getByLabelText("Monthly Excel file"), { target: { files: [monthlyFile()] } });
  await screen.findByText(/November\.xlsx · 4 lines/);
  fireEvent.change(screen.getByLabelText("Paid date for all lines"), { target: { value: "2026-11-02" } });
  await screen.findByText("1 ready · 1 already in Nestory · 1 not costs · 1 to check");
}

it("shows what will be added and posts only the ready lines after the account is confirmed", async () => {
  vi.mocked(submitExpenseAction).mockResolvedValue({ status: "success" } as never);
  renderImport(true);
  await openFile();
  expect(replace).not.toHaveBeenCalled();
  const post = screen.getByRole("button", { name: "Post 1 cost" }) as HTMLButtonElement;
  expect(post.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText(/These costs were paid from Operating account/));
  fireEvent.click(post);
  await screen.findByText(/1 line saved/);
  expect(submitExpenseAction).toHaveBeenCalledTimes(1);
  const form = vi.mocked(submitExpenseAction).mock.calls[0][1];
  expect(Object.fromEntries(form)).toMatchObject({
    __financialGeneration: "8", confirmedPayFromAccountId: "bank", expenseDate: "2026-11-02", expenseIntent: "post",
    payeeMode: "person", payeePersonId: "v-pat", payFromAccountId: "bank", reference: "From Excel file November.xlsx", responsibility: "owner",
  });
  expect(String(form.get("idempotencyKey"))).toMatch(/^cost-file-2026-11-02-[0-9a-f]{16}$/);
  expect(JSON.parse(String(form.get("lines")))).toEqual([{
    amount: "40.00", categoryAccountId: "cat-clean", description: "Salary cleaning in Oct", internalMarkupAmount: "0",
    ownerCashAmount: null, propertyId: "p1", tenantInvoiceId: null, unitId: "u1",
  }]);
});

it("sends for review when the user cannot post, and reports lines that were not saved", async () => {
  vi.mocked(submitExpenseAction).mockResolvedValue({ status: "error", message: "The month is locked." } as never);
  renderImport(false);
  await openFile();
  fireEvent.click(screen.getByRole("button", { name: "Send 1 for review" }));
  await screen.findByText(/1 line not saved/);
  expect(vi.mocked(submitExpenseAction).mock.calls[0][1].get("expenseIntent")).toBe("review");
  expect(screen.getByRole("alert").textContent).toContain("The month is locked. Rows 3.");
});

it("loads the month of the paid date before it compares with Nestory", async () => {
  renderImport(true);
  fireEvent.click(screen.getByRole("button", { name: "Add costs from Excel" }));
  fireEvent.change(screen.getByLabelText("Monthly Excel file"), { target: { files: [monthlyFile()] } });
  await screen.findByText(/November\.xlsx · 4 lines/);
  fireEvent.change(screen.getByLabelText("Paid date for all lines"), { target: { value: "2026-12-02" } });
  expect(replace).toHaveBeenCalledWith("/bills-expenses?expenseMonth=2026-12", { scroll: false });
  expect(screen.getByText("Checking what is already in Nestory…")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Post/ })).toBeNull();
});
