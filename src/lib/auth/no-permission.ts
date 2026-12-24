import type { WorkspaceCapabilities } from "@/lib/auth/capabilities";
import type { PermissionKey } from "@/lib/auth/permission-catalog";

/** The menu names staff know, keyed by the hint in the address. The hint never grants access. */
export const NO_PERMISSION_AREAS = {
  leases: "Leases",
  maintenance: "Repairs",
  money: "Money",
  people: "People",
  properties: "Properties",
  settings: "Settings",
} as const;

export type NoPermissionArea = keyof typeof NO_PERMISSION_AREAS;

/** A signed-in member stays inside the app, with the menu, when one page is not theirs. */
export function noPermissionPath(area: NoPermissionArea) {
  return `/no-permission?area=${area}` as const;
}

export function permissionArea(permission: PermissionKey): NoPermissionArea {
  const [group] = permission.split(".");
  if (group === "finance") return "money";
  return group in NO_PERMISSION_AREAS ? (group as NoPermissionArea) : "settings";
}

export function capabilityArea(capability: keyof WorkspaceCapabilities): NoPermissionArea {
  if (capability === "canManageAccess") return "settings";
  if (capability === "canConfigureLeases") return "leases";
  if (capability === "canExecuteOperations" || capability === "canManageOperations") return "maintenance";
  return "money";
}

export function readNoPermissionArea(value: string | string[] | undefined) {
  const area = Array.isArray(value) ? value[0] : value;
  return area && Object.hasOwn(NO_PERMISSION_AREAS, area)
    ? NO_PERMISSION_AREAS[area as NoPermissionArea]
    : null;
}
