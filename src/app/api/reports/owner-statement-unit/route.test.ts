import { beforeEach, describe, expect, it, vi } from "vitest";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";
import { GET } from "./route";
import { GET as getProperty } from "../owner-statement-property/route";

const mocks = vi.hoisted(() => ({ user: vi.fn(), member: vi.fn(), download: vi.fn(), read: vi.fn(), logo: vi.fn(), pdf: vi.fn(), xlsx: vi.fn() }));
vi.mock("@/lib/auth/context", () => ({ getCurrentUser: mocks.user, getOwnerStatementMembershipForUser: mocks.member }));
vi.mock("@/lib/finance/financial-write-context.server", () => ({ withFinancialDownloadContext: mocks.download }));
vi.mock("@/features/owner-balances/statement-report-action", () => ({ readStatementReport: mocks.read }));
vi.mock("@/features/reports/data/owner-statement-presentation", () => ({ loadPilotStatementLogo: mocks.logo }));
vi.mock("@/features/reports/data/pdf", () => ({ buildOwnerCashStatementPdf: mocks.pdf }));
vi.mock("@/features/reports/data/excel", () => ({ buildOwnerCashStatementXlsx: mocks.xlsx }));

const scope = { ownerPersonId: "10000000-0000-0000-0000-000000000001", propertyId: "10000000-0000-0000-0000-000000000002",
  unitId: "10000000-0000-0000-0000-000000000003", month: "2026-10" };
function request(changes: Record<string, string> = {}) {
  return new Request("http://localhost/api/reports/owner-statement-unit?" +
    new URLSearchParams({ ...scope, format: "pdf", financialGeneration: "4", ...changes }));
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.user.mockResolvedValue({ id: "user" });
  mocks.member.mockResolvedValue({ organizationId: PILOT_ORGANIZATION_ID });
  mocks.download.mockImplementation((_org, _request, read) => read());
  mocks.pdf.mockReturnValue(new Uint8Array([1]));
  mocks.xlsx.mockReturnValue(new Uint8Array([2]));
});
describe("unit statement export", () => {
  it.each(["pdf", "xlsx"])("refuses to regenerate a changed draft in either view (%s)", async format => {
    mocks.read.mockResolvedValue({ stale: true, published: false, unit: { id: scope.unitId }, property: { id: scope.propertyId } });
    const url = new URL(request({ format }).url);
    expect((await GET(new Request(url))).status).toBe(409);
    url.searchParams.delete("unitId");
    expect((await getProperty(new Request(url))).status).toBe(409);
    expect(mocks.pdf).not.toHaveBeenCalled();
    expect(mocks.xlsx).not.toHaveBeenCalled();
  });
  it.each(["pdf", "xlsx"])("uses verified property cash for the all-units %s only", async format => {
    const property = { id: scope.propertyId, ownerName: "Owner", propertyLabel: "House", details: {} };
    const cash = { closingCents: 124500 };
    const url = new URL(request({ format }).url);
    expect((await getProperty(new Request(url))).status).toBe(400);
    url.searchParams.delete("unitId");
    expect((await GET(new Request(url))).status).toBe(400);
    mocks.read.mockResolvedValueOnce({ property: { ...property, id: scope.unitId }, cash });
    expect((await getProperty(new Request(url))).status).toBe(409);
    mocks.read.mockResolvedValueOnce({ property, cash, published: true, artifacts: [] });
    expect((await getProperty(new Request(url))).status).toBe(409);
    mocks.read.mockResolvedValueOnce({ property, cash, statementNumber: "Draft", published: false });
    const response = await getProperty(new Request(url));
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Disposition")).toContain(`2026-10-House.${format}`);
    expect(format === "pdf" ? mocks.pdf : mocks.xlsx).toHaveBeenCalledWith(expect.anything(),
      expect.objectContaining({ ipsBranded: true, organizationName: "IPS Cambodia", unitSourceLabel: "Draft" }), cash);
  });
  it.each(["pdf", "xlsx"])("exports only the scoped cash and labels a draft (%s)", async format => {
    const cash = { closingCents: 110038 };
    const unit = { id: scope.unitId, label: "E1", ownerName: "Owner", propertyLabel: "Property", details: {} };
    mocks.read.mockResolvedValue({ unit, cash, statementNumber: "Draft", published: false });
    const response = await GET(request({ format }));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(response.headers.get("Content-Disposition")).toContain(`2026-10-E1.${format}`);
    expect(mocks.read).toHaveBeenCalledWith({ ...scope, expectedGeneration: 4 });
    expect(format === "pdf" ? mocks.pdf : mocks.xlsx).toHaveBeenCalledWith(expect.objectContaining({ monthStart: "2026-10-01" }),
      expect.objectContaining({ unitLabel: "E1", unitSourceLabel: "Draft" }), cash);
  });
  it.each([null, { artifacts: [{ id: "property-wide" }] }, { unit: { id: scope.propertyId } }])("rejects a missing or mismatched unit extract", async report => {
    mocks.read.mockResolvedValue(report);
    expect((await GET(request())).status).toBe(409);
    expect(mocks.pdf).not.toHaveBeenCalled();
  });
  it("enforces membership, scope and the current financial session before producing a file", async () => {
    mocks.user.mockResolvedValueOnce(null);
    expect((await GET(request())).status).toBe(401);
    mocks.member.mockResolvedValueOnce({ organizationId: "other" });
    expect((await GET(request())).status).toBe(403);
    expect((await GET(request({ unitId: "" }))).status).toBe(400);
    mocks.download.mockRejectedValueOnce(new Error("Financial session changed"));
    expect((await GET(request())).status).toBe(409);
    expect(mocks.read).not.toHaveBeenCalled();
  });
});
