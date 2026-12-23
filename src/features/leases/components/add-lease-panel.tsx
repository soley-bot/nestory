"use client";

import Link from "next/link";
import { useState } from "react";
import { SearchInput } from "@/components/ui/search-input";
import type { LeaseStartPlace } from "@/features/leases/data/lease-start-places";
import { buildHref } from "@/lib/url/href";

/** First step of "Add lease": pick the free unit, then its lease form opens. */
export function AddLeasePanel({
  canAddRental,
  places,
  tenantPersonId,
}: {
  canAddRental: boolean;
  places: LeaseStartPlace[];
  tenantPersonId?: string | null;
}) {
  const [query, setQuery] = useState("");
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = places.filter((place) => {
    const text = `${place.label} ${place.propertyName}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });

  return (
    <div className="flex flex-col gap-3 px-4 py-5 sm:px-5">
      <SearchInput
        aria-label="Search units"
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Search unit or property"
        value={query}
      />
      {matches.length > 0 ? (
        <ul aria-label="Free units" className="divide-y divide-border border-y border-border">
          {matches.map((place) => (
            <li key={place.id}>
              <Link
                className="flex flex-col gap-0.5 px-2 py-2.5 outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                href={buildHref(place.href, { action: "create-lease", tenantPersonId })}
                prefetch={false}
              >
                <span className="text-sm font-medium">{place.label}</span>
                <span className="text-xs text-muted-foreground">{place.propertyName}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground" role="status">
          {places.length === 0 ? "Every unit already has a lease." : "No free unit matches this search."}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Units that already have a lease, or are closed for repairs, are not in this list.
        {canAddRental ? (
          <>
            {" "}
            <Link className="font-medium text-foreground underline underline-offset-4" href="/properties/setup" prefetch={false}>
              Add a new rental
            </Link>{" "}
            if the unit is not in Nestory yet.
          </>
        ) : null}
      </p>
    </div>
  );
}
