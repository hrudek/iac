// Write-body helpers for the classic API. No imports, unit-tested (executor-apps/tests/).

type Obj = Record<string, unknown>;

/** Keys a caller may never set: the object's identity and the controller's internal attributes. */
function forbiddenKey(key: string): boolean {
  const lower = key.toLowerCase();
  return lower === "_id" || lower === "site_id" || lower.startsWith("attr_");
}

/**
 * Check caller-supplied fields for a write. Refuses `_id`, `site_id` and `attr_*` (such as
 * attr_no_delete, attr_hidden_id): they would move the object to another site or past the
 * controller's protections. Returns a copy.
 */
export function sanitize(changes: Obj): Obj {
  if (typeof changes !== "object" || changes === null || Array.isArray(changes))
    throw new Error("changes must be an object of fields.");
  const refused = Object.keys(changes).filter(forbiddenKey);
  if (refused.length > 0)
    throw new Error(`Refusing to set ${refused.join(", ")}: _id, site_id and attr_* come from the existing object.`);
  return { ...changes };
}

/**
 * The body of an update: `_id` from the path id, `site_id` from the object read before the write
 * (dropped when it has none), whatever the body says.
 */
export function withIdentity(body: Obj, id: string, before: unknown): Obj {
  const result: Obj = { ...body, _id: id };
  const siteId = (before as Obj | null | undefined)?.site_id;
  if (siteId !== undefined) result.site_id = siteId;
  else delete result.site_id;
  return result;
}

const GATEWAY_TYPES = new Set(["ugw", "udm", "uxg", "ucg"]);

/** True when a device (stat/device) is a gateway: USG, UDM, UXG, Cloud Gateway, or it has a WAN. */
export function isGatewayDevice(device: Obj): boolean {
  const type = typeof device.type === "string" ? device.type.toLowerCase() : "";
  return GATEWAY_TYPES.has(type) || device.is_gateway === true || (typeof device.wan1 === "object" && device.wan1 !== null);
}

/** devices.setIpConfig refuses gateways unless `force`: their addressing is the network config. */
export function checkIpConfigTarget(device: Obj, force: boolean): void {
  if (isGatewayDevice(device) && !force)
    throw new Error(
      `Device ${String(device.mac ?? "")} (${String(device.model ?? device.type ?? "")}) is a gateway. Changing its ` +
        "management IP can cut off the whole network. Pass force: true only when the user explicitly asks.",
    );
}
