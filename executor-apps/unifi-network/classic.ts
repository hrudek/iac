// Client for the classic UniFi Network controller API on a UniFi OS Server.
//
// UniFi OS signs in at /api/auth/login and answers with a TOKEN cookie and an
// X-CSRF-Token header; every write must repeat the CSRF token. The Network
// application is behind /proxy/network: classic endpoints under /api/s/{site}/
// (answers {meta: {rc, msg}, data: [...]}) and newer ones under /v2/api/site/{site}/.
//
// No `apps` import here, so the client and the write flow are unit-tested with
// a fake fetch (executor-apps/tests/).
import { HOME, HOST, NETWORK, ORIGIN, SiteGuardError, WRITABLE_SITES, assertWritableSite, guardRequest } from "./sites.js";

export { HOST, NETWORK, ORIGIN };
export const LOGIN_URL = `${ORIGIN}/api/auth/login`;
export const LOGOUT_URL = `${ORIGIN}/api/auth/logout`;

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface Session {
  readonly cookie: string;
  readonly csrf: string;
}

export class UnifiApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "UnifiApiError";
    this.status = status;
    this.code = code;
  }
}

function base64UrlDecode(value: string): string {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  return atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
}

/** The CSRF token UniFi OS embeds in the TOKEN JWT, for responses without the header. */
export function csrfFromToken(cookie: string): string | undefined {
  const token = /(?:^|;\s*)TOKEN=([^;]+)/.exec(cookie)?.[1];
  const payload = token?.split(".")[1];
  if (!payload) return undefined;
  try {
    const parsed: unknown = JSON.parse(base64UrlDecode(payload));
    const csrf = (parsed as { csrfToken?: unknown }).csrfToken;
    return typeof csrf === "string" && csrf !== "" ? csrf : undefined;
  } catch {
    return undefined;
  }
}

function setCookies(response: Response): string[] {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  if (typeof headers.getSetCookie === "function") return headers.getSetCookie();
  const single = response.headers.get("set-cookie");
  return single ? [single] : [];
}

/**
 * Sign in with a local UniFi OS admin. `username` and `password` may be Executor credential
 * handles; Executor replaces them in the JSON body on the way to the declared host.
 */
export async function login(
  fetch: Fetch,
  credentials: { username: string; password: string },
  signal?: AbortSignal,
): Promise<Session> {
  const response = await fetch(LOGIN_URL, {
    method: "POST",
    signal,
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      username: credentials.username,
      password: credentials.password,
      rememberMe: false,
    }),
  });
  if (response.status === 401 || response.status === 403)
    throw new UnifiApiError(
      response.status,
      "login_refused",
      "UniFi refused the username or password. Check the local admin account (no 2FA, local access).",
    );
  if (response.status === 429)
    throw new UnifiApiError(429, "rate_limited", "UniFi is rate-limiting sign-ins. Try again later.");
  if (!response.ok)
    throw new UnifiApiError(response.status, "login_failed", `UniFi sign-in failed with status ${response.status}.`);
  const cookie = setCookies(response)
    .map((header) => header.split(";", 1)[0]!.trim())
    .filter((pair) => /^[^=]+=.+$/.test(pair))
    .filter((pair, index, all) => all.indexOf(pair) === index)
    .join("; ");
  if (!cookie.includes("TOKEN="))
    throw new UnifiApiError(response.status, "no_session", "UniFi sign-in returned no TOKEN cookie.");
  const csrf = response.headers.get("x-csrf-token") ?? csrfFromToken(cookie);
  if (!csrf) throw new UnifiApiError(response.status, "no_csrf", "UniFi sign-in returned no CSRF token.");
  return { cookie, csrf };
}

export interface ClassicClientOptions {
  readonly fetch: Fetch;
  readonly signal?: AbortSignal;
  /** The current session, usually from a cache that signs in when empty. */
  readonly session: () => Promise<Session>;
  /** Drop the cached session so the next `session()` signs in again. */
  readonly renew: () => Promise<void>;
}

const NOT_FOUND_CODES = new Set(["api.err.UnknownUser", "api.err.UnknownDevice", "api.err.NotFound", "api.err.ObjectNotFound"]);

export class ClassicClient {
  private readonly options: ClassicClientOptions;
  constructor(options: ClassicClientOptions) {
    this.options = options;
  }

  /**
   * Send one request to the Network application. `path` is relative to /proxy/network and starts
   * with /api/ or /v2/api/. The site guard runs first: a write outside a writable site throws
   * before any request, including sign-in.
   */
  async request(method: string, path: string, body?: unknown): Promise<unknown> {
    if (!/^\/(?:v2\/)?api\//.test(path)) throw new Error(`Path must start with /api/ or /v2/api/: ${path}`);
    const verb = method.toUpperCase();
    const write = verb !== "GET";
    for (let attempt = 0; ; attempt++) {
      // The site guard on the exact URL sent, on every attempt (also after signing in again).
      const url = guardRequest(verb, `${NETWORK}${path}`);
      const session = await this.options.session();
      const headers: Record<string, string> = { accept: "application/json", cookie: session.cookie };
      if (write) headers["x-csrf-token"] = session.csrf;
      if (body !== undefined) headers["content-type"] = "application/json";
      const response = await this.options.fetch(url, {
        method: verb,
        signal: this.options.signal,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      // An expired session or a stale CSRF token: sign in again once. A refused request changed nothing.
      if ((response.status === 401 || (write && response.status === 403)) && attempt === 0) {
        await this.options.renew();
        continue;
      }
      return parseResponse(response, method, path);
    }
  }

  get(path: string): Promise<unknown> {
    return this.request("GET", path);
  }

  /** GET that returns undefined when the controller says the object does not exist. */
  async getOptional(path: string): Promise<unknown> {
    try {
      const data = await this.get(path);
      return Array.isArray(data) ? data[0] : data;
    } catch (error) {
      if (error instanceof UnifiApiError && (error.status === 404 || NOT_FOUND_CODES.has(error.code))) return undefined;
      throw error;
    }
  }

  async list(path: string): Promise<unknown[]> {
    const data = await this.get(path);
    return Array.isArray(data) ? data : [data];
  }
}

async function parseResponse(response: Response, method: string, path: string): Promise<unknown> {
  const text = await response.text();
  let parsed: unknown = undefined;
  if (text !== "") {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = undefined;
    }
  }
  const meta = (parsed as { meta?: { rc?: unknown; msg?: unknown } } | undefined)?.meta;
  const errorBody = parsed as { message?: unknown; code?: unknown; errorCode?: unknown } | undefined;
  const code =
    (typeof meta?.msg === "string" && meta.msg) ||
    (typeof errorBody?.code === "string" && errorBody.code) ||
    (typeof errorBody?.errorCode === "string" && errorBody.errorCode) ||
    `http_${response.status}`;
  if (!response.ok || meta?.rc === "error") {
    const detail = typeof errorBody?.message === "string" ? `: ${errorBody.message}` : "";
    throw new UnifiApiError(
      response.status,
      code,
      `UniFi ${method.toUpperCase()} ${path} failed with ${response.status} ${code}${detail}`,
    );
  }
  if (parsed === undefined) return text === "" ? null : text;
  if (meta !== undefined && "data" in (parsed as object)) return (parsed as { data: unknown }).data;
  return parsed;
}

/** Make sure the short site name really is the allow-listed site on this controller. */
export async function verifyWritableSite(client: ClassicClient, reference: string): Promise<void> {
  const allowed = WRITABLE_SITES.find((site) => site.internalReference === reference);
  if (!allowed) throw new SiteGuardError(`Site ${reference} is not writable.`);
  const sites = (await client.list("/api/self/sites")) as { name?: unknown; desc?: unknown }[];
  const site = sites.find((entry) => entry.name === reference);
  if (!site || site.desc !== allowed.name)
    throw new SiteGuardError(
      `Site ${reference} on the controller is ${site ? `"${String(site.desc)}"` : "missing"}, ` +
        `not "${allowed.name}". Refusing to write; check WRITABLE_SITES in sites.ts.`,
    );
}

export interface MutationResult {
  readonly site: string;
  readonly siteName: string;
  readonly action: string;
  /** The object before the change: keep it as the backup. null when it did not exist. */
  readonly before: unknown;
  /** The object read back after the change. null when it no longer exists. */
  readonly after: unknown;
  /** What the controller answered to the write itself. */
  readonly response: unknown;
}

/**
 * The flow every write tool uses: guard the site, confirm the site's identity on the controller,
 * read the current object as the backup, write, and read the object back.
 */
export async function mutate(
  client: ClassicClient,
  options: {
    readonly site: string;
    readonly action: string;
    readonly read: () => Promise<unknown>;
    readonly write: (before: unknown) => Promise<unknown>;
    /** Read the object after the write when it differs from `read`, such as after a create. */
    readonly readAfter?: (response: unknown) => Promise<unknown>;
  },
): Promise<MutationResult> {
  const site = assertWritableSite(options.site);
  await verifyWritableSite(client, site);
  const before = await options.read();
  const response = await options.write(before ?? null);
  const after = await (options.readAfter ? options.readAfter(response) : options.read());
  return {
    site,
    siteName: WRITABLE_SITES.find((s) => s.internalReference === site)?.name ?? HOME.name,
    action: options.action,
    before: before ?? null,
    after: after ?? null,
    response: response ?? null,
  };
}

const COLLECTION = /^[a-z][a-z0-9_]{0,63}$/;
const OBJECT_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function checkCollection(collection: string): string {
  if (!COLLECTION.test(collection)) throw new Error(`Invalid collection name: ${collection}`);
  return collection;
}

/**
 * Collections the generic rest.create/update/delete tools may write. Site-scoped only: `setting`
 * also holds controller-wide `super_*` objects, and admin/account collections stay out.
 */
export const WRITABLE_COLLECTIONS: readonly string[] = [
  "user",
  "usergroup",
  "networkconf",
  "portforward",
  "firewallrule",
  "firewallgroup",
  "wlanconf",
  "routing",
  "dynamicdns",
  "device",
  "tag",
  "portconf",
  "dhcpoption",
];

export function checkWritableCollection(collection: string): string {
  checkCollection(collection);
  if (!WRITABLE_COLLECTIONS.includes(collection))
    throw new Error(
      `Collection "${collection}" is not writable through the generic rest tools. Allowed: ${WRITABLE_COLLECTIONS.join(", ")}.`,
    );
  return collection;
}

export function checkId(id: string): string {
  if (!OBJECT_ID.test(id)) throw new Error(`Invalid object id: ${id}`);
  return id;
}

export function restPath(site: string, collection: string, id?: string): string {
  const base = `/api/s/${encodeURIComponent(site)}/rest/${checkCollection(collection)}`;
  return id === undefined ? base : `${base}/${checkId(id)}`;
}

/** Validate a caller-supplied path for the read-only passthrough. */
export function checkReadPath(path: string): string {
  if (!/^\/(?:v2\/)?api\/[A-Za-z0-9_\-./:]*(?:\?[A-Za-z0-9_\-.=&%,:]*)?$/.test(path))
    throw new Error(
      "Path must be relative to /proxy/network and start with /api/ or /v2/api/, such as /api/s/s9humrm0/stat/health, " +
        "without escapes (%) in the path.",
    );
  const pathname = path.split("?", 1)[0]!;
  if (/(?:^|\/)\.\.?(?:\/|$)/.test(pathname)) throw new Error("Path must not contain . or .. segments.");
  if (pathname.includes("//")) throw new Error("Path must not contain empty segments (//).");
  const normalized = new URL(`${NETWORK}${pathname}`).pathname;
  if (!normalized.startsWith("/proxy/network/api/") && !normalized.startsWith("/proxy/network/v2/api/"))
    throw new Error("Path must stay under /proxy/network/api/ or /proxy/network/v2/api/.");
  const decoded = decodeURIComponent(normalized);
  if (/(?:^|\/)(?:logout|cmd|upd|set|group)(?:\/|$)/i.test(decoded))
    throw new Error("Path must not call logout, cmd, upd, set or group endpoints.");
  return path;
}
