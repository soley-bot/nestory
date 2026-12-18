import { reportBlockedAttempt } from "@/lib/observability/blocked-attempt-client";

type Attempt = { event?: Event; reason?: "required_field" | "invalid_field" };
const attempts = new WeakMap<HTMLFormElement, Attempt>();

// Native validation runs before submit. Keep intent only for this interaction,
// so ordinary checkValidity/reportValidity calls are not counted as saves.
export function markNativeSubmitAttempt(form: HTMLFormElement, event?: Event) {
  if (form.getAttribute("method")?.toLowerCase() === "get" || form.getAttribute("aria-busy") === "true") return;
  const attempt: Attempt = { event };
  attempts.set(form, attempt);
  // Real browsers run a microtask checkpoint before the click/keydown default
  // action performs validation. Retain intent until that task has finished.
  setTimeout(() => {
    if (attempts.get(form) !== attempt) return;
    attempts.delete(form);
    if (attempt.reason && !attempt.event?.defaultPrevented) {
      reportBlockedAttempt({ operation: "form", reason: attempt.reason, stage: "validation" });
    }
  }, 0);
}

export function recordNativeInvalid(form: HTMLFormElement, target: EventTarget) {
  const attempt = attempts.get(form);
  if (!attempt || !(target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement)) return;
  // One event per attempt even if the browser finds several invalid controls.
  attempt.reason ??= target.validity.valueMissing ? "required_field" : "invalid_field";
}

export function requestSubmitWithAttempt(form: HTMLFormElement) {
  markNativeSubmitAttempt(form);
  form.requestSubmit();
}
