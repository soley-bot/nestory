"use client";

import { useEffect, useRef, type PointerEvent } from "react";
import { parseBlockedAttempt, type BlockedAttempt } from "./blocked-attempt";

type Operation = BlockedAttempt["operation"];
type Reason = BlockedAttempt["reason"];
type ActionStage = "open" | "save" | "preview";

// Mounted only inside the authenticated Pilot dashboard. The endpoint independently
// checks the workspace and account. Delivery must never delay or retry a save.
let send: ((attempt: BlockedAttempt) => void) | undefined;

export function PilotAttemptMonitor() {
  useEffect(() => {
    const recent = new Map<string, number>();
    send = (attempt) => {
      const body = JSON.stringify(attempt);
      const now = Date.now();
      if (now - (recent.get(body) ?? -Infinity) < 2_000) return;
      recent.set(body, now);
      void fetch("/api/workspace/blocked-attempt", {
        method: "POST", headers: { "Content-Type": "application/json" }, body,
        referrerPolicy: "origin", redirect: "error", keepalive: true, credentials: "same-origin",
      }).catch(() => {});
    };
    return () => { send = undefined; };
  }, []);
  return null;
}

export function reportBlockedAttempt(attempt: BlockedAttempt) {
  if (!send) return;
  try {
    const safe = parseBlockedAttempt(attempt);
    if (!safe) return;
    if (safe.operation === "form") {
      const area = window.location.pathname.split("/")[1];
      switch (area) {
        case "finance": case "balances": case "leases": case "properties": case "units":
        case "people": case "ledger": case "reports": safe.operation = area; break;
        case "rent-income": case "bills-expenses": safe.operation = "finance"; break;
        case "owners": case "tenants": safe.operation = "people"; break;
      }
    }
    send(safe);
  } catch {
    // Optional diagnostics must not interrupt staff work.
  }
}

// Classify the message already shown to staff locally. Never send the string itself.
export function failureReason(message?: string): Reason {
  const text = typeof message === "string" ? message : "";
  if (/could(?:n.t| not) (?:be )?confirm|whether .*saved|may (?:already |not )?(?:have|be saved)|check .*history (?:first|before)|connection dropped/i.test(text)) return "save_unconfirmed";
  if (/permission|not allowed|access denied|verification required|finance admin only|only an admin|your login does not include/i.test(text)) return "permission";
  if (/signed out|session|reload the (?:page|statement)|older version|workspace.*changed/i.test(text)) return "session_changed";
  if (/\blocked\b|closed (?:period|month)|(?:statement|period|month) (?:is )?closed|already published|open month/i.test(text)) return "period_locked";
  if (/owner could not be matched|who owned|owner shares have changed/i.test(text)) return "owner_mismatch";
  if (/not enough|insufficient|available (?:balance|cash)|below zero|negative balance/i.test(text)) return "insufficient_funds";
  if (/duplicate|already (?:exists|recorded|applied|posted)|count.*twice/i.test(text)) return "duplicate_risk";
  if (/reverse .*first|linked|settlement|allocation|assigned|dependent|distribution|already paid this fee|fee payment needs a finance review|funds another|undo (?:the|that|this)|used for another|not assigned|already used for|fee already taken|owner deduction|covers other charges|move money between/i.test(text)) return "dependent_entry";
  if (/busy|timed? out|timeout|try again in a minute/i.test(text)) return "busy";
  if (/\bchanged\b|out of date|stale/i.test(text)) return "stale_record";
  if (/future|today or (?:an )?earlier|on or before today/i.test(text)) return "future_date";
  if (/\bdate\b|different month/i.test(text)) return "invalid_date";
  if (/enter an amount|at most|greater than|invalid amount|higher than the unpaid|more than the original charges/i.test(text)) return "invalid_amount";
  if (/required|must enter|please enter|^choose /i.test(text)) return "required_field";
  return "blocked";
}

export function reportActionFailure(operation: Operation, message?: string, stage: ActionStage = "save") {
  reportBlockedAttempt({ operation, stage, reason: failureReason(message) });
}

// useActionState returns a new result per submission. An ordinary re-render,
// a pending submit or a previously displayed error is not a new attempt.
export function useBlockedAction(operation: Operation, state: unknown, stage: ActionStage = "save") {
  const previous = useRef(state);
  useEffect(() => {
    if (previous.current === state) return;
    previous.current = state;
    if (!state || typeof state !== "object") return;
    const result = state as { status?: string; message?: string; publicationStatus?: string };
    if (result.status === "error") reportActionFailure(operation, result.message, stage);
    if (result.status === "success" && result.publicationStatus === "failed") {
      reportBlockedAttempt({ operation, stage: "follow_up", reason: "document_failed" });
    }
  }, [operation, state, stage]);
}

// The shared Button has pointer-events: none while disabled. Listen on a snug
// wrapper only when a specific validation rule prevents the attempted action.
export function blockedControl(operation: Operation, reason: Reason) {
  return { onPointerDownCapture(event: PointerEvent) {
    if (event.button === 0 && event.isPrimary !== false) {
      reportBlockedAttempt({ operation, reason, stage: "validation" });
    }
  } };
}
