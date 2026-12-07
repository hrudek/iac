// Sites of the self-hosted UniFi controller and the write guard.
//
// The controller manages several sites; only the home network may be changed.
// Every write, through the classic controller API or the Integration API, is
// checked against WRITABLE_SITES before anything is sent. This module has no
// imports so it can be unit-tested on its own (executor-apps/tests/).

export interface Site {
  /** Display name in the UniFi UI ("desc" in the classic API). */
  readonly name: string;
  /** Site UUID used by the Integration API (/integration/v1/sites/{id}). */
  readonly id: string;
  /** Short site name used by the classic API (/api/s/{internalReference}). */
  readonly internalReference: string;
}

export const HOME: Site = {
  name: "Drosselstr. 17a",
  id: "0ed0e32b-8b12-3617-b01c-0eefc26a3af2",
  internalReference: "s9humrm0",
};

export const KNOWN_SITES: readonly Site[] = [
  HOME,
  { name: "Dachsberg", id: "d5538e3d-46f2-3fbc-9146-5d386a13984b", internalReference: "4z1flmdf" },
  { name: "Default", id: "88f7af54-98f8-306a-a1c7-c9349722b1f6", internalReference: "default" },
];

/** The only sites any tool may change. Every other site is read-only. */
export const WRITABLE_SITES: readonly Site[] = [HOME];

export class SiteGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SiteGuardError";
  }
}

const SHORT_NAME = /^[a-z0-9]{1,32}$/;

/**
 * Turn what a caller passes as `site` (internalReference, Integration API UUID or display name,
 * case-insensitive) into the classic API's short site name. Unknown short names pass through for
 * reads; anything else is rejected.
 */
export function resolveSite(input: string): string {
  const value = input.trim();
  const lower = value.toLowerCase();
  const known = KNOWN_SITES.find(
    (site) =>
      site.internalReference === lower || site.id === lower || site.name.toLowerCase() === lower,
  );
  if (known) return known.internalReference;
  if (SHORT_NAME.test(value)) return value;
  throw new SiteGuardError(
    `Unknown site "${input}". Pass the site's internalReference (such as "${HOME.internalReference}"), ` +
      `its Integration API id or its name; sites.list shows them.`,
  );
}

export function isWritableSite(input: string): boolean {
  let reference: string;
  try {
    reference = resolveSite(input);
  } catch {
    return false;
  }
  return WRITABLE_SITES.some((site) => site.internalReference === reference);
}

function readOnlyError(site: string): SiteGuardError {
  const known = KNOWN_SITES.find((s) => s.internalReference === site || s.id === site);
  const label = known ? `"${known.name}" (${site})` : `"${site}"`;
  const allowed = WRITABLE_SITES.map((s) => `"${s.name}" (${s.internalReference})`).join(", ");
  return new SiteGuardError(
    `Site ${label} is read-only for this app. Changes are allowed only on ${allowed}. Nothing was sent.`,
  );
}

/** Throw unless `input` names a writable site. Returns the classic short site name. */
export function assertWritableSite(input: string): string {
  const reference = resolveSite(input);
  if (!WRITABLE_SITES.some((site) => site.internalReference === reference))
    throw readOnlyError(reference);
  return reference;
}

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Which site a controller path belongs to, or undefined for paths outside any site.
 * Understands the classic API (/proxy/network/api/s/{site}/...), the v2 API
 * (/proxy/network/v2/api/site/{site}/...) and the Integration API
 * (/proxy/network/integration/v1/sites/{uuid}/...).
 */
export function siteOfPath(path: string): { api: "classic" | "integration"; site: string } | undefined {
  const pathname = path.split(/[?#]/, 1)[0] ?? "";
  if (pathname.split("/").some((segment) => segment === ".." || segment === "."))
    throw new SiteGuardError(`Refusing path with dot segments: ${pathname}`);
  const classic = /^(?:\/proxy\/network)?\/api\/s\/([^/]+)(?:\/|$)/.exec(pathname);
  if (classic) return { api: "classic", site: decodeURIComponent(classic[1]!) };
  const v2 = /^(?:\/proxy\/network)?\/v2\/api\/site\/([^/]+)(?:\/|$)/.exec(pathname);
  if (v2) return { api: "classic", site: decodeURIComponent(v2[1]!) };
  const integration = /^(?:\/proxy\/network)?\/integration\/v\d+\/sites\/([^/]+)(?:\/|$)/.exec(pathname);
  if (integration) return { api: "integration", site: decodeURIComponent(integration[1]!).toLowerCase() };
  return undefined;
}

/**
 * The request-level guard every outgoing request passes. Reads go anywhere; a write must target a
 * path inside a writable site. Writes outside any site (controller settings, other sites, admin
 * accounts) are refused. Sign-in does not pass through here (see classic.ts `login`).
 */
export function guardRequest(method: string, url: string): void {
  const verb = method.toUpperCase();
  const path = url.startsWith("http") ? new URL(url).pathname : url;
  if (READ_METHODS.has(verb)) {
    siteOfPath(path); // still rejects dot segments
    return;
  }
  const target = siteOfPath(path);
  if (!target)
    throw new SiteGuardError(
      `Refusing ${verb} ${path}: writes are allowed only inside site "${HOME.name}" (${HOME.internalReference}). Nothing was sent.`,
    );
  const writable =
    target.api === "classic"
      ? WRITABLE_SITES.some((site) => site.internalReference === target.site)
      : WRITABLE_SITES.some((site) => site.id === target.site);
  if (!writable) throw readOnlyError(target.site);
}
