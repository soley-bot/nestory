import type { ReactNode } from "react";
import { formatCalendarDate } from "@/lib/dates/format";
import { formatMoney } from "@/lib/money/format";
import type { WaitingCost } from "../waiting-costs";

/** Says which saved costs are not in the owner statement yet, and what to do. */
export function WaitingCostsNotice({ costs, children }: { costs: readonly WaitingCost[]; children?: ReactNode }) {
  if (!costs.length) return null;
  return (
    <section aria-label="Costs not in the owner statement" className="my-3 space-y-2 rounded-md border border-warning/30 bg-warning-soft/35 px-3 py-2 text-sm">
      <h3 className="font-semibold">
        {costs.length === 1 ? "1 cost is not in the owner statement yet" : `${costs.length} costs are not in the owner statement yet`}
      </h3>
      <ul className="divide-y divide-border">
        {costs.map(cost => (
          <li className="flex items-start justify-between gap-4 py-1.5" key={cost.id}>
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {cost.unit ? `${cost.unit} · ` : ""}{cost.label}
              <span className="block text-xs text-muted-foreground">{formatCalendarDate(cost.date)}</span>
            </span>
            <span className="whitespace-nowrap tabular-nums">{formatMoney(cost.amountCents / 100)}</span>
          </li>
        ))}
      </ul>
      {children}
    </section>
  );
}
