import { readAllRows } from "@/lib/db/read-all-rows";
import { createSupabaseServerClient } from "@/lib/db/server";
import { compareUnitNames } from "@/lib/unit-order";

export type LeaseStartPlace = {
  href: string;
  id: string;
  label: string;
  propertyName: string;
};

const openLeaseStatuses = ["draft", "active", "notice_given"];

/** Units, and properties rented as one whole place, that have no lease yet. */
export async function getLeaseStartPlaces(organizationId: string): Promise<LeaseStartPlace[]> {
  const supabase = await createSupabaseServerClient();
  const [units, properties, leases] = await Promise.all([
    readAllRows((from, to) => supabase
      .from("units")
      .select("id, property_id, unit_number, status")
      .eq("organization_id", organizationId)
      .is("archived_at", null)
      .order("id")
      .range(from, to)),
    readAllRows((from, to) => supabase
      .from("properties")
      .select("id, name, rental_structure")
      .eq("organization_id", organizationId)
      .is("archived_at", null)
      .order("id")
      .range(from, to)),
    readAllRows((from, to) => supabase
      .from("leases")
      .select("id, property_id, unit_id")
      .eq("organization_id", organizationId)
      .in("status", openLeaseStatuses)
      .is("archived_at", null)
      .order("id")
      .range(from, to)),
  ]);
  const error = units.error ?? properties.error ?? leases.error;
  if (error) throw new Error("Could not load the units for a new lease", { cause: error });

  const propertyNames = new Map((properties.data ?? []).map((property) => [property.id, property.name]));
  const leasedUnits = new Set((leases.data ?? []).map((lease) => lease.unit_id));
  const leasedWholeProperties = new Set(
    (leases.data ?? []).filter((lease) => !lease.unit_id).map((lease) => lease.property_id),
  );

  return [
    ...(units.data ?? [])
      .filter((unit) => propertyNames.has(unit.property_id)
        && !leasedUnits.has(unit.id)
        && unit.status !== "maintenance"
        && unit.status !== "inactive")
      .map((unit) => ({
        href: `/units/${unit.id}`,
        id: unit.id,
        label: unit.unit_number,
        propertyName: propertyNames.get(unit.property_id) ?? "",
      })),
    ...(properties.data ?? [])
      .filter((property) => property.rental_structure === "single_space" && !leasedWholeProperties.has(property.id))
      .map((property) => ({
        href: `/properties/${property.id}`,
        id: property.id,
        label: property.name,
        propertyName: "Whole property",
      })),
  ].sort((first, second) => compareUnitNames(first.label, second.label)
    || compareUnitNames(first.propertyName, second.propertyName));
}
