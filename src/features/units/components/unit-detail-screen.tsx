"use client";

import Link from "next/link";
import { FinancialReportBoundary } from "@/lib/finance/financial-write-provider";
import { useEffect, useRef, useState } from "react";
import { Archive, History, MoreHorizontal, Pencil, RotateCcw } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Modal } from "@/components/ui/modal";
import { SideDrawer } from "@/components/ui/side-drawer";
import { DocumentForm } from "@/features/documents/components/document-screen";
import { LeaseForm } from "@/features/leases/components/lease-form";
import { MaintenanceForm } from "@/features/maintenance/components/maintenance-screen";
import {
  ArchiveUnitPanel,
  RestoreUnitPanel,
} from "@/features/units/components/unit-drawer-panels";
import { UnitDetailView } from "@/features/units/components/unit-detail-view";
import { UnitForm } from "@/features/units/components/unit-form";
import { UnitFormOptions } from "@/features/units/components/unit-form-options";
import {
  UnitLeaseDetailsPanel,
  UnitLedgerEntryPanel,
  UnitMaintenanceCasePanel,
} from "@/features/units/components/unit-related-record-panels";
import type { UnitRecordSection } from "@/features/units/unit-detail-route";
import type { UnitDetail } from "@/features/units/unit.types";
import { formatPropertyOptionLabel } from "@/lib/entity-option-labels";
import { buildHref } from "@/lib/url/href";
import { removeQueryParam } from "@/lib/url/remove-query-param";
import { formatDate } from "@/lib/dates/format";
import { formatUnitLeaseReadiness, formatUnitOperationalReadiness } from "@/features/units/data/unit-summary";

type DrawerState =
  | { mode: "edit"; unit: UnitDetail }
  | { mode: "create-document"; unit: UnitDetail }
  | { mode: "create-maintenance"; unit: UnitDetail }
  | { mode: "create-lease"; unit: UnitDetail }
  | { mode: "lease-detail"; unit: UnitDetail }
  | { entry: UnitDetail["recentLedgerEntries"][number]; mode: "ledger-detail" }
  | {
      maintenanceCase: UnitDetail["recentMaintenanceCases"][number];
      mode: "maintenance-detail";
    };

type ConfirmationState = {
  mode: "archive" | "restore";
  unit: UnitDetail;
};

type UnitDetailScreenProps = {
  tenantPersonId?: string;
  activeSection: UnitRecordSection;
  canArchive: boolean;
  canCreateLease: boolean;
  canCreateMaintenanceCase: boolean;
  canRecordDepositReceipt: boolean;
  canStartLease?: boolean;
  /** The page was opened from "Add lease": show the lease form straight away. */
  openLeaseForm?: boolean;
  canWrite: boolean;
  sourceTaskId?: string;
  unit: UnitDetail;
};

export function UnitDetailScreen(props: UnitDetailScreenProps) {
  const { tenantPersonId, unit } = props;
  return (
    <FinancialReportBoundary expectedGeneration={unit.financialGeneration} fallback={
      <>
        <PageHeader title={`Unit ${unit.unitNumber}`} description={`${unit.propertyCode} / ${unit.propertyName}`} breadcrumb={
          <PageBreadcrumb current={`Unit ${unit.unitNumber}`} items={[
            { href: "/units", label: "Units" },
            { href: buildHref(`/properties/${unit.propertyId}`, { tenantPersonId }), label: `${unit.propertyCode} / ${unit.propertyName}` },
          ]} />
        } />
        <nav aria-label="Unit navigation" className="flex gap-4 px-4 py-3">
          {unit.hrefs.lease ? <Link href={unit.hrefs.lease}>Lease</Link> : null}
          <Link href={unit.hrefs.timeline}>View history</Link>
        </nav>
      </>
    }>
      <UnitDetailScreenContent {...props} />
    </FinancialReportBoundary>
  );
}

function UnitDetailScreenContent({
  tenantPersonId,
  activeSection,
  canArchive,
  canCreateLease,
  canCreateMaintenanceCase,
  canRecordDepositReceipt,
  canStartLease,
  canWrite,
  openLeaseForm = false,
  sourceTaskId,
  unit,
}: UnitDetailScreenProps) {
  const [drawer, setDrawer] = useState<DrawerState | null>(() =>
    openLeaseForm && canCreateLease && !unit.isArchived && unit.readiness.canStartLease
      ? { mode: "create-lease", unit }
      : null,
  );
  const [confirmation, setConfirmation] = useState<ConfirmationState | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const confirmationTriggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    // Reloading the page later should not open the form again.
    if (openLeaseForm) removeQueryParam("action");
  }, [openLeaseForm]);

  const closeConfirmation = () => {
    setConfirmation(null);
    window.requestAnimationFrame(() => confirmationTriggerRef.current?.focus());
  };

  return (
    <div className="lg:flex lg:flex-col">
      <PageHeader
        className="px-4 sm:px-6 2xl:px-8"
        actions={
          unit.isArchived ? canArchive ? (
            <Button
              ref={confirmationTriggerRef}
              onClick={() => {
                setStatusMessage(null);
                setConfirmation({ mode: "restore", unit });
              }}
              variant="default"
            >
              <RotateCcw size={15} />
              Restore
            </Button>
          ) : null : canWrite || canArchive ? (
            <>
              {canWrite ? (
                <Button
                  onClick={() => {
                    setStatusMessage(null);
                    setDrawer({ mode: "edit", unit });
                  }}
                >
                  <Pencil size={15} />
                  Edit
                </Button>
              ) : null}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    aria-label="More"
                    ref={confirmationTriggerRef}
                    variant="outline"
                  >
                    <MoreHorizontal size={16} />
                    More
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-44">
                  <DropdownMenuItem asChild>
                    <Link href={unit.hrefs.timeline} prefetch={false}>
                      <History size={15} />
                      View history
                    </Link>
                  </DropdownMenuItem>
                  {canArchive ? (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        onSelect={() => {
                          setStatusMessage(null);
                          setConfirmation({ mode: "archive", unit });
                        }}
                        variant="destructive"
                      >
                        <Archive size={15} />
                        Archive
                      </DropdownMenuItem>
                    </>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          ) : null
        }
        breadcrumb={
          <PageBreadcrumb
            current={`Unit ${unit.unitNumber}`}
            items={[
              { href: buildHref("/properties", { tenantPersonId }), label: "Properties" },
              {
                href: buildHref(`/properties/${unit.propertyId}`, { tenantPersonId }),
                label: `${unit.propertyCode} — ${unit.propertyName}`,
              },
            ]}
          />
        }
        context={
          <div className="flex items-center gap-2">
            <Badge tone={unit.readiness.operational === "available" ? "success" : "warning"}>
              {formatUnitOperationalReadiness(unit.readiness.operational)}
            </Badge>
            <Badge tone={unit.readiness.lease === "occupied" ? "success" : "neutral"}>
              {formatUnitLeaseReadiness(unit.readiness.lease)}
              {unit.activeLease ? ` · Lease ends ${formatDate(unit.activeLease.endDate)}` : ""}
            </Badge>
            {unit.isArchived ? <Badge tone="warning">Archived</Badge> : null}
          </div>
        }
        description={`${unit.propertyCode} / ${unit.propertyName}`}
        title={`Unit ${unit.unitNumber}`}
      />

      {tenantPersonId ? (
        <div className="mx-4 mt-4 rounded-md border border-accent/30 bg-accent/10 p-4 text-sm sm:mx-6">
          <p className="font-medium">Create a lease for this tenant in Unit {unit.unitNumber}</p>
          {canCreateLease && !unit.isArchived && unit.readiness.canStartLease ? (
            <Button className="mt-3" onClick={() => setDrawer({ mode: "create-lease", unit })}>Add lease</Button>
          ) : (
            <div className="mt-2 space-y-1">
              <p>{unit.isArchived ? "This unit is archived. Choose an active unit."
                : !canCreateLease ? "Only an admin or office staff with lease access can add the lease."
                : unit.activeLease ? "This unit already has a lease."
                : unit.draftLease ? "This unit has a draft lease. Open it to continue."
                : unit.readiness.operational === "maintenance" ? "This unit is under repair."
                : "This unit is inactive. Choose an active unit."}</p>
              {canCreateLease && !unit.isArchived && (unit.hrefs.lease || unit.draftLease) ? (
                <Link className="underline" href={unit.hrefs.lease ?? `/leases/${unit.draftLease?.id}`}>Open lease</Link>
              ) : null}
            </div>
          )}
        </div>
      ) : null}

      {statusMessage ? (
        <div className="px-4 pt-5 sm:px-6 lg:shrink-0 lg:px-6">
          <p
            className="rounded-md border border-border bg-muted px-3 py-2 text-sm"
            role="status"
          >
            {statusMessage}
          </p>
        </div>
      ) : null}

      <UnitDetailView
        tenantPersonId={tenantPersonId}
        canArchiveFiles={canArchive}
        canWriteFiles={canWrite}
        initialSection={activeSection}
        key={`${unit.id}:${activeSection}`}
        onAddDocument={canWrite ? () => {
          setStatusMessage(null);
          setDrawer({ mode: "create-document", unit });
        } : undefined}
        onCreateLease={canCreateLease && !unit.isArchived ? () => {
          setStatusMessage(null);
          setDrawer({ mode: "create-lease", unit });
        } : undefined}
        onNewMaintenanceCase={canCreateMaintenanceCase && !unit.isArchived ? () => {
          setStatusMessage(null);
          setDrawer({ mode: "create-maintenance", unit });
        } : undefined}
        onOpenLease={() => {
          setStatusMessage(null);
          setDrawer({ mode: "lease-detail", unit });
        }}
        onOpenLedgerEntry={(entry) => {
          setStatusMessage(null);
          setDrawer({ entry, mode: "ledger-detail" });
        }}
        onOpenMaintenanceCase={(maintenanceCase) => {
          setStatusMessage(null);
          setDrawer({ maintenanceCase, mode: "maintenance-detail" });
        }}
        sourceTaskId={sourceTaskId}
        unit={unit}
      />

      {drawer?.mode === "edit" ? (
        <SideDrawer onClose={() => setDrawer(null)} open title="Edit unit">
          <UnitForm
            key={`edit-${drawer.unit.id}`}
            mode="edit"
            onClose={() => setDrawer(null)}
            onSuccess={setStatusMessage}
            properties={[toCurrentPropertyOption(drawer.unit)]}
            unit={drawer.unit}
          />
        </SideDrawer>
      ) : drawer ? (
        <SideDrawer
          onClose={() => setDrawer(null)}
          open
          title={getUnitDrawerTitle(drawer)}
        >
          {drawer.mode === "create-document" ? (
            <DocumentForm
              fixedPropertyId={drawer.unit.propertyId}
              fixedUnitId={drawer.unit.id}
              initialValues={{
                category: "Unit record",
                propertyId: drawer.unit.propertyId,
                unitId: drawer.unit.id,
              }}
              mode="create"
              onClose={() => setDrawer(null)}
              onSuccess={setStatusMessage}
              properties={[toCurrentPropertyOption(drawer.unit)]}
              units={[
                {
                  id: drawer.unit.id,
                  label: `Unit ${drawer.unit.unitNumber}`,
                  propertyId: drawer.unit.propertyId,
                },
              ]}
            />
          ) : drawer.mode === "create-lease" ? (
            <UnitFormOptions
              key={`lease:${drawer.unit.id}:${drawer.unit.propertyId}`}
              mode="lease"
              propertyId={drawer.unit.propertyId}
              unitId={drawer.unit.id}
            >
              {(options) => (
                <LeaseForm
                  initialValues={tenantPersonId ? { tenantPersonId } : undefined}
                  returnTo={`/units/${unit.id}?section=${activeSection}`}
                  billingFormConfig={options.billingFormConfig}
                  canRecordDepositReceipt={canRecordDepositReceipt}
                  canStart={canStartLease}
                  createContext={{
                    propertyId: drawer.unit.propertyId,
                    propertyLabel: drawer.unit.propertyName,
                    unitId: drawer.unit.id,
                    unitLabel: `Unit ${drawer.unit.unitNumber}`,
                  }}
                  onClose={() => setDrawer(null)}
                  onSuccess={setStatusMessage}
                  properties={[
                    {
                      id: drawer.unit.propertyId,
                      label: drawer.unit.propertyName,
                    },
                  ]}
                  tenants={options.tenants}
                  units={[
                    {
                      id: drawer.unit.id,
                      label: `Unit ${drawer.unit.unitNumber}`,
                      propertyId: drawer.unit.propertyId,
                    },
                  ]}
                />
              )}
            </UnitFormOptions>
          ) : drawer.mode === "create-maintenance" ? (
            <UnitFormOptions
              key={`maintenance:${drawer.unit.id}:${drawer.unit.propertyId}`}
              mode="maintenance"
              propertyId={drawer.unit.propertyId}
              unitId={drawer.unit.id}
            >
              {(options) => (
                <MaintenanceForm
                  actor={options.actor}
                  branches={options.branches}
                  canRecordActualCost={options.canRecordActualCost}
                  initialValues={{
                    propertyId: drawer.unit.propertyId,
                    unitId: drawer.unit.id,
                  }}
                  mode="create"
                  onClose={() => setDrawer(null)}
                  onSuccess={setStatusMessage}
                  properties={options.properties}
                  staff={options.staff}
                  units={options.units}
                  vendors={options.vendors}
                />
              )}
            </UnitFormOptions>
          ) : drawer.mode === "lease-detail" ? (
            drawer.unit.activeLease && drawer.unit.hrefs.lease ? (
              <UnitLeaseDetailsPanel
                fullRecordHref={drawer.unit.hrefs.lease}
                lease={drawer.unit.activeLease}
                people={drawer.unit.tenantLinks}
              />
            ) : (
              <div className="space-y-2 p-5">
                <h3 className="font-semibold text-foreground">No current lease</h3>
                <p className="text-sm text-muted-foreground">
                  This unit does not have an active lease to preview. Close this drawer and
                  create a lease from the Lease section.
                </p>
              </div>
            )
          ) : drawer.mode === "ledger-detail" ? (
            <UnitLedgerEntryPanel entry={drawer.entry} />
          ) : drawer.mode === "maintenance-detail" ? (
            <UnitMaintenanceCasePanel maintenanceCase={drawer.maintenanceCase} />
          ) : null}
        </SideDrawer>
      ) : null}

      {confirmation ? (
        <Modal
          onClose={closeConfirmation}
          open
          size="compact"
          title={`${confirmation.mode === "archive" ? "Archive" : "Restore"} Unit ${confirmation.unit.unitNumber}?`}
        >
          {confirmation.mode === "archive" ? (
            <ArchiveUnitPanel
              onClose={closeConfirmation}
              onSuccess={setStatusMessage}
              presentation="modal"
              unit={confirmation.unit}
            />
          ) : (
            <RestoreUnitPanel
              onClose={closeConfirmation}
              onSuccess={setStatusMessage}
              presentation="modal"
              unit={confirmation.unit}
            />
          )}
        </Modal>
      ) : null}
    </div>
  );
}

function toCurrentPropertyOption(unit: UnitDetail) {
  return {
    id: unit.propertyId,
    label: formatPropertyOptionLabel({
      code: unit.propertyCode,
      name: unit.propertyName,
    }),
  };
}

function getUnitDrawerTitle(drawer: Exclude<DrawerState, { mode: "edit" }>) {
  if (drawer.mode === "create-document") {
    return "Upload document";
  }

  if (drawer.mode === "create-maintenance") {
    return "New repair job";
  }

  if (drawer.mode === "create-lease") {
    return "Add lease";
  }

  if (drawer.mode === "lease-detail") {
    return "Lease details";
  }

  if (drawer.mode === "ledger-detail") {
    return "Ledger entry";
  }

  return "Repair job";
}
