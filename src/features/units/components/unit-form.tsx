"use client";

import { useBlockedAction } from "@/lib/observability/blocked-attempt-client";
import { useActionState, useEffect, useState } from "react";
import { FormSection } from "@/components/ui/form-section";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { RecordField, RecordForm } from "@/components/ui/record-form";
import { SelectControl } from "@/components/ui/select-control";
import {
  createUnitAction,
  type UnitActionState,
  updateUnitAction,
} from "@/features/units/actions";
import {
  UNIT_OPERATIONAL_STATE_OPTIONS,
  type UnitDetail,
  type UnitOperationalStateValue,
  type UnitPropertyOption,
  type UnitSummary,
} from "@/features/units/unit.types";

const initialState: UnitActionState = {};

type UnitFormProps = {
  closeOnCreateSuccess?: boolean;
  mode?: "create" | "edit";
  initialValues?: Partial<Pick<UnitSummary["formValues"], "propertyId">>;
  onClose: () => void;
  onSuccess?: (message: string, unitId?: string) => void;
  properties: UnitPropertyOption[];
  unit?: UnitDetail | UnitSummary | null;
};

export function UnitForm({
  closeOnCreateSuccess = false,
  initialValues,
  mode = "create",
  onClose,
  onSuccess,
  properties,
  unit,
}: UnitFormProps) {
  const isEditMode = mode === "edit";
  const [creationKey] = useState(() => crypto.randomUUID());
  const [state, action, pending] = useActionState(
    isEditMode ? updateUnitAction : async (previous: UnitActionState, formData: FormData): Promise<UnitActionState> => {
      try {
        return await createUnitAction(previous, formData);
      } catch {
        // A lost response may follow a committed transaction. Keep this draft
        // and its original key mounted so retry reaches the same receipt.
        return {
          message: "Not sure it saved. Press Save again; it won't make a copy.",
          status: "error",
        };
      }
    },
    initialState,
  );
  useBlockedAction("units", state);
  const defaults = getUnitDefaults(unit, initialValues);
  const propertyOptions = ensureSelectedProperty(properties, defaults.propertyId);
  const propertyLabel = getPropertyLabel(propertyOptions, defaults.propertyId);
  const operationalStateLocked = Boolean(isEditMode && unit?.hasActiveLease);

  useEffect(() => {
    if (
      state.status === "success" &&
      (isEditMode || closeOnCreateSuccess)
    ) {
      onSuccess?.(state.message ?? "Unit saved.", state.unitId);
      onClose();
    }
  }, [
    closeOnCreateSuccess,
    isEditMode,
    onClose,
    onSuccess,
    state.message,
    state.status,
    state.unitId,
  ]);

  return (
    <RecordForm
      action={action}
      allowSaveWhenClean={!isEditMode}
      ariaLabel={isEditMode ? "Edit unit form" : "Add unit form"}
      hideSaveOnSuccess={!isEditMode}
      onCancel={onClose}
      pending={pending}
      saveLabel={isEditMode ? "Save changes" : "Add unit"}
      savingLabel={isEditMode ? "Saving unit" : "Adding unit"}
      state={state}
    >
      {isEditMode && unit ? (
        <input name="unitId" type="hidden" value={unit.id} />
      ) : null}
      {!isEditMode ? (
        <input name="idempotencyKey" type="hidden" value={creationKey} />
      ) : null}

      <FormSection title="Placement">
        <div className="grid gap-4 sm:grid-cols-2">
          <RecordField
            className="sm:col-span-2"
            error={state.fieldErrors?.propertyId?.[0]}
            label="Property"
            name="propertyId"
            required
          >
            {isEditMode ? (
              <ReadOnlyValue>{propertyLabel}</ReadOnlyValue>
            ) : (
              <SelectControl
                ariaLabel="Property"
                defaultValue={defaults.propertyId}
                name="propertyId"
                options={[
                  { label: "Select property", value: "" },
                  ...propertyOptions.map((property) => ({
                    label: property.label,
                    value: property.id,
                  })),
                ]}
                required
              />
            )}
            {isEditMode ? (
              <input
                name="propertyId"
                type="hidden"
                value={defaults.propertyId}
              />
            ) : null}
          </RecordField>

          <RecordField
            label="Occupancy"
            name="occupancy"
          >
            <ReadOnlyValue>{defaults.occupancy}</ReadOnlyValue>
          </RecordField>

          <RecordField
            error={state.fieldErrors?.operationalState?.[0]}
            label="Status"
            name="operationalState"
            required={!operationalStateLocked}
          >
            {operationalStateLocked ? (
              <ReadOnlyValue>
                {getOperationalStateLabel(defaults.operationalState)}
              </ReadOnlyValue>
            ) : (
              <SelectControl
                ariaLabel="Status"
                defaultValue={defaults.operationalState}
                name="operationalState"
                options={UNIT_OPERATIONAL_STATE_OPTIONS}
                required
              />
            )}
          </RecordField>
          {operationalStateLocked ? (
            <input
              name="operationalState"
              type="hidden"
              value={defaults.operationalState}
            />
          ) : null}
        </div>

      </FormSection>

      <FormSection title="Unit details">
        <div className="grid gap-4 sm:grid-cols-2">
          <RecordField
            error={state.fieldErrors?.unitNumber?.[0]}
            label="Unit number"
            name="unitNumber"
            required
          >
            <Input
              defaultValue={defaults.unitNumber}
              name="unitNumber"
              placeholder="12A"
              required
              type="text"
            />
          </RecordField>

          <RecordField
            error={state.fieldErrors?.floor?.[0]}
            label="Floor"
            name="floor"
          >
            <Input
              defaultValue={defaults.floor}
              name="floor"
              placeholder="12"
              type="text"
            />
          </RecordField>

        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <RecordField
            error={state.fieldErrors?.sizeSqm?.[0]}
            label="Size (m²)"
            name="sizeSqm"
          >
            <NumberInput
              defaultValue={defaults.sizeSqm}
              min="0"
              name="sizeSqm"
              placeholder="55.25"
              step="0.01"
            />
          </RecordField>

          <RecordField
            error={state.fieldErrors?.bedroomCount?.[0]}
            label="Bedrooms"
            name="bedroomCount"
          >
            <NumberInput
              defaultValue={defaults.bedroomCount}
              max="100"
              min="0"
              name="bedroomCount"
              placeholder="2"
              step="1"
            />
          </RecordField>

          <RecordField
            error={state.fieldErrors?.bathroomCount?.[0]}
            label="Bathrooms"
            name="bathroomCount"
          >
            <NumberInput
              defaultValue={defaults.bathroomCount}
              max="100"
              min="0"
              name="bathroomCount"
              placeholder="1"
              step="1"
            />
          </RecordField>
        </div>
      </FormSection>

    </RecordForm>
  );
}

function ReadOnlyValue({
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...props}
      className="flex min-h-9 items-center rounded-md border border-border bg-muted px-3 text-sm text-muted-foreground"
    >
      {children}
    </div>
  );
}

function getUnitDefaults(
  unit?: UnitDetail | UnitSummary | null,
  initialValues: Partial<Pick<UnitSummary["formValues"], "propertyId">> = {},
) {
  const formValues = unit?.formValues;
  const storedStatus =
    formValues?.status ?? normalizeStoredValue(unit?.statusLabel ?? "");

  return {
    bathroomCount: toInputNumber(formValues?.bathroomCount),
    bedroomCount: toInputNumber(formValues?.bedroomCount),
    floor:
      formValues?.floor ??
      (unit?.floorLabel && unit.floorLabel !== "Not set" ? unit.floorLabel : ""),
    propertyId:
      formValues?.propertyId ?? unit?.propertyId ?? initialValues.propertyId ?? "",
    sizeSqm: toInputNumber(formValues?.sizeSqm ?? parseSizeLabel(unit)),
    occupancy: unit?.occupancyLabel ?? "Vacant",
    operationalState: getOperationalState(storedStatus),
    unitNumber: formValues?.unitNumber ?? unit?.unitNumber ?? "",
  };
}
function getOperationalState(storedStatus: string): UnitOperationalStateValue {
  return storedStatus === "maintenance" || storedStatus === "inactive"
    ? storedStatus
    : "active";
}

function getOperationalStateLabel(value: string) {
  return (
    UNIT_OPERATIONAL_STATE_OPTIONS.find((option) => option.value === value)?.label ??
    value
  );
}

function toInputNumber(value: number | string | null | undefined) {
  if (value === null || value === undefined || value === "") {
    return "";
  }

  return String(value);
}

function parseSizeLabel(unit?: UnitDetail | UnitSummary | null) {
  if (!unit || !("sizeLabel" in unit)) {
    return "";
  }

  const match = unit.sizeLabel.match(/^([\d,.]+)/);
  return match?.[1]?.replace(/,/g, "") ?? "";
}

function normalizeStoredValue(value: string) {
  return value.trim().toLowerCase().replace(/[_\s-]+/g, "_");
}

function getPropertyLabel(
  properties: UnitPropertyOption[],
  selectedPropertyId: string,
) {
  return (
    properties.find((property) => property.id === selectedPropertyId)?.label ??
    "Current property"
  );
}

function ensureSelectedProperty(
  properties: UnitPropertyOption[],
  selectedPropertyId: string,
) {
  if (
    !selectedPropertyId ||
    properties.some((property) => property.id === selectedPropertyId)
  ) {
    return properties;
  }

  return [
    ...properties,
    { id: selectedPropertyId, label: "Current property" },
  ];
}
