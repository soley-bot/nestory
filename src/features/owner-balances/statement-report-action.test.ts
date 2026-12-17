import { beforeEach, describe, expect, it, vi } from "vitest";
import { PILOT_ORGANIZATION_ID } from "@/lib/pilot-organization";
const mocks=vi.hoisted(()=>({context:vi.fn(),close:vi.fn(),client:vi.fn(),publication:vi.fn(),balance:vi.fn(),unit:vi.fn(),readContext:vi.fn(),getContext:vi.fn()}));
vi.mock("@/lib/auth/context",()=>({requireOwnerBalanceReadContext:mocks.context}));
vi.mock("@/lib/db/server",()=>({createSupabaseServerClient:mocks.client}));
vi.mock("@/features/owner-close/data/owner-close",()=>({getOwnerCloseData:mocks.close}));
vi.mock("@/features/reports/data/owner-statement-report",()=>({loadOwnerStatementPublication:mocks.publication}));
vi.mock("./data/owner-balances",()=>({getOwnerBalanceData:mocks.balance}));
vi.mock("./data/statement-unit-cash",()=>({readStatementUnitDetails:mocks.unit}));
vi.mock("@/lib/finance/financial-write-context.server",()=>({withFinancialReadContext:mocks.readContext,getFinancialWriteContext:mocks.getContext}));
import { readStatementReport, readStatementReports } from "./statement-report-action";
import { OWNER_BALANCE_COMPONENTS } from "./owner-balance.types";
const scope={month:"2026-09",propertyId:"10000000-0000-0000-0000-000000000001",ownerPersonId:"80000000-0000-0000-0000-000000000001"};
beforeEach(()=>{vi.resetAllMocks();mocks.getContext.mockResolvedValue({generation:0,status:"open",enforced:false});mocks.context.mockResolvedValue({organizationId:"org",organizationSlug:"pilot"});mocks.client.mockResolvedValue({});mocks.close.mockResolvedValue({publications:[],series:null});mocks.readContext.mockImplementation(async (_organizationId:string, read:()=>Promise<unknown>)=>read());});
describe("statement report read authority",()=>{
 it("flags an unfinished opening balance even if another task is first", async () => {
   mocks.context.mockResolvedValue({ organizationId: PILOT_ORGANIZATION_ID, organizationSlug: "pilot" });
   mocks.close.mockResolvedValue({ publications: [], series: null, readiness: { blockers: [
     { code: "source_allocation_incomplete" }, { code: "prior_period_not_closed" },
   ] } });
   mocks.balance.mockResolvedValue({ periods: [], sources: [],
     queue: [{ sourceType: "owner_invoice_payment", allocationState: "pending" }] });
   const [row] = await readStatementReports([scope]);
   expect(row.task).toMatchObject({ hasPendingDeductions: true, earlierMonthPending: true });
 });
 it.each(["source_allocation_incomplete", "earlier_dependent_period_stale"])("warns about %s while preserving a published statement and its saved files", async code => {
   mocks.close.mockResolvedValue({
     series: { state: "closed", currentClosedRevisionId: "revision" },
     readiness: { blockers: [{ code }] },
     publications: [{ id: "published", revisionId: "revision", revisionNumber: 1 }],
     revisions: [],
   });
   mocks.publication.mockResolvedValue({ ...scope, organizationId: "org", monthStart: scope.month + "-01",
     revisionId: "revision", statementNumber: "OS-1", artifacts: [{ id: "saved-pdf", format: "pdf" }],
     lines: [], components: [{ component: "ips_held_owner_cash", openingAmount: "90.00", closingAmount: "90.00" }] });
   expect(await readStatementReport(scope)).toMatchObject({
     stale: true, published: true, cash: { closingCents: 9000 }, artifacts: [{ id: "saved-pdf", format: "pdf" }],
   });
 });
 it("uses the published revision cutoff for a unit and exposes saved property files only in All units", async () => {
   const unitId = "20000000-0000-0000-0000-000000000001";
   const preparedAt = "2026-10-01T04:00:00Z";
   mocks.context.mockResolvedValue({ organizationId: PILOT_ORGANIZATION_ID, organizationSlug: "pilot" });
   mocks.close.mockResolvedValue({ series: null, publications: [{ id: "published", revisionId: "revision", revisionNumber: 1 }],
     revisions: [{ id: "revision", preparedAt }] });
   mocks.publication.mockResolvedValue({ ...scope, organizationId: PILOT_ORGANIZATION_ID, monthStart: scope.month + "-01",
     revisionId: "revision", closedAt: "2026-10-02T00:00:00Z", presentationVersion: 2, statementNumber: "OS-1",
     artifacts: [{ id: "property-pdf", format: "pdf" }], lines: [], components: [
       { component: "ips_held_owner_cash", openingAmount: "90.00", closingAmount: "90.00" }] });
   mocks.unit.mockResolvedValue({ unit: { id: unitId }, cash: { openingCents: 1000, closingCents: 1000 } });
   const selected = await readStatementReport({ ...scope, unitId });
   expect(selected).toMatchObject({ unit: { id: unitId }, cash: { closingCents: 1000 }, artifacts: [], published: true });
   expect(mocks.unit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ propertyId: scope.propertyId }),
     expect.objectContaining({ closingCents: 9000 }), unitId, preparedAt);
   expect(await readStatementReport(scope)).toMatchObject({ cash: { closingCents: 9000 }, artifacts: [{ id: "property-pdf", format: "pdf" }] });
 });
 it("rejects unit input outside the Pilot organization before reading account data", async () => {
   await expect(readStatementReport({ ...scope, unitId: scope.ownerPersonId })).rejects.toThrow("Invalid statement unit");
   expect(mocks.close).not.toHaveBeenCalled();
 });
 it.each([undefined, -1, 1.5, 2147483648])("rejects missing or invalid enrolled generation %s before sources", async expectedGeneration=>{
   mocks.getContext.mockResolvedValue({generation:2,status:"open",enforced:true});
   await expect(readStatementReport({...scope,expectedGeneration})).rejects.toThrow("Invalid financial session");
   expect(mocks.close).not.toHaveBeenCalled();
   expect(mocks.balance).not.toHaveBeenCalled();
 });
 it("rejects an old browser generation before reading financial sources", async()=>{
   mocks.getContext.mockResolvedValue({generation:5,status:"open"});
   await expect(readStatementReport({...scope,expectedGeneration:4})).rejects.toThrow("financial session changed");
   expect(mocks.close).not.toHaveBeenCalled();
   expect(mocks.balance).not.toHaveBeenCalled();
 });
 it("allows the original generation after validating it", async()=>{
   mocks.getContext.mockResolvedValue({generation:4,status:"open"});
   mocks.balance.mockResolvedValue({periods:[]});
   expect(await readStatementReport({...scope,expectedGeneration:4})).toBeNull();
   expect(mocks.balance).toHaveBeenCalledOnce();
 });
 it.each(["preparing","stale","open"])("does not present a superseded close as a ready draft when %s",async state=>{
   mocks.close.mockResolvedValue({publications:[],series:{state,currentClosedRevisionId:"old",activeRevisionId:"replacement"},revisions:[{id:"old",status:"closed"}]});
   expect(await readStatementReport(scope)).toBeNull();
   expect(mocks.balance).not.toHaveBeenCalled();
 });
 it.each([false, true])("keeps a closed unpublished revision frozen while reflecting pending sources: %s",async pending=>{
   const lines=OWNER_BALANCE_COMPONENTS.flatMap((component,index)=>[
     {id:`open-${index}`,component,lineKind:"opening",lineNumber:index+1,signedAmount:component==="ips_held_owner_cash"?"100.00":"0.00",businessDate:"2026-09-01",sources:[]},
     {id:`close-${index}`,component,lineKind:"closing",lineNumber:index+10,signedAmount:component==="ips_held_owner_cash"?"200.00":"0.00",businessDate:"2026-09-30",sources:[]},
   ]);
   mocks.close.mockResolvedValue({publications:[],series:{currentClosedRevisionId:"revision",activeRevisionId:"revision",state:"closed"},revisions:[{id:"revision",status:"closed",revisionNumber:1,lines:[...lines,{id:"rent",component:"ips_held_owner_cash",lineKind:"movement",lineNumber:5,signedAmount:"100.00",businessDate:"2026-09-02",description:"Frozen September rent",sources:[{sourceType:"rent_payment"}]}]}]});
   const closed = await mocks.close();
   mocks.close.mockResolvedValue({ ...closed, readiness: { blockers: pending ? [{ code: "source_allocation_incomplete" }] : [] } });
   const report=await readStatementReport(scope);
   expect(report?.cash.transactions[0].details).toBe("Frozen September rent");
   expect(report?.cash.closingCents).toBe(20000);
   expect(report?.frozen).toBe(true);
   expect(report?.stale).toBe(pending);
   expect(mocks.balance).not.toHaveBeenCalled();
 });
 it.each([true, false])("uses the saved calculation cutoff and excludes later movements; complete history %s", async complete => {
   const cutoff = "2026-10-02T04:00:00Z";
   const query = {
     select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), lte: vi.fn().mockReturnThis(),
     order: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: { generated_at: cutoff }, error: null }),
     range: vi.fn().mockResolvedValue({ data: complete ? [{ id: "original" }] : [], count: complete ? 1 : 0, error: null }),
   };
   mocks.client.mockResolvedValue({ from: () => query });
   mocks.close.mockResolvedValue({ publications: [], series: null, readiness: { blockers: [{ code: "source_allocation_incomplete" }] } });
   const movements = ["original", "later"].map(id => ({ id, component: "ips_held_owner_cash", signedAmount: "100.00" }));
   mocks.balance.mockResolvedValue({ periods: [{ id: "calc", monthStart: "2026-09-01", status: "stale", inputHash: "saved",
     inputWatermark: "sources=1;movements=1;month=2026-09-01", components: [
       { component: "ips_held_owner_cash", openingAmount: "100.00", closingAmount: "200.00" }] }],
     sources: [{ eventDate: "2026-09-02", sourceType: "owner_contribution", movements }],
     queue: [{ allocationState: "pending" }] });
   const [row] = await readStatementReports([scope]);
   expect(row.failed).toBe(false);
   expect(row.task?.title).toBe("Review unassigned transactions");
   expect(query.lte).toHaveBeenCalledWith("created_at", cutoff);
   if (complete) {
     expect(row.statement).toMatchObject({ stale: true, published: false, artifacts: [],
       cash: { openingCents: 10000, closingCents: 20000 } });
     expect(row.statement?.cash.transactions).toHaveLength(1);
   } else expect(row.statement).toBeNull();
 });
 it("rejects an oversized batch before any reads",async()=>{await expect(readStatementReports(Array(13).fill(scope))).rejects.toThrow("at most twelve");expect(mocks.close).not.toHaveBeenCalled();});
 it("preserves known unit attribution on a reconciled draft",async()=>{mocks.balance.mockResolvedValue({periods:[{monthStart:"2026-09-01",status:"ready",components:[{component:"ips_held_owner_cash",openingAmount:"100.00",closingAmount:"200.00"}]}],sources:[{unitLabel:"Unit 101",eventDate:"2026-09-02",sourceType:"owner_contribution",movements:[{id:"movement",component:"ips_held_owner_cash",signedAmount:"100.00"}]}]});const result=await readStatementReport(scope);expect(result?.unitLabels?.[1]).toBe("Unit 101");expect(result?.cash.closingCents).toBe(20000);});
 it("keeps the report disabled outside Pilot",async()=>{mocks.context.mockResolvedValue({organizationId:"org",organizationSlug:"live"});await expect(readStatementReport(scope)).rejects.toThrow("not enabled");expect(mocks.close).not.toHaveBeenCalled();});
 it("rejects malformed scopes before reading statement data",async()=>{await expect(readStatementReport({...scope,month:"2026-19"})).rejects.toThrow();expect(mocks.close).not.toHaveBeenCalled();});
 it("does not render blocked balances as draft statements",async()=>{mocks.balance.mockResolvedValue({periods:[{monthStart:"2026-09-01",status:"blocked"}]});expect(await readStatementReport(scope)).toBeNull();});
 it.each(["pending", "blocked"])("requires preparation when a ready period still has %s sources", async allocationState => {
   mocks.balance.mockResolvedValue({
     periods: [{ monthStart: "2026-09-01", status: "ready", components: [{ component: "ips_held_owner_cash", openingAmount: "0.00", closingAmount: "0.00" }] }],
     sources: [], queue: [{ allocationState, allocationSetId: null }],
   });
   expect(await readStatementReport(scope)).toBeNull();
 });
 it("rejects a publication returned for another owner",async()=>{mocks.close.mockResolvedValue({publications:[{id:"published",revisionNumber:1,supersededByPublicationId:null}],series:null});mocks.publication.mockResolvedValue({organizationId:"org",ownerPersonId:"other",propertyId:scope.propertyId,monthStart:"2026-09-01"});await expect(readStatementReport(scope)).rejects.toThrow("Statement scope mismatch");expect(mocks.balance).not.toHaveBeenCalled();});
 it("fails closed when draft cash does not reconcile",async()=>{mocks.balance.mockResolvedValue({periods:[{monthStart:"2026-09-01",status:"ready",components:[{component:"ips_held_owner_cash",openingAmount:"100.00",closingAmount:"200.00"}]}],sources:[]});await expect(readStatementReport(scope)).rejects.toThrow("do not reconcile");});
 it("does not read financial sources when the read context is frozen or outside the reporting period",async()=>{
   mocks.readContext.mockRejectedValue(new Error("Financial reporting is unavailable"));
   await expect(readStatementReport(scope)).rejects.toThrow("Financial reporting is unavailable");
   expect(mocks.readContext).toHaveBeenCalledWith("org",expect.any(Function),"2026-09-01");
   expect(mocks.close).not.toHaveBeenCalled();
   expect(mocks.balance).not.toHaveBeenCalled();
 });
 it("does not return an empty result when the context changes during its read",async()=>{
   mocks.balance.mockResolvedValue({periods:[]});
   mocks.readContext.mockImplementation(async (_organizationId:string,read:()=>Promise<unknown>)=>{await read();throw new Error("Financial data changed");});
   await expect(readStatementReport(scope)).rejects.toThrow("Financial data changed");
   expect(mocks.balance).toHaveBeenCalledOnce();
 });
 it("rejects the complete batch if the context changes between account groups",async()=>{
   mocks.balance.mockResolvedValue({periods:[]});
   mocks.readContext.mockImplementation(async (_organizationId:string,read:()=>Promise<unknown>,periodStart?:string)=>{
     const result=await read();
     if (!periodStart) throw new Error("Financial data changed during batch");
     return result;
   });
   await expect(readStatementReports(Array(4).fill(scope))).rejects.toThrow("Financial data changed during batch");
   expect(mocks.balance).toHaveBeenCalledTimes(4);
   expect(mocks.readContext).toHaveBeenCalledWith("org",expect.any(Function));
 });
});


