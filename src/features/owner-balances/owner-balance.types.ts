export const OWNER_BALANCE_COMPONENTS = [
  "ips_held_owner_cash",
  "owner_due_to_ips",
  "ips_due_to_owner",
  "security_deposit_custody",
] as const;

export type OwnerBalanceComponent = (typeof OWNER_BALANCE_COMPONENTS)[number];

export function ownerComponentLabel(
  component: OwnerBalanceComponent,
  organizationName: string,
) {
  if (component === "ips_held_owner_cash") {
    return `Owner funds held by ${organizationName}`;
  }
  if (component === "owner_due_to_ips") {
    return `Owner owes ${organizationName}`;
  }
  if (component === "ips_due_to_owner") {
    return `${organizationName} owes owner`;
  }
  return "Security deposits held";
}

declare const canonicalOwnerBalanceAmount: unique symbol;
export type CanonicalOwnerBalanceAmount = string & {
  readonly [canonicalOwnerBalanceAmount]: true;
};

export type OwnerOpeningRequestStatus = "submitted" | "approved" | "rejected";
export type OwnerOpeningRequestKind = "initial" | "correction";
export type OwnerOpeningEntryKind =
  | "opening"
  | "correction_reversal"
  | "correction_replacement";

export type OwnerBalanceActionErrorCode =
  | "validation"
  | "authentication"
  | "authorization"
  | "financial_month_locked"
  | "ownership_roster"
  | "evidence"
  | "stale_target"
  | "idempotency_conflict"
  | "not_found"
  | "unexpected_response"
  | "database";

export type OwnerBalanceActionState =
  | {
      status: "success";
      message: string;
      requestId: string;
      entryIds: string[];
    }
  | {
      status: "error";
      message: string;
      errorCode: OwnerBalanceActionErrorCode;
    };

export type OwnerOpeningEvidence = {
  id: string;
  fileName: string;
  storagePath: string;
  category: string;
  contentSha256: string | null;
  archivedAt: string | null;
  hashMatchesRequest: boolean;
};

export type OwnerOpeningRequestRecord = {
  id: string;
  requestKind: OwnerOpeningRequestKind;
  status: OwnerOpeningRequestStatus;
  proposedAmount: CanonicalOwnerBalanceAmount;
  reason: string;
  sourceReference: string | null;
  evidenceSha256: string;
  evidence: OwnerOpeningEvidence | null;
  correctionOfEntryId: string | null;
  resubmissionOfRequestId: string | null;
  propertyOwnerId: string;
  ownershipPercentSnapshot: string;
  ownershipRosterHash: string;
  payloadHash: string;
  submittedBy: string;
  submittedAt: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewReason: string | null;
  createdAt: string;
};

export type OwnerOpeningEntryRecord = {
  id: string;
  requestId: string;
  entryKind: OwnerOpeningEntryKind;
  signedAmount: CanonicalOwnerBalanceAmount;
  reversalOfEntryId: string | null;
  propertyOwnerId: string;
  ownershipPercentSnapshot: string;
  ownershipRosterHash: string;
  createdBy: string;
  createdAt: string;
};

export type OwnerOpeningAuthority =
  | { state: "unknown" }
  | {
      state: "known";
      amount: CanonicalOwnerBalanceAmount;
      knownZero: boolean;
      entryCount: number;
      latestEntryAt: string;
    };

export type OwnerOpeningComponentRecord = {
  component: OwnerBalanceComponent;
  authority: OwnerOpeningAuthority;
  currentAuthorityEntryId: string | null;
  requests: OwnerOpeningRequestRecord[];
  entries: OwnerOpeningEntryRecord[];
};

export type OwnerOpeningAuthorityGroup = {
  organizationId: string;
  propertyId: string;
  ownerPersonId: string;
  currency: string;
  effectiveDate: string;
  rosterState: "ready" | "blocked";
  components: OwnerOpeningComponentRecord[];
};

export type OwnerRosterReadinessRecord = {
  organizationId: string;
  propertyId: string;
  boundaryDate: string;
  nextBoundaryDate: string | null;
  issueCode: string;
  activeOwnerCount: number;
  ownershipPercentTotal: string;
  ownershipRosterHash: string | null;
  propertyOwnerIds: string[];
  canonicalRoster: unknown;
  setupPath: string;
};

export type OpeningBalanceAuthorityData = {
  financialGeneration?: number;
  effectiveDate: string;
  groups: OwnerOpeningAuthorityGroup[];
  readiness: OwnerRosterReadinessRecord[];
};

export type OwnerBalancePeriodStatus = "blocked" | "closed" | "ready" | "stale";

export type OwnerBalancePeriodComponentRecord = {
  component: OwnerBalanceComponent;
  openingAmount: CanonicalOwnerBalanceAmount;
  movementAmount: CanonicalOwnerBalanceAmount;
  closingAmount: CanonicalOwnerBalanceAmount;
};

export type OwnerBalancePeriodRecord = {
  id: string;
  monthStart: string;
  status: OwnerBalancePeriodStatus;
  components: OwnerBalancePeriodComponentRecord[];
  availableWithdrawal: CanonicalOwnerBalanceAmount | null;
  inputWatermark: string | null;
  inputHash: string | null;
  blockedReasonCode: string | null;
  blockedReasonDetail: unknown;
};

export type OwnerEventAllocationQueueRecord = {
  sourceType: string;
  sourceId: string;
  sourceLineId: string;
  eventDate: string;
  grossSignedAmount: CanonicalOwnerBalanceAmount;
  allocationState: string;
  remediationCode: string | null;
  remediationDetail: unknown;
  allocationSetId: string | null;
};

export type OwnerBalanceSourceMovementRecord = {
  id: string;
  component: OwnerBalanceComponent;
  signedAmount: CanonicalOwnerBalanceAmount;
  reversalOfMovementId: string | null;
};

export type OwnerBalanceAdjustmentDetail = {
  reason: string;
  /** Set on the opposite line that removed an adjustment. */
  removesAdjustment: boolean;
  /** True once this adjustment was removed or edited. */
  removed: boolean;
};

export type OwnerBalanceSourceRecord = {
  adjustment?: OwnerBalanceAdjustmentDetail;
  unitId?: string | null;
  unitLabel?: string;
  allocationSetId: string;
  eventDate: string;
  sourceType: string;
  sourceId: string;
  sourceLineId: string;
  grossSignedAmount: CanonicalOwnerBalanceAmount;
  sourceFingerprint: string;
  allocationBasis: string;
  allocatedGrossSignedAmount: CanonicalOwnerBalanceAmount;
  ownershipPercentSnapshot: string;
  ownershipRosterHash: string;
  reversalOfAllocationSetId: string | null;
  movements: OwnerBalanceSourceMovementRecord[];
};

export type OwnerBalanceOption = {
  id: string;
  label: string;
  propertyIds?: string[];
};

/** Pilot's statement balance is distinct from the cash that may be paid out. */
export type OwnerNetBalance = {
  amount: string;
  postedDue: string;
  pendingCharges: string;
  pendingCount: number;
};

export type OwnerWithdrawalCapacity = {
  ownerBalance?: OwnerNetBalance;
  asOfDate: string;
  authoritativeHeldCash: CanonicalOwnerBalanceAmount;
  availableWithdrawal: CanonicalOwnerBalanceAmount | null;
  committedReserved: CanonicalOwnerBalanceAmount;
  periodStatus: string | null;
  status: string;
};

export type OwnerAccountRegisterRecord = {
  ownerBalance?: OwnerNetBalance;
  availableAmount: CanonicalOwnerBalanceAmount | null;
  issueCodes: string[];
  issueCount: number;
  lastActivityDate: string;
  lastActivityDetail?: string | null;
  ownerLabel: string;
  ownerPersonId: string;
  periodStatus: OwnerBalancePeriodStatus | null;
  propertyId: string;
  propertyLabel: string;
  remediationPath: string | null;
  /** The units of the property, in unit order. Empty for a whole-property rental. */
  unitLabel: string;
  withdrawalStatus: string;
};

export type OwnerBalanceData = {
  financialGeneration?: number;
  ownerInvoicePayments?: { id: string; eventDate: string; amount: CanonicalOwnerBalanceAmount; reference: string }[];
  ownerDistributions?: { id: string; eventDate: string; amount: CanonicalOwnerBalanceAmount; reference: string }[];
  unitOptions?: {id: string; propertyId: string; label: string}[];
  accountPage: number;
  accountPageCount: number;
  accountPageSize: number;
  accountTotal: number;
  accounts: OwnerAccountRegisterRecord[];
  periods: OwnerBalancePeriodRecord[];
  queue: OwnerEventAllocationQueueRecord[];
  sources: OwnerBalanceSourceRecord[];
  propertyOptions: OwnerBalanceOption[];
  ownerOptions: OwnerBalanceOption[];
  withdrawalCapacity: OwnerWithdrawalCapacity | null;
};
