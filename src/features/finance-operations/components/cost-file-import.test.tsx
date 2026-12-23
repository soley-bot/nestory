// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { strToU8, zipSync } from "fflate";
import { afterEach, expect, it, vi } from "vitest";
import { previewCostFileAction, submitExpenseAction } from "../actions";
import { CostFileImport } from "./cost-file-import";
import { FINANCE_BUSY_MESSAGE } from "@/lib/finance/finance-error-message";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("../actions", () => ({ previewCostFileAction: vi.fn(), submitExpenseAction: vi.fn() }));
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
    retryDelayMs={0}
    canPostExpense={canPostExpense}
    expenseAccounts={[category("cat-clean", "Cleaning"), category("cat-other", "Other expenses"), category("cat-util", "Utilities")]}
    payFromAccounts={[{ id: "bank", displayName: "Operating account", propertyId: null } as never]}
    peopleOptions={[{ id: "v-pat", label: "Pat", roles: ["vendor"] }, { id: "v-general", label: "General Supplier", roles: ["vendor"] }] as never}
    propertyOptions={[{ id: "p1", label: "House — PM-0001" }]}
    unitOptions={[{ id: "u1", label: "Unit House St. 65 — PM-0001", propertyId: "p1" }]}
  />);
}

async function openFile() {
  vi.mocked(previewCostFileAction).mockResolvedValue({ data: [{ amount: 18, date: "2026-11-02", propertyId: "p1", unitId: "u1" }], revision: 2 });
  fireEvent.click(screen.getByRole("button", { name: "Add expenses from Excel" }));
  fireEvent.change(screen.getByLabelText("Monthly Excel file"), { target: { files: [monthlyFile()] } });
  await screen.findByText(/November\.xlsx · 4 lines/);
  fireEvent.change(screen.getByLabelText("Paid date for all lines"), { target: { value: "2026-11-02" } });
  await screen.findByText("1 ready · 1 already in Nestory · 1 not costs · 1 to check");
  expect(previewCostFileAction).toHaveBeenCalledWith("2026-11-02");
}

it("shows what will be added and posts only the ready lines after the account is confirmed", async () => {
  vi.mocked(submitExpenseAction).mockResolvedValue({ status: "success" } as never);
  renderImport(true);
  await openFile();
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
  expect(String(form.get("idempotencyKey"))).toMatch(/^cost-file-2026-11-02-[0-9a-f]{16}-2$/);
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

it("shows the busy message with the rows of the group that was not saved", async () => {
  vi.mocked(submitExpenseAction).mockResolvedValue({ status: "error", message: FINANCE_BUSY_MESSAGE, retryable: true });
  renderImport(true);
  await openFile();
  fireEvent.click(screen.getByLabelText(/These costs were paid from Operating account/));
  fireEvent.click(screen.getByRole("button", { name: "Post 1 cost" }));
  await screen.findByText(/1 line not saved/);
  const alert = screen.getByRole("alert").textContent ?? "";
  expect(alert).toContain("not saved");
  expect(alert).toContain("Try again");
  expect(alert).toContain("Rows 3.");
});

it("does not offer to post until it knows what is already in Nestory", async () => {
  vi.mocked(previewCostFileAction).mockResolvedValue({ error: "The costs in Nestory could not be loaded. Try again." });
  renderImport(true);
  fireEvent.click(screen.getByRole("button", { name: "Add expenses from Excel" }));
  fireEvent.change(screen.getByLabelText("Monthly Excel file"), { target: { files: [monthlyFile()] } });
  await screen.findByText(/November\.xlsx · 4 lines/);
  fireEvent.change(screen.getByLabelText("Paid date for all lines"), { target: { value: "2026-12-02" } });
  expect((await screen.findByRole("alert")).textContent).toBe("The costs in Nestory could not be loaded. Try again.");
  expect(previewCostFileAction).toHaveBeenCalledWith("2026-12-02");
  expect(screen.queryByRole("button", { name: /Post/ })).toBeNull();
});

it("tries a group once more when the database was busy", async () => {
  vi.mocked(submitExpenseAction)
    .mockResolvedValueOnce({ status: "error", message: "We could not complete this Finance action. Try again." } as never)
    .mockResolvedValue({ status: "success" } as never);
  renderImport(true);
  await openFile();
  fireEvent.click(screen.getByLabelText(/These costs were paid from Operating account/));
  fireEvent.click(screen.getByRole("button", { name: "Post 1 cost" }));
  await screen.findByText(/1 line saved/);
  expect(submitExpenseAction).toHaveBeenCalledTimes(2);
  const [first, second] = vi.mocked(submitExpenseAction).mock.calls.map((call) => call[1].get("idempotencyKey"));
  expect(second).toBe(first);
});
