"use server";
import { expectedReportCommandError, type ReportCommandResult } from "@/features/reports/report-command-result";
import { unstable_rethrow } from "next/navigation";
import { financeErrorMessage } from "@/lib/finance/finance-error-message";
import * as commands from "./lifecycle-actions";

const AMOUNT_ZERO = "Enter an amount greater than zero.";
const AMOUNT_FORMAT = "Enter a nonnegative amount with up to 12 integer digits and 2 decimal places.";
const AMOUNT_FORMAT_PLAIN = "Enter the amount as a number with up to 2 decimals, for example 1250.50.";

async function run(command: (data: FormData) => Promise<void>, data: FormData, where: string): Promise<ReportCommandResult> {
  try { await command(data); return {status: "success"}; }
  catch (error) {
    // Sign-in and access redirects must still navigate, not become an error message.
    unstable_rethrow(error);
    // Database errors are already turned into plain messages by the command.
    const expected = expectedReportCommandError(error);
    if (expected) return expected;
    if (!(error instanceof Error)) throw error;
    if (error.message === AMOUNT_ZERO) return {status: "error", message: AMOUNT_ZERO, fieldErrors: {amount: [AMOUNT_ZERO]}};
    if (error.message === AMOUNT_FORMAT) return {status: "error", message: AMOUNT_FORMAT_PLAIN, fieldErrors: {amount: [AMOUNT_FORMAT_PLAIN]}};
    // Anything else: never show raw text. The central layer gives a safe message.
    return {status: "error", message: financeErrorMessage(error.message, { where })};
  }
}
export async function recordOwnerCashEventFormAction(data: FormData) { return run(commands.recordOwnerCashEventAction, data, "recordOwnerCashEventForm"); }
export async function recordOwnerDistributionFormAction(data: FormData) { return run(commands.recordOwnerDistributionAction, data, "recordOwnerDistributionForm"); }
export async function reverseOwnerInvoicePaymentFormAction(data: FormData) { return run(commands.reverseOwnerInvoicePaymentAction, data, "reverseOwnerInvoicePaymentForm"); }
export async function reversePropertyWithdrawalFormAction(data: FormData) { return run(commands.reversePropertyWithdrawalAction, data, "reversePropertyWithdrawalForm"); }
export async function transferOwnerBalanceComponentFormAction(data: FormData) { return run(commands.transferOwnerBalanceComponentAction, data, "transferOwnerBalanceComponentForm"); }
