/**
 * Reasons staff pick from a list when they remove or cancel a record, so they
 * never have to type one. Every option is at least 8 characters, which meets
 * the longest server rule (transaction-delete: 8 characters).
 */
export const removeReasonOptions = {
  payment: ["Entered twice", "Wrong bill or unit", "Tenant did not pay"],
  invoice: ["Bill made twice", "Wrong unit or lease", "Tenant was not here this month"],
  ownerCash: ["Entered twice", "Wrong owner or property", "Money did not move"],
  deposit: ["Entered twice", "Wrong lease or unit", "Money did not move"],
} as const;

export const OTHER_REASON = "Other";
