"use client";

import { reportBlockedAttempt, useBlockedAction } from "@/lib/observability/blocked-attempt-client";
import Link from "next/link";
import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { ArrowRight, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DatePickerField } from "@/components/ui/date-picker-field";
import { FormSection } from "@/components/ui/form-section";
import { Modal } from "@/components/ui/modal";
import { NumberInput } from "@/components/ui/number-input";
import { RecordField, RecordForm } from "@/components/ui/record-form";
import { SelectControl } from "@/components/ui/select-control";
import { PersonForm } from "@/features/people/components/person-form";
import { PersonSelect } from "@/features/people/components/person-select";
import { LeaseBillingRuleFields } from "@/features/leases/components/lease-billing-rule-fields";
import type { PersonRoleValue } from "@/features/people/people.types";
import {
  createLeaseAction,
  type LeaseActionState,
  updateLeaseAction,
} from "@/features/leases/actions";
import type {
  LeaseFormValues,
  LeaseBillingFormConfig,
  LeaseCreateContext,
  LeasePaymentFrequency,
  LeasePropertyOption,
  LeaseStatusValue,
  LeaseSummary,
  LeaseTenantOption,
  LeaseTermStatus,
  LeaseUnitOption,
} from "@/features/leases/lease.types";
import { buildLeaseRecordHref } from "@/features/leases/lease-detail-route";
import { useBusinessDate } from "@/lib/dates/business-date-provider";

const initialState: LeaseActionState = {};

const createLeaseSteps = [
  { label: "Tenant", step: 1 },
  { label: "Lease terms", step: 2 },
  { label: "Rent and deposit", step: 3 },
  { label: "Billing setup", step: 4 },
] as const;

const paymentFrequencyOptions: {
  label: string;
  value: LeasePaymentFrequency;
}[] = [
  { label: "Monthly", value: "monthly" },
  { label: "Quarterly", value: "quarterly" },
  { label: "Semi-annual", value: "semi_annual" },
  { label: "Annual", value: "annual" },
  { label: "One time", value: "one_time" },
];
type LeaseFormProps = {
  billingFormConfig?: LeaseBillingFormConfig;
  canRecordDepositReceipt?: boolean;
  canStart?: boolean;
  createContext?: LeaseCreateContext;
  initialValues?: LeaseFormInitialValues;
  initialStatus?: LeaseStatusValue;
  initialTermStatus?: LeaseTermStatus;
  lease?: LeaseSummary | null;
  mode?: "create" | "edit";
  onClose: () => void;
  onSuccess?: (message: string, leaseId?: string) => void;
  properties: LeasePropertyOption[];
  returnTo?: string;
  tenants: LeaseTenantOption[];
  units: LeaseUnitOption[];
};

type LeaseFormInitialValues = Partial<
  Pick<LeaseFormValues, "propertyId" | "tenantPersonId" | "unitId">
>;

type LeaseCreateStepError = {
  fieldName: string;
  message: string;
};

export function LeaseForm({
  billingFormConfig,
  canRecordDepositReceipt = false,
  canStart = false,
  createContext,
  initialValues,
  initialStatus,
  initialTermStatus,
  lease,
  mode = "create",
  onClose,
  onSuccess,
  returnTo,
  tenants,
}: LeaseFormProps) {
  const { getBusinessDateValue } = useBusinessDate();
  const isEditMode = mode === "edit";
  const [createStep, setCreateStep] = useState(1);
  const [furthestCreateStep, setFurthestCreateStep] = useState(1);
  const [createStepError, setCreateStepError] =
    useState<LeaseCreateStepError | null>(null);
  const validationFormRef = useRef<HTMLFormElement | null>(null);
  const submitLockedRef = useRef(false);
  const [state, action, pending] = useActionState(
    async (previousState: LeaseActionState, formData: FormData) => {
      try {
        const nextState = await (isEditMode
          ? updateLeaseAction(previousState, formData)
          : createLeaseAction(previousState, formData));

        if (!isEditMode && nextState.status === "error" && nextState.fieldErrors) {
          const errorStep = getCreateStepForFieldErrors(nextState.fieldErrors);
          if (errorStep !== null) {
            setCreateStep(errorStep);
            setFurthestCreateStep((current) => Math.max(current, errorStep));
          }
        }

        return nextState;
      } finally {
        submitLockedRef.current = false;
      }
    },
    initialState,
  );
  useBlockedAction("leases", state);
  const defaults = getLeaseDefaults(
    lease,
    initialValues,
    initialStatus,
    initialTermStatus,
  );
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const selectedPropertyId = createContext?.propertyId ?? defaults.propertyId;
  const [selectedPaymentFrequency, setSelectedPaymentFrequency] = useState(
    defaults.paymentFrequency,
  );
  const [selectedTenantId, setSelectedTenantId] = useState(
    defaults.tenantPersonId,
  );
  const selectedUnitId = createContext?.unitId ?? defaults.unitId;
  const [availableTenantOptions, setAvailableTenantOptions] = useState(tenants);
  const [leaseStartDate, setLeaseStartDate] = useState(defaults.leaseStartDate);
  const [leaseEndDate, setLeaseEndDate] = useState(defaults.leaseEndDate);
  const [monthlyRentAmount, setMonthlyRentAmount] = useState(
    defaults.monthlyRentAmount,
  );
  const [rentDueDay, setRentDueDay] = useState(defaults.rentDueDay);
  const [depositRequiredAmount, setDepositRequiredAmount] = useState(
    defaults.depositAmount,
  );
  const [depositReceived, setDepositReceived] = useState<"no" | "yes">("no");
  const [depositReceivedAmount, setDepositReceivedAmount] = useState(
    defaults.depositAmount,
  );
  const [depositReceivedAmountEdited, setDepositReceivedAmountEdited] =
    useState(false);
  const [editedMoveInDate, setEditedMoveInDate] = useState<string | null>(null);
  const moveInDate = editedMoveInDate ?? leaseStartDate;
  const [createTenantOpen, setCreateTenantOpen] = useState(false);
  const tenantOptions = ensureSelectedTenant(
    availableTenantOptions,
    selectedTenantId,
    defaults.tenantName,
  );
  const formUnitId = selectedUnitId ?? "";
  const startBlockedReason = getStartBlockedReason({
    canStart,
    leaseEndDate,
    leaseStartDate,
    moveInDate,
    today: getBusinessDateValue(),
  });
  const tenantRecipient = tenantOptions.find(
    (tenant) => tenant.id === selectedTenantId,
  );
  const billingDefaults =
    lease?.billingRules.find((rule) => rule.state === "current") ??
    lease?.billingRules[0] ??
    null;

  useEffect(() => {
    if (state.status === "success") {
      onSuccess?.(state.message ?? "Lease saved.", state.leaseId);
      if (isEditMode) {
        onClose();
      }
    }
  }, [
    isEditMode,
    onClose,
    onSuccess,
    state.leaseId,
    state.message,
    state.status,
  ]);

  useEffect(() => {
    if (!createStepError) return;

    const field = Array.from(
      validationFormRef.current?.querySelectorAll<HTMLElement>(
        "[data-record-field]",
      ) ?? [],
    ).find(
      (element) => element.dataset.recordField === createStepError.fieldName,
    );
    field
      ?.querySelector<HTMLElement>(
        "input:not([type='hidden']), textarea, select, button, [tabindex]:not([tabindex='-1'])",
      )
      ?.focus();
  }, [createStepError]);

  function handleTenantCreated(
    personId?: string,
    roles?: PersonRoleValue[],
    displayName?: string,
    partyType?: "company" | "individual",
  ) {
    if (!personId || !displayName || !partyType || !roles?.includes("tenant")) {
      return;
    }

    setAvailableTenantOptions((current) => [
      {
        archived: false,
        description: "Tenant",
        id: personId,
        label: displayName,
        partyType,
        roles: ["tenant"],
      },
      ...current.filter((option) => option.id !== personId),
    ]);
    setSelectedTenantId(personId);
    setCreateTenantOpen(false);
  }

  function handleCreateStepSave(form: HTMLFormElement, saveAs: "active" | "draft") {
    if (pending || submitLockedRef.current) {
      return;
    }

    if (createStep < createLeaseSteps.length) {
      handleCreateStepChange(form, createStep + 1);
      return;
    }

    if (!validateCreateStepRange(form, 1, createLeaseSteps.length)) return;

    const formData = new FormData(form);
    formData.set("status", saveAs);
    formData.set("termStatus", saveAs);
    // A draft has no confirmed move-in yet; the date is kept as the plan.
    formData.set("scheduledMoveInDate", moveInDate);
    formData.set("actualMoveInDate", saveAs === "active" ? moveInDate : "");
    submitLockedRef.current = true;
    startTransition(() => action(formData));
  }

  function validateCreateStepRange(
    form: HTMLFormElement,
    firstStep: number,
    lastStep: number,
  ) {
    const formData = new FormData(form);
    for (let step = firstStep; step <= lastStep; step += 1) {
      const error = getLeaseCreateStepError(step, formData);
      if (!error) continue;
      reportBlockedAttempt({ operation: "leases", reason: "invalid_field", stage: "validation" });

      validationFormRef.current = form;
      setCreateStep(step);
      setCreateStepError(error);
      return false;
    }
    return true;
  }

  function handleCreateStepChange(form: HTMLFormElement, nextStep: number) {
    if (pending || submitLockedRef.current) {
      return;
    }

    if (
      nextStep > createStep &&
      !validateCreateStepRange(form, createStep, nextStep - 1)
    ) return;

    setCreateStepError(null);
    setCreateStep(nextStep);
    setFurthestCreateStep((current) => Math.max(current, nextStep));
  }

  function clearCreateStepError() {
    setCreateStepError(null);
  }

  const moveInContext = !isEditMode && (createContext || tenantRecipient) ? (
    <div aria-label="Move-in context" className="border-b border-border/70 pb-3 text-sm">
      {createContext ? (
        <p className="font-medium text-foreground">
          <span>{createContext.propertyLabel}</span>
          <span aria-hidden> / </span>
          <span>{createContext.unitLabel ?? "Whole property"}</span>
        </p>
      ) : null}
      {tenantRecipient ? <p className="text-muted-foreground">Tenant: {tenantRecipient.label}</p> : null}
    </div>
  ) : null;

  if (!isEditMode && state.status === "success" && state.leaseId) {
    return (
      <RecordForm
        action={action}
        ariaLabel="Saved lease"
        hideSaveOnSuccess
        onCancel={onClose}
        onSave={() => undefined}
        pending={false}
        saveLabel="Save and start lease"
        state={state}
      >
        {moveInContext}
        <p className="text-sm text-muted-foreground">
          Rent and deposit details are on the lease.
        </p>
        <div className="flex flex-wrap gap-3 text-sm font-medium text-primary">
          <Link
            className="inline-flex min-h-8 items-center gap-1.5 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            href={buildLeaseRecordHref({ leaseId: state.leaseId, returnTo })}
            prefetch={false}
          >
            Open lease <ArrowRight aria-hidden size={14} className="inline" />
          </Link>
          <Link
            className="inline-flex min-h-8 items-center outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            href={buildLeaseRecordHref({ leaseId: state.leaseId, section: "rent", returnTo })}
            prefetch={false}
          >
            View rent and deposit
          </Link>
        </div>
      </RecordForm>
    );
  }

  return (
    <>
      <RecordForm
        action={action}
        ariaLabel={isEditMode ? "Edit draft form" : "Add lease form"}
        onCancel={onClose}
        onSave={isEditMode ? undefined : (form) => handleCreateStepSave(form, "active")}
        pending={pending}
        saveLabel={
          isEditMode
            ? "Save draft changes"
            : createStep < createLeaseSteps.length
              ? "Next"
              : "Save and start lease"
        }
        saveDisabledReason={!isEditMode && createStep === createLeaseSteps.length ? startBlockedReason : undefined}
        savingLabel={isEditMode ? "Saving draft" : "Saving lease"}
        secondarySave={!isEditMode && createStep === createLeaseSteps.length ? {
          label: "Save as draft",
          onSave: (form) => handleCreateStepSave(form, "draft"),
        } : undefined}
        hideSaveOnSuccess={!isEditMode}
        state={{
          ...state,
          fieldErrors: state.fieldErrors ? { ...state.fieldErrors } : undefined,
        }}
      >
        {isEditMode && lease ? (
          <input name="leaseId" type="hidden" value={lease.id} />
        ) : null}
        <input
          name="idempotencyKey"
          suppressHydrationWarning
          type="hidden"
          value={idempotencyKey}
        />

        {moveInContext}

        {!isEditMode ? (
          <nav aria-label="Add lease steps">
            <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {createLeaseSteps.map((item) => {
                const current = createStep === item.step;
                const available = item.step <= furthestCreateStep;

                return (
                  <li key={item.step}>
                    <button
                      aria-current={current ? "step" : undefined}
                      aria-label={`${item.step} ${item.label}`}
                      className={`w-full border-t-2 px-1 py-2 text-left text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring ${
                        current
                          ? "border-accent text-foreground"
                          : available
                            ? "border-border text-muted-foreground hover:text-foreground"
                            : "border-border/60 text-muted-foreground/55"
                      }`}
                      disabled={!available}
                      onClick={(event) => {
                        const form = event.currentTarget.form;
                        if (form) handleCreateStepChange(form, item.step);
                      }}
                      type="button"
                    >
                      <span className="mr-1 tabular-nums text-muted-foreground">
                        {String(item.step).padStart(2, "0")}
                      </span>
                      {item.label}
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>
        ) : null}

        {createStepError ? (
          <p
            className="rounded-md border border-border bg-muted px-3 py-2 text-sm"
            role="alert"
          >
            {createStepError.message}
          </p>
        ) : null}

        {isEditMode ? (
          <>
            <input
              name="tenantPersonId"
              type="hidden"
              value={selectedTenantId}
            />
            <input name="propertyId" type="hidden" value={selectedPropertyId} />
            <input name="unitId" type="hidden" value={formUnitId} />
            <input name="status" type="hidden" value={defaults.status} />
            <input
              name="termStatus"
              type="hidden"
              value={defaults.termStatus}
            />
          </>
        ) : (
          <>
            <input name="propertyId" type="hidden" value={selectedPropertyId} />
            <input name="unitId" type="hidden" value={formUnitId} />
            <input name="paymentFrequency" type="hidden" value="monthly" />
            <input name="scheduledMoveOutDate" type="hidden" value="" />
            <input name="actualMoveOutDate" type="hidden" value="" />
          </>
        )}

        {!isEditMode ? (
          <div
            hidden={createStep !== 1}
            onChangeCapture={clearCreateStepError}
            onInput={clearCreateStepError}
          >
            <FormSection title="Tenant">
              <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
                <RecordField
                  error={state.fieldErrors?.tenantPersonId?.[0]}
                  label="Tenant"
                  name="tenantPersonId"
                  required
                >
                  <PersonSelect
                    context="Lease tenant"
                    name="tenantPersonId"
                    onValueChange={setSelectedTenantId}
                    options={tenantOptions}
                    placeholder="Select tenant"
                    roles={["tenant"]}
                    value={selectedTenantId}
                  />
                </RecordField>
                <Button
                  className="w-full sm:w-auto"
                  onClick={() => setCreateTenantOpen(true)}
                  type="button"
                  variant="outline"
                >
                  <Plus aria-hidden size={15} />
                  New tenant
                </Button>
              </div>
            </FormSection>
          </div>
        ) : null}

        <div
          hidden={!isEditMode && createStep !== 2}
          onChangeCapture={clearCreateStepError}
          onInput={clearCreateStepError}
        >
          <FormSection
            title={isEditMode ? "Lease period" : "Lease terms"}
          >
            {!isEditMode ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <button
                  aria-pressed="true"
                  className="min-h-24 border border-accent bg-accent/5 px-4 py-3 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                  type="button"
                >
                  <span className="block font-medium text-foreground">
                    Fixed term
                  </span>
                  <span className="mt-1 block text-sm text-muted-foreground">
                    Start and end date
                  </span>
                </button>
                <div>
                  <button
                    className="min-h-24 w-full cursor-not-allowed border border-border bg-muted/25 px-4 py-3 text-left text-muted-foreground opacity-70"
                    disabled
                    type="button"
                  >
                    <span className="block font-medium">Month-to-month</span>
                    <span className="mt-1 block text-sm">No end date</span>
                  </button>
                  <p className="mt-1.5 text-xs text-muted-foreground">
                    Not supported yet
                  </p>
                </div>
              </div>
            ) : null}
            <div className="grid gap-4 sm:grid-cols-2">
              <RecordField
                label={isEditMode ? "Start date" : "Lease start date"}
                name="leaseStartDate"
                error={state.fieldErrors?.leaseStartDate?.[0]}
                required
              >
                <DatePickerField
                  ariaLabel="Lease start date"
                  defaultValue={defaults.leaseStartDate}
                  name="leaseStartDate"
                  onValueChange={setLeaseStartDate}
                  required
                />
              </RecordField>

              <RecordField
                error={state.fieldErrors?.leaseEndDate?.[0]}
                label={isEditMode ? "End date" : "Lease end date"}
                name="leaseEndDate"
                required
              >
                <DatePickerField
                  ariaLabel="Lease end date"
                  defaultValue={defaults.leaseEndDate}
                  minValue={leaseStartDate}
                  name="leaseEndDate"
                  onValueChange={setLeaseEndDate}
                  required
                />
              </RecordField>
            </div>

            {!isEditMode ? (
              <div className="sm:max-w-[calc(50%-0.5rem)]">
                <RecordField
                  error={state.fieldErrors?.actualMoveInDate?.[0]}
                  label="Move-in date"
                  name="moveInDate"
                >
                  <DatePickerField
                    ariaLabel="Move-in date"
                    defaultValue={moveInDate}
                    key={editedMoveInDate === null ? leaseStartDate : "edited"}
                    name="moveInDate"
                    onValueChange={setEditedMoveInDate}
                  />
                </RecordField>
                <p className="mt-1.5 text-xs text-muted-foreground">A past date is fine.</p>
              </div>
            ) : null}
          </FormSection>
        </div>

        <div
          hidden={!isEditMode && createStep !== 3}
          onChangeCapture={clearCreateStepError}
          onInput={clearCreateStepError}
        >
          <FormSection
            title="Rent and deposit"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <RecordField
                label={isEditMode ? "Rent amount" : "Monthly rent"}
                name="monthlyRentAmount"
                error={state.fieldErrors?.monthlyRentAmount?.[0]}
                required
              >
                <NumberInput
                  min="0.01"
                  name="monthlyRentAmount"
                  onChange={(event) =>
                    setMonthlyRentAmount(event.currentTarget.value)
                  }
                  placeholder="0.00"
                  required
                  step="0.01"
                  value={monthlyRentAmount}
                />
              </RecordField>

              <RecordField
                error={state.fieldErrors?.rentDueDay?.[0]}
                label={isEditMode ? "Rent due day" : "Due each month on"}
                name="rentDueDay"
                required
              >
                <NumberInput
                  max="31"
                  min="1"
                  name="rentDueDay"
                  onChange={(event) => setRentDueDay(event.currentTarget.value)}
                  placeholder="1-31"
                  required
                  step="1"
                  value={rentDueDay}
                />
              </RecordField>
            </div>

            {isEditMode ? (
              <div className="max-w-sm">
                <RecordField
                  error={state.fieldErrors?.paymentFrequency?.[0]}
                  label="Payment frequency"
                  name="paymentFrequency"
                  required
                >
                  <SelectControl
                    ariaLabel="Payment frequency"
                    name="paymentFrequency"
                    onValueChange={(value) =>
                      setSelectedPaymentFrequency(
                        value as LeasePaymentFrequency,
                      )
                    }
                    options={[
                      { label: "Choose frequency", value: "" },
                      ...paymentFrequencyOptions,
                    ]}
                    required
                    value={selectedPaymentFrequency}
                  />
                </RecordField>
              </div>
            ) : null}

            <RecordField
              error={state.fieldErrors?.depositAmount?.[0]}
              label={isEditMode ? "Security deposit" : "Deposit required"}
              name="depositAmount"
            >
              <NumberInput
                min="0"
                name="depositAmount"
                onChange={(event) => {
                  const nextAmount = event.currentTarget.value;
                  setDepositRequiredAmount(nextAmount);
                  if (!depositReceivedAmountEdited) {
                    setDepositReceivedAmount(nextAmount);
                  }
                }}
                placeholder="0.00"
                step="0.01"
                value={depositRequiredAmount}
              />
            </RecordField>

            {!isEditMode && canRecordDepositReceipt ? (
              <div className="grid gap-4 border-t border-border/70 pt-4 sm:grid-cols-2">
                <RecordField
                  error={state.fieldErrors?.depositReceived?.[0]}
                  label="Deposit received?"
                  name="depositReceived"
                >
                  <SelectControl
                    ariaLabel="Deposit received?"
                    name="depositReceived"
                    onValueChange={(value) => {
                      const nextValue = value as "no" | "yes";
                      setDepositReceived(nextValue);
                      if (nextValue === "yes" && !depositReceivedAmountEdited) {
                        setDepositReceivedAmount(depositRequiredAmount);
                      }
                    }}
                    options={[
                      { label: "No, still pending", value: "no" },
                      { label: "Yes, received", value: "yes" },
                    ]}
                    value={depositReceived}
                  />
                </RecordField>

                {depositReceived === "yes" ? (
                  <>
                    <RecordField
                      error={state.fieldErrors?.depositReceivedAmount?.[0]}
                      label="Received amount"
                      name="depositReceivedAmount"
                      required
                    >
                      <NumberInput
                        min="0.01"
                        name="depositReceivedAmount"
                        onChange={(event) => {
                          setDepositReceivedAmount(event.currentTarget.value);
                          setDepositReceivedAmountEdited(true);
                        }}
                        required
                        step="0.01"
                        value={depositReceivedAmount}
                      />
                    </RecordField>
                    <RecordField
                      error={state.fieldErrors?.depositReceivedOn?.[0]}
                      label="Received on"
                      name="depositReceivedOn"
                      required
                    >
                      <DatePickerField
                        ariaLabel="Received on"
                        defaultValue={getBusinessDateValue()}
                        name="depositReceivedOn"
                        required
                      />
                    </RecordField>
                  </>
                ) : null}
              </div>
            ) : null}
          </FormSection>
        </div>

        <div hidden={!isEditMode && createStep !== 4}>
          <FormSection
            title={isEditMode ? "Rent collection and billing" : "Billing setup"}
          >
            {isEditMode ? (
              <p className="text-sm text-muted-foreground">
                Billing rules start on the lease start date.
              </p>
            ) : null}
            <LeaseBillingRuleFields
              companyOptions={billingFormConfig?.companyOptions}
              defaults={billingDefaults}
              fieldErrors={state.fieldErrors}
              operationalTimezone={
                billingFormConfig?.operationalTimezone ?? "UTC"
              }
              organizationName={
                billingFormConfig?.organizationName ?? "our company"
              }
              presentation={isEditMode ? "expanded" : "summary"}
              rentSchedule={{
                currency: "USD",
                leaseEndDate,
                leaseStartDate,
                monthlyRentAmount,
                rentDueDay,
              }}
              tenantRecipient={
                tenantRecipient?.partyType
                  ? {
                      id: tenantRecipient.id,
                      label: tenantRecipient.label,
                      partyType: tenantRecipient.partyType,
                    }
                  : null
              }
            />
          </FormSection>
        </div>

        {!isEditMode && createStep > 1 ? (
          <div>
            <Button
              onClick={(event) => {
                const form = event.currentTarget.form;
                if (form) {
                  handleCreateStepChange(form, Math.max(1, createStep - 1));
                }
              }}
              type="button"
              variant="ghost"
            >
              Back
            </Button>
          </div>
        ) : null}
      </RecordForm>
      <Modal
        onClose={() => setCreateTenantOpen(false)}
        open={createTenantOpen}
        title="Create tenant"
      >
        <PersonForm
          initialRoles={["tenant"]}
          onClose={() => setCreateTenantOpen(false)}
          onSuccess={(_message, personId, roles, displayName, partyType) =>
            handleTenantCreated(personId, roles, displayName, partyType)
          }
          roleContext="tenant"
        />
      </Modal>
    </>
  );
}

function getLeaseCreateStepError(
  step: number,
  formData: FormData,
): LeaseCreateStepError | null {
  const readValue = (name: string) => String(formData.get(name) ?? "").trim();
  const invalid = (fieldName: string, message: string) => ({ fieldName, message });
  const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);

  if (step === 1 && !readValue("tenantPersonId")) {
    return invalid("tenantPersonId", "Choose a tenant.");
  }

  if (step === 2) {
    const startDate = readValue("leaseStartDate");
    const endDate = readValue("leaseEndDate");
    if (!isDate(startDate)) return invalid("leaseStartDate", "Choose a date.");
    if (!isDate(endDate)) return invalid("leaseEndDate", "Choose a date.");
    if (endDate <= startDate) {
      return invalid("leaseEndDate", "End date must be after the start date.");
    }
    if (!isDate(readValue("moveInDate"))) return invalid("moveInDate", "Choose the move-in date.");
  }

  if (step === 3) {
    const rentAmount = Number(readValue("monthlyRentAmount"));
    if (!Number.isFinite(rentAmount) || rentAmount <= 0) {
      return invalid(
        "monthlyRentAmount",
        "Enter a rent amount greater than zero.",
      );
    }

    const rentDueDay = Number(readValue("rentDueDay"));
    if (!Number.isInteger(rentDueDay) || rentDueDay < 1 || rentDueDay > 31) {
      return invalid("rentDueDay", "Enter a due day from 1 to 31.");
    }

    const depositValue = readValue("depositAmount");
    const depositAmount = Number(depositValue);
    if (depositValue && (!Number.isFinite(depositAmount) || depositAmount < 0)) {
      return invalid("depositAmount", "Enter a valid non-negative deposit.");
    }

    if (readValue("depositReceived") === "yes") {
      if (!depositValue || depositAmount <= 0) {
        return invalid(
          "depositAmount",
          "Enter the required deposit before recording its receipt.",
        );
      }

      const receivedAmount = Number(
        readValue("depositReceivedAmount") || depositValue,
      );
      if (!Number.isFinite(receivedAmount) || receivedAmount <= 0) {
        return invalid(
          "depositReceivedAmount",
          "Enter a received amount greater than zero.",
        );
      }
      if (receivedAmount > depositAmount) {
        return invalid(
          "depositReceivedAmount",
          "Received amount cannot exceed the required deposit.",
        );
      }
      if (!isDate(readValue("depositReceivedOn"))) {
        return invalid("depositReceivedOn", "Choose when the deposit was received.");
      }
    }
  }

  return null;
}

function getCreateStepForFieldErrors(
  fieldErrors: NonNullable<LeaseActionState["fieldErrors"]>,
) {
  const stepFields = [
    ["propertyId", "tenantPersonId"],
    [
      "actualMoveInDate",
      "actualMoveOutDate",
      "leaseEndDate",
      "leaseStartDate",
      "scheduledMoveInDate",
      "scheduledMoveOutDate",
      "status",
      "termStatus",
      "unitId",
    ],
    [
      "depositAmount",
      "depositReceived",
      "depositReceivedAmount",
      "depositReceivedOn",
      "monthlyRentAmount",
      "paymentFrequency",
      "rentDueDay",
    ],
    [
      "billingRecipientKind",
      "billingRecipientPersonId",
      "chargeManagementFeeWhenActive",
      "chargeThroughLeaseEnd",
      "collectionRoute",
      "finalPeriodProratedAmount",
      "firstPeriodProratedAmount",
      "fullManagementFeeDuringProration",
      "leaseEndProrationRule",
      "leaseStartProrationRule",
      "managementFeeMode",
      "managementFeeValue",
      "midPeriodRentChangeRule",
      "rentCalculationTimezone",
      "shortMonthDueDayRule",
    ],
  ] as const;

  const index = stepFields.findIndex((fields) =>
    fields.some((field) => fieldErrors[field]?.length),
  );
  return index === -1 ? null : index + 1;
}

/** Why a new lease can only be kept as a draft for now, in words staff can act on. */
export function getStartBlockedReason({
  canStart,
  leaseEndDate,
  leaseStartDate,
  moveInDate,
  today,
}: {
  canStart: boolean;
  leaseEndDate: string;
  leaseStartDate: string;
  moveInDate: string;
  today: string;
}): string | undefined {
  if (!canStart) return "Your login cannot start a lease. Save it as a draft.";
  if (leaseStartDate > today || moveInDate > today) {
    return "This lease starts on a later date. Save it as a draft and start it on that day.";
  }
  if (leaseEndDate && leaseEndDate < today) {
    return "This lease has already ended. Save it as a draft, then record it as a past lease.";
  }
  return undefined;
}

function getLeaseDefaults(
  lease?: LeaseSummary | null,
  initialValues: LeaseFormInitialValues = {},
  initialStatus?: LeaseStatusValue,
  initialTermStatus?: LeaseTermStatus,
) {
  const formValues = lease?.formValues;

  return {
    depositAmount: toInputNumber(formValues?.depositAmount),
    leaseEndDate: formValues?.leaseEndDate ?? "",
    leaseStartDate: formValues?.leaseStartDate ?? "",
    monthlyRentAmount: toInputNumber(formValues?.monthlyRentAmount),
    paymentFrequency: formValues?.paymentFrequency ?? "",
    propertyId: formValues?.propertyId ?? initialValues.propertyId ?? "",
    rentDueDay: toInputNumber(formValues?.rentDueDay),
    status: initialStatus ?? formValues?.status ?? "",
    tenantPersonId:
      formValues?.tenantPersonId ?? initialValues.tenantPersonId ?? "",
    tenantName: formValues?.tenantName ?? "",
    termStatus: initialTermStatus ?? formValues?.termStatus ?? "",
    unitId: formValues?.unitId ?? initialValues.unitId ?? "",
  };
}

function toInputNumber(value: number | string | null | undefined) {
  if (value === null || value === undefined || value === "") {
    return "";
  }

  return String(value);
}

function ensureSelectedTenant(
  tenants: LeaseTenantOption[],
  selectedTenantId: string,
  selectedTenantName: string,
): LeaseTenantOption[] {
  if (
    !selectedTenantId ||
    tenants.some((tenant) => tenant.id === selectedTenantId)
  ) {
    return tenants;
  }

  return [
    ...tenants,
    {
      archived: true,
      description: "Historical lease tenant",
      id: selectedTenantId,
      label: selectedTenantName || "Current tenant",
      roles: ["tenant"],
    },
  ];
}
