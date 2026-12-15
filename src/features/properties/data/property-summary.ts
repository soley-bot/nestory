import type { CurrencyCode, MoneyDisplayValue } from "@/lib/money/format";
import { formatMoneyTotalsDisplay } from "@/lib/money/totals";
import type {
  PropertyBadgeTone,
  PropertyFormValues,
  PropertyStatusValue,
} from "@/features/properties/property.types";
import {
  normalizePropertyRentalStructure,
  type PropertyRentalStructure,
} from "@/features/properties/property-rental-structure";

export type PropertyRecord = {
  address: string | null;
  acquisition_date?: string | null;
  archived_at?: string | null;
  code: string;
  edit_version?: string;
  id: string;
  name: string;
  notes?: string | null;
  owner: string | null;
  property_type: string;
  registered_date?: string | null;
  rental_structure?: string;
  status: string;
};

export type PropertyUnitRecord = {
  status: string;
};

export type PropertyLedgerRecord = {
  amount: number | null;
  currency: CurrencyCode | null;
  direction: string | null;
};

export type PropertySummary = {
  financialGeneration?: number;
  address: string;
  code: string;
  currentLeaseCount: number;
  currentLeaseUnitCount: number;
  editVersion?: string;
  formValues: PropertyFormValues;
  hasActiveOwnerLink: boolean;
  id: string;
  isArchived: boolean;
  name: string;
  netIncome: MoneyDisplayValue;
  netIncomeUsd: number;
  occupiedUnits: number;
  owner: string;
  rentalStructure: PropertyRentalStructure;
  status: string;
  statusTone: PropertyBadgeTone;
  thumbnailUrl?: string;
  type: string;
  unitSummary: string;
  units: number;
  unitsWithoutCurrentLease: number;
};

export type ActivePropertyOwnerLink = {
  label: string;
  ownershipPercent?: string;
  personId: string;
  startedOn?: string;
};

export function buildPropertySummary({
  activeOwner,
  currentLeaseCount,
  currentLeaseUnitCount,
  ledgerEntries,
  property,
  units,
  hasActiveOwnerLink = false,
  thumbnailUrl,
}: {
  activeOwner?: ActivePropertyOwnerLink | null;
  currentLeaseCount?: number;
  currentLeaseUnitCount?: number;
  hasActiveOwnerLink?: boolean;
  ledgerEntries: PropertyLedgerRecord[];
  property: PropertyRecord;
  thumbnailUrl?: string;
  units: PropertyUnitRecord[];
}): PropertySummary {
  const status = normalizePropertyStatus(property.status);
  const netIncomeUsd = calculateNetIncomeUsd(ledgerEntries);
  const occupiedUnits = Math.min(
    units.length,
    currentLeaseUnitCount ??
      units.filter((unit) => unit.status === "occupied").length,
  );
  const resolvedCurrentLeaseUnitCount = Math.min(
    units.length,
    currentLeaseUnitCount ?? occupiedUnits,
  );
  const resolvedCurrentLeaseCount =
    currentLeaseCount ?? currentLeaseUnitCount ?? occupiedUnits;

  return {
    address: property.address ?? "No address recorded",
    id: property.id,
    code: property.code,
    currentLeaseCount: resolvedCurrentLeaseCount,
    currentLeaseUnitCount: resolvedCurrentLeaseUnitCount,
    editVersion: property.edit_version,
    formValues: {
      acquisitionDate: property.acquisition_date ?? "",
      address: property.address ?? "",
      code: property.code,
      name: property.name,
      notes: property.notes ?? "",
      owner: property.owner ?? "",
      ownerPersonId: activeOwner?.personId ?? "",
      ownerStartedOn: activeOwner?.startedOn ?? "",
      ownershipPercent: activeOwner?.ownershipPercent ?? "",
      propertyType: property.property_type,
      registeredDate: property.registered_date ?? "",
      status,
    },
    hasActiveOwnerLink: hasActiveOwnerLink || Boolean(activeOwner),
    isArchived: Boolean(property.archived_at),
    name: property.name,
    netIncome: formatMoneyTotalsDisplay(ledgerEntries),
    netIncomeUsd,
    occupiedUnits,
    owner: activeOwner?.label ?? property.owner ?? "Unassigned",
    rentalStructure: normalizePropertyRentalStructure(
      property.rental_structure,
      units.length,
    ),
    status: formatPropertyStatus(property.status),
    statusTone: getPropertyStatusTone(status),
    thumbnailUrl,
    type: property.property_type.replace(/^(Serviced|Renovated) Apartment$/, "$1 apartment"),
    unitSummary:
      units.length === 0 ? "Property-only" : `${occupiedUnits}/${units.length} occupied`,
    units: units.length,
    unitsWithoutCurrentLease: Math.max(
      0,
      units.length - resolvedCurrentLeaseUnitCount,
    ),
  };
}

export function normalizePropertyStatus(status: string): PropertyStatusValue {
  const normalized = status.trim().toLowerCase().replace(/[-\s]+/g, "_");

  if (normalized === "under_renovation" || normalized === "renovation") {
    return "under_renovation";
  }

  if (normalized === "inactive") {
    return "inactive";
  }

  return "active";
}

export function formatPropertyStatus(status: string) {
  const normalized = status.trim().toLowerCase().replace(/[_-]+/g, " ");

  if (normalized === "active") {
    return "Active";
  }

  if (normalized === "archived") {
    return "Archived";
  }

  if (normalized === "under renovation" || normalized === "renovation") {
    return "Under Renovation";
  }

  if (normalized === "inactive") {
    return "Inactive";
  }

  return normalized
    .split(" ")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function getPropertyStatusTone(status: PropertyStatusValue): PropertyBadgeTone {
  if (status === "active") {
    return "success";
  }

  if (status === "under_renovation") {
    return "warning";
  }

  return "neutral";
}

function calculateNetIncomeUsd(ledgerEntries: PropertyLedgerRecord[]) {
  return ledgerEntries.reduce((total, entry) => {
    if (entry.amount === null) {
      return total;
    }

    const signedAmount = entry.direction === "expense" ? -entry.amount : entry.amount;

    return total + signedAmount;
  }, 0);
}
