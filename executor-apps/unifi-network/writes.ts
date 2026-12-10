// Keep import-free so it can be unit-tested alone.

type Obj = Record<string, unknown>;

function forbiddenKey(key: string): boolean {
  const lower = key.toLowerCase();
  return lower === "_id" || lower === "site_id" || lower.startsWith("attr_");
}

/** `_id`, `site_id` and `attr_*` would move the object to another site or past the controller's protections. */
export function sanitize(changes: Obj): Obj {
  if (typeof changes !== "object" || changes === null || Array.isArray(changes))
    throw new Error("changes must be an object of fields.");
  const refused = Object.keys(changes).filter(forbiddenKey);
  if (refused.length > 0)
    throw new Error(`Refusing to set ${refused.join(", ")}: _id, site_id and attr_* come from the existing object.`);
  return { ...changes };
}

/** `_id` and `site_id` always come from the path and the read-before object, never from the body. */
export function withIdentity(body: Obj, id: string, before: unknown): Obj {
  const result: Obj = { ...body, _id: id };
  const siteId = (before as Obj | null | undefined)?.site_id;
  if (siteId !== undefined) result.site_id = siteId;
  else delete result.site_id;
  return result;
}

const GATEWAY_TYPES = new Set(["ugw", "udm", "uxg", "ucg"]);

export function isGatewayDevice(device: Obj): boolean {
  const type = typeof device.type === "string" ? device.type.toLowerCase() : "";
  return GATEWAY_TYPES.has(type) || device.is_gateway === true || (typeof device.wan1 === "object" && device.wan1 !== null);
}

/** A gateway's addressing is the network config, so changing it needs `force`. */
export function checkIpConfigTarget(device: Obj, force: boolean): void {
  if (isGatewayDevice(device) && !force)
    throw new Error(
      `Device ${String(device.mac ?? "")} (${String(device.model ?? device.type ?? "")}) is a gateway. Changing its ` +
        "management IP can cut off the whole network. Pass force: true only when the user explicitly asks.",
    );
}
