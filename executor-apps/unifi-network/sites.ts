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

/** The controller every request goes to. Kept here (not in classic.ts) so this module has no imports. */
export const HOST = "unifi-api.rudek.dev";
export const ORIGIN = `https://${HOST}`;
/** The Network application on the UniFi OS Server. */
export const NETWORK_PREFIX = "/proxy/network";
export const NETWORK = `${ORIGIN}${NETWORK_PREFIX}`;

/**
 * Which site a Network application path belongs to, or undefined for paths outside any site.
 * `pathname` is a normalized URL pathname, with or without the /proxy/network prefix.
 * Understands the classic API (/api/s/{site}/...), the v2 API (/v2/api/site/{site}/...) and the
 * Integration API (/integration/v1/sites/{uuid}/...).
 */
export function siteOfPath(path: string): { api: "classic" | "integration"; site: string } | undefined {
  const pathname = path.split(/[?#]/, 1)[0] ?? "";
  if (pathname.split("/").some((segment) => segment === ".." || segment === "."))
    throw new SiteGuardError(`Refusing path with dot segments: ${pathname}`);
  const classic = /^(?:\/proxy\/network)?\/api\/s\/([^/]+)(?:\/|$)/.exec(pathname);
  if (classic) return { api: "classic", site: decodeSegment(classic[1]!) };
  const v2 = /^(?:\/proxy\/network)?\/v2\/api\/site\/([^/]+)(?:\/|$)/.exec(pathname);
  if (v2) return { api: "classic", site: decodeSegment(v2[1]!) };
  const integration = /^(?:\/proxy\/network)?\/integration\/v\d+\/sites\/([^/]+)(?:\/|$)/.exec(pathname);
  if (integration) return { api: "integration", site: decodeSegment(integration[1]!).toLowerCase() };
  return undefined;
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw new SiteGuardError(`Refusing path with a malformed escape: ${segment}`);
  }
}

/** Escaped ".", "/", "\\" or "%" (double encoding): servers and proxies may decode them into dot segments or separators. */
const DANGEROUS_ESCAPE = /%2e|%2f|%5c|%25/i;

/** Path segments of the Integration API: literal names or ids (UUID, 24-hex ObjectId, MAC). */
const INTEGRATION_SEGMENT = /^(?:[A-Za-z][A-Za-z0-9_-]*|[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}|[0-9A-Fa-f]{24}|(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}|[0-9A-Fa-f]{12}|\d{1,10})$/;

/**
 * The request-level guard: the single choke point every outgoing request to the controller passes
 * (ClassicClient.request and the Integration API fetch wrapper), applied to the final URL right
 * before it is sent. `url` is absolute, or a path relative to /proxy/network ("/api/s/…").
 *
 * The URL is normalized the way fetch does it (dot segments, also escaped ones like %2e%2e, are
 * resolved; "\\" becomes "/"), then: the origin must be the controller, the path must be inside the
 * Network application, and a write (any method but GET/HEAD/OPTIONS) must target a path inside a
 * writable site, without escaped ".", "/" or "\\", empty or dot segments. Writes outside any site
 * (controller settings, other sites, admin accounts) are refused. Sign-in and the health check do not
 * pass through here (see classic.ts `login`, provider.ts).
 *
 * Returns the normalized URL: send exactly this.
 */
export function guardRequest(method: string, url: string): string {
  const verb = method.toUpperCase();
  const raw = /^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith("//") ? url : `${NETWORK}${url.startsWith("/") ? "" : "/"}${url}`;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new SiteGuardError(`Refusing ${verb} ${url}: not a valid URL. Nothing was sent.`);
  }
  if (u.origin !== ORIGIN || u.username !== "" || u.password !== "")
    throw new SiteGuardError(`Refusing ${verb} ${url}: only ${ORIGIN} may be called. Nothing was sent.`);
  const pathname = u.pathname;
  if (!pathname.startsWith(`${NETWORK_PREFIX}/`))
    throw new SiteGuardError(`Refusing ${verb} ${pathname}: only the Network application (${NETWORK_PREFIX}/) may be called. Nothing was sent.`);
  const rawPath = url.split(/[?#]/, 1)[0] ?? "";
  const tricky = DANGEROUS_ESCAPE.test(rawPath) || DANGEROUS_ESCAPE.test(pathname) || rawPath.includes("\\");
  const integration = pathname.startsWith(`${NETWORK_PREFIX}/integration/`);
  if (integration) {
    // The OpenAPI client never produces these: an id that holds them is an injection attempt.
    if (tricky)
      throw new SiteGuardError(`Refusing ${verb} ${pathname}: escaped ".", "/" or "\\" in an Integration API path. Nothing was sent.`);
    checkIntegrationPath(verb, pathname);
  }
  if (READ_METHODS.has(verb)) {
    siteOfPath(pathname); // still rejects dot segments and malformed escapes
    return u.href;
  }
  if (tricky)
    throw new SiteGuardError(`Refusing ${verb} ${pathname}: escaped ".", "/" or "\\" in a write path. Nothing was sent.`);
  const segments = pathname.slice(1).split("/");
  for (const segment of segments) {
    const decoded = decodeSegment(segment);
    if (decoded === "" || decoded === "." || decoded === ".." || decoded.includes("/") || decoded.includes("\\"))
      throw new SiteGuardError(`Refusing ${verb} ${pathname}: empty, dot or separator segment in a write path. Nothing was sent.`);
    // Only plain segments: no ";" path parameters (a Java backend strips ";..." and could resolve "..;" upwards).
    if (!/^[A-Za-z0-9_.:-]+$/.test(decoded))
      throw new SiteGuardError(`Refusing ${verb} ${pathname}: unexpected character in a write path segment. Nothing was sent.`);
  }
  const target = siteOfPath(pathname);
  if (!target)
    throw new SiteGuardError(
      `Refusing ${verb} ${pathname}: writes are allowed only inside site "${HOME.name}" (${HOME.internalReference}). Nothing was sent.`,
    );
  const writable =
    target.api === "classic"
      ? WRITABLE_SITES.some((site) => site.internalReference === target.site)
      : WRITABLE_SITES.some((site) => site.id === target.site);
  if (!writable) throw readOnlyError(target.site);
  return u.href;
}

type FetchInput = string | URL | Request;

/**
 * Wrap fetch so every Integration API request passes the site guard on the URL actually sent:
 * writes outside the writable sites, other hosts and path tricks never leave the app.
 */
export function guardedFetch(fetch: (input: FetchInput, init?: RequestInit) => Promise<Response>) {
  return async (input: FetchInput, init?: RequestInit): Promise<Response> => {
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    if (input instanceof Request) {
      guardRequest(method, input.url);
      return fetch(input, init);
    }
    return fetch(guardRequest(method, String(input)), init);
  };
}

/** Integration API paths hold only literal names and id-like values, for reads and writes. */
function checkIntegrationPath(verb: string, pathname: string): void {
  const rest = pathname.slice(`${NETWORK_PREFIX}/integration/`.length).split("/");
  for (const segment of rest)
    if (!INTEGRATION_SEGMENT.test(decodeSegment(segment)))
      throw new SiteGuardError(
        `Refusing ${verb} ${pathname}: Integration API path segment "${segment}" is neither a name nor an id ` +
          `(UUID, 24-hex id, MAC). Nothing was sent.`,
      );
}

/** True for ids the Integration API takes in its path: UUID, 24-hex ObjectId or MAC address. */
export function isIdLike(value: string): boolean {
  return ID_LIKE.test(value);
}

export const ID_PATTERN =
  "^(?:[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}|[0-9A-Fa-f]{24}|(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}|[0-9A-Fa-f]{12})$";
const ID_LIKE = new RegExp(ID_PATTERN);

type Json = unknown;

/**
 * Constrain the Integration API's id path parameters (name ending in "Id", or "mac") to ids
 * (UUID, 24-hex, MAC) in the OpenAPI document, so a value such as "..%2F..%2F<site>%2Fdevices"
 * is rejected by input validation before any URL is built. Returns a patched copy.
 */
export function constrainIdPathParameters<T>(document: T): T {
  const copy = JSON.parse(JSON.stringify(document)) as Json;
  const patch = (parameter: Json) => {
    if (typeof parameter !== "object" || parameter === null) return;
    const p = parameter as { in?: unknown; name?: unknown; schema?: Record<string, unknown> };
    if (p.in !== "path" || typeof p.name !== "string" || !/(?:Id|^id|^mac)$/.test(p.name)) return;
    const schema = p.schema ?? {};
    if (schema.type !== undefined && schema.type !== "string") return;
    if ("$ref" in schema) return;
    p.schema = { ...schema, type: "string", pattern: ID_PATTERN };
  };
  const root = copy as { paths?: Record<string, Record<string, Json>>; components?: { parameters?: Record<string, Json> } };
  for (const parameter of Object.values(root.components?.parameters ?? {})) patch(parameter);
  for (const item of Object.values(root.paths ?? {})) {
    if (typeof item !== "object" || item === null) continue;
    for (const [key, value] of Object.entries(item)) {
      if (key === "parameters" && Array.isArray(value)) value.forEach(patch);
      else if (typeof value === "object" && value !== null && Array.isArray((value as { parameters?: unknown }).parameters))
        ((value as { parameters: Json[] }).parameters).forEach(patch);
    }
  }
  return copy as T;
}
