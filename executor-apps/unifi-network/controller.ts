// Tools over the classic UniFi Network controller API: what the Integration API lacks
// (DHCP reservations, network DHCP settings, device IP config, firewall, port forwards).
//
// Every write tool: needs approval, passes the site guard (sites.ts) before any request,
// returns `before` (the backup) and `after` (read back after the change).
import {
  array,
  boolean,
  json,
  mutation,
  number,
  object,
  query,
  record,
  router,
  string,
  type MutationContext,
  type QueryContext,
} from "apps";
import { always } from "apps/operations/approval";
import {
  ClassicClient,
  HOST,
  checkCollection,
  checkWritableCollection,
  checkId,
  checkReadPath,
  login,
  mutate,
  restPath,
  UnifiApiError,
  type Session,
} from "./classic.js";
import { checkIpConfigTarget, sanitize, withIdentity } from "./writes.js";
import { isHostInCidr, isIPv4, normalizeMac, parseCidr, parseIPv4 } from "./net.js";
import { requirements } from "./provider.js";
import { HOME, KNOWN_SITES, WRITABLE_SITES, resolveSite } from "./sites.js";

type Requirements = typeof requirements;
type Ctx = QueryContext<Requirements, "app"> | MutationContext<Requirements, "app">;
type Obj = Record<string, unknown>;

const SessionSchema = object({ cookie: string(), csrf: string() });

function clientFor(ctx: Ctx): ClassicClient {
  const accounts = ctx.app.accounts.controller;
  if (accounts.length === 0)
    throw new Error(
      "No UniFi controller account is linked to this app. Ask an app manager to connect the `controller` " +
        "requirement with the local UniFi admin (see executor-apps/README.md).",
    );
  if (accounts.length > 1)
    throw new Error("More than one UniFi controller account is linked. Unlink all but one.");
  const account = accounts[0]!;
  const sessions = ctx.cache.forAccount(account);
  const key = ["classic-session", HOST];
  return new ClassicClient({
    fetch: ctx.fetch,
    signal: ctx.signal,
    session: (): Promise<Session> =>
      sessions.get({
        key,
        schema: SessionSchema,
        freshFor: "15 minutes",
        load: ({ fetch, signal }) => login(fetch, account.fields, signal),
      }),
    renew: () => sessions.invalidate(key),
  });
}

// ---- inputs ---------------------------------------------------------------------------------

const site = string({
  description:
    `Site: internalReference ("${HOME.internalReference}"), Integration API id or name. ` +
    `Defaults to the home network "${HOME.name}". Only "${WRITABLE_SITES.map((s) => s.name).join('", "')}" can be changed.`,
}).default(HOME.internalReference);
const mac = string({ description: "MAC address, such as aa:bb:cc:dd:ee:ff." });
const id = string({ description: "The object's _id." });
const full = boolean({ description: "Return every field instead of a compact summary." }).default(false);
const changes = record(json());

function macOf(value: string): string {
  const normalized = normalizeMac(value);
  if (!normalized) throw new Error(`Not a MAC address: ${value}`);
  return normalized;
}

function ipv4(value: string, label: string): string {
  if (!isIPv4(value)) throw new Error(`${label} is not an IPv4 address: ${value}`);
  return value.trim();
}

function pick(object: unknown, keys: readonly string[]): Obj {
  const source = (object ?? {}) as Obj;
  const result: Obj = {};
  for (const key of keys) if (source[key] !== undefined) result[key] = source[key];
  return result;
}

function idOf(object: unknown, what: string): string {
  const value = (object as Obj | undefined)?._id;
  if (typeof value !== "string") throw new Error(`${what} not found.`);
  return checkId(value);
}

// ---- shared REST helpers ----------------------------------------------------------------------

async function restGet(client: ClassicClient, ref: string, collection: string, objectId: string) {
  return client.getOptional(restPath(ref, collection, objectId));
}

/** PUT the whole object with `changes` merged in, as the UniFi UI does. */
async function restUpdate(client: ClassicClient, input: { site: string; collection: string; id: string; changes: Obj }) {
  const ref = resolveSite(input.site);
  const changes = sanitize(input.changes);
  const path = restPath(ref, input.collection, input.id);
  return mutate(client, {
    site: input.site,
    action: `update ${input.collection}/${input.id}`,
    read: () => restGet(client, ref, input.collection, input.id),
    write: async (before) => {
      if (before === null) throw new Error(`${input.collection}/${input.id} not found in site ${ref}.`);
      return client.request("PUT", path, withIdentity({ ...(before as Obj), ...changes }, input.id, before));
    },
  });
}

async function restCreate(client: ClassicClient, input: { site: string; collection: string; data: Obj }) {
  const ref = resolveSite(input.site);
  const data = sanitize(input.data);
  return mutate(client, {
    site: input.site,
    action: `create ${input.collection}`,
    read: async () => null,
    write: () => client.request("POST", restPath(ref, input.collection), data),
    readAfter: async (response) => {
      const created = Array.isArray(response) ? response[0] : response;
      const createdId = (created as Obj | undefined)?._id;
      return typeof createdId === "string" ? restGet(client, ref, input.collection, createdId) : created;
    },
  });
}

async function restDelete(client: ClassicClient, input: { site: string; collection: string; id: string }) {
  const ref = resolveSite(input.site);
  return mutate(client, {
    site: input.site,
    action: `delete ${input.collection}/${input.id}`,
    read: () => restGet(client, ref, input.collection, input.id),
    write: async (before) => {
      if (before === null) throw new Error(`${input.collection}/${input.id} not found in site ${ref}.`);
      return client.request("DELETE", restPath(ref, input.collection, input.id));
    },
  });
}

async function restList(client: ClassicClient, siteInput: string, collection: string) {
  return client.list(restPath(resolveSite(siteInput), collection));
}

// ---- clients and reservations -----------------------------------------------------------------

const CLIENT_SUMMARY = [
  "_id", "mac", "name", "hostname", "note", "ip", "fixed_ip", "use_fixedip", "network", "network_id",
  "is_wired", "oui", "last_seen", "first_seen", "noted", "blocked", "ap_mac", "sw_mac", "sw_port",
] as const;

function userPath(ref: string, address: string) {
  return `/api/s/${encodeURIComponent(ref)}/stat/user/${address}`;
}

async function networks(client: ClassicClient, ref: string): Promise<Obj[]> {
  return (await client.list(restPath(ref, "networkconf"))) as Obj[];
}

/** Find the LAN a fixed IP belongs to and check it fits and is not already reserved by another client. */
async function checkReservation(client: ClassicClient, ref: string, address: string, ip: string, networkId?: string) {
  const all = await networks(client, ref);
  const lans = all.filter((n) => typeof n.ip_subnet === "string");
  const network = networkId
    ? all.find((n) => n._id === networkId)
    : lans.find((n) => isHostInCidr(ip, n.ip_subnet as string));
  if (!network)
    throw new Error(
      networkId ? `Network ${networkId} not found in site ${ref}.` : `No network of site ${ref} contains ${ip}.`,
    );
  const subnet = network.ip_subnet as string | undefined;
  if (!subnet || !isHostInCidr(ip, subnet))
    throw new Error(`${ip} is not a host address in network "${String(network.name)}" (${String(subnet)}).`);
  const gateway = subnet.split("/")[0]!;
  if (parseIPv4(gateway) === parseIPv4(ip)) throw new Error(`${ip} is the gateway of "${String(network.name)}".`);
  const users = (await client.list(restPath(ref, "user"))) as Obj[];
  const taken = users.find(
    (u) => u.use_fixedip === true && u.fixed_ip === ip && u.network_id === network._id && u.mac !== address,
  );
  if (taken)
    throw new Error(`${ip} is already reserved for ${String(taken.mac)} (${String(taken.name ?? taken.hostname ?? "")}).`);
  return network;
}

/** group/user answers [{meta: {rc, msg}, data: [user]}]; surface an inner error. */
function createdUser(response: unknown): unknown {
  const first = Array.isArray(response) ? (response[0] as Obj | undefined) : undefined;
  const meta = first?.meta as { rc?: unknown; msg?: unknown } | undefined;
  if (meta?.rc === "error") throw new UnifiApiError(400, String(meta.msg), `UniFi refused the client: ${String(meta.msg)}`);
  return response;
}

const clients = router(
  {
    listActive: query(
      { description: "List clients connected now (stat/sta).", input: object({ site, full }) },
      async (ctx: Ctx, input) => {
        const data = await clientFor(ctx).list(`/api/s/${resolveSite(input.site)}/stat/sta`);
        return input.full ? data : data.map((c) => pick(c, CLIENT_SUMMARY));
      },
    ),
    listKnown: query(
      {
        description: "List known clients (rest/user), with their fixed IP / DHCP reservation, name and note.",
        input: object({
          site,
          full,
          fixedIpOnly: boolean({ description: "Only clients with a fixed IP (DHCP reservation)." }).default(false),
        }),
      },
      async (ctx: Ctx, input) => {
        const data = (await restList(clientFor(ctx), input.site, "user")) as Obj[];
        const selected = input.fixedIpOnly ? data.filter((c) => c.use_fixedip === true) : data;
        return input.full ? selected : selected.map((c) => pick(c, CLIENT_SUMMARY));
      },
    ),
    get: query(
      { description: "Read one known client by MAC (stat/user/{mac}); null when unknown.", input: object({ site, mac }) },
      async (ctx: Ctx, input) =>
        (await clientFor(ctx).getOptional(userPath(resolveSite(input.site), macOf(input.mac)))) ?? null,
    ),
    setFixedIp: mutation(
      {
        description:
          "Create or change a client's fixed IP (DHCP reservation). Creates the known client when the MAC is new. " +
          "Checks the IP is a host address of the network and not reserved for another client. Returns before/after.",
        input: object({
          site,
          mac,
          ip: string({ description: "The fixed IPv4 address." }),
          networkId: string({ description: "Network _id; default: the network whose subnet contains ip." }).optional(),
          name: string({ description: "Client alias." }).optional(),
          note: string().optional(),
        }),
        approval: always(),
      },
      async (ctx: Ctx, input) => {
        const client = clientFor(ctx);
        const ref = resolveSite(input.site);
        const address = macOf(input.mac);
        const ip = ipv4(input.ip, "ip");
        return mutate(client, {
          site: input.site,
          action: `set fixed IP ${ip} for ${address}`,
          read: () => client.getOptional(userPath(ref, address)),
          write: async (before) => {
            const network = await checkReservation(client, ref, address, ip, input.networkId);
            const fields: Obj = { use_fixedip: true, fixed_ip: ip, network_id: network._id };
            if (input.name !== undefined) fields.name = input.name;
            if (input.note !== undefined) fields.note = input.note;
            if (before === null)
              return createdUser(
                await client.request("POST", `/api/s/${ref}/group/user`, { objects: [{ data: { mac: address, ...fields } }] }),
              );
            const userId = idOf(before, `Client ${address}`);
            return client.request("PUT", restPath(ref, "user", userId), withIdentity(fields, userId, before));
          },
        });
      },
    ),
    removeFixedIp: mutation(
      {
        description: "Remove a client's fixed IP (DHCP reservation): use_fixedip=false. The client stays known. Returns before/after.",
        input: object({ site, mac }),
        approval: always(),
      },
      async (ctx: Ctx, input) => {
        const client = clientFor(ctx);
        const ref = resolveSite(input.site);
        const address = macOf(input.mac);
        return mutate(client, {
          site: input.site,
          action: `remove fixed IP of ${address}`,
          read: () => client.getOptional(userPath(ref, address)),
          write: async (before) => {
            const userId = idOf(before, `Client ${address}`);
            return client.request("PUT", restPath(ref, "user", userId), withIdentity({ use_fixedip: false }, userId, before));
          },
        });
      },
    ),
    update: mutation(
      {
        description: "Change a known client's name, note or other rest/user fields. Returns before/after.",
        input: object({
          site,
          mac,
          name: string().optional(),
          note: string().optional(),
          changes: changes.optional(),
        }),
        approval: always(),
      },
      async (ctx: Ctx, input) => {
        const client = clientFor(ctx);
        const ref = resolveSite(input.site);
        const address = macOf(input.mac);
        const fields: Obj = sanitize(input.changes ?? {});
        if (input.name !== undefined) fields.name = input.name;
        if (input.note !== undefined) fields.note = input.note;
        if (Object.keys(fields).length === 0) throw new Error("Nothing to change.");
        return mutate(client, {
          site: input.site,
          action: `update client ${address}`,
          read: () => client.getOptional(userPath(ref, address)),
          write: async (before) => {
            const userId = idOf(before, `Client ${address}`);
            return client.request("PUT", restPath(ref, "user", userId), withIdentity(fields, userId, before));
          },
        });
      },
    ),
    forget: mutation(
      {
        description: "Forget a known client (cmd/stamgr forget-sta): deletes its alias, note and reservation. Returns before/after.",
        input: object({ site, mac }),
        approval: always(),
      },
      async (ctx: Ctx, input) => {
        const client = clientFor(ctx);
        const ref = resolveSite(input.site);
        const address = macOf(input.mac);
        return mutate(client, {
          site: input.site,
          action: `forget client ${address}`,
          read: () => client.getOptional(userPath(ref, address)),
          write: async (before) => {
            if (before === null) throw new Error(`Client ${address} is not known in site ${ref}.`);
            return client.request("POST", `/api/s/${ref}/cmd/stamgr`, { cmd: "forget-sta", macs: [address] });
          },
        });
      },
    ),
  },
  { title: "Clients", description: "Known clients, fixed IPs and DHCP reservations (classic API)." },
);

// ---- networks ---------------------------------------------------------------------------------

const NETWORK_SUMMARY = [
  "_id", "name", "purpose", "vlan", "vlan_enabled", "ip_subnet", "networkgroup", "enabled",
  "dhcpd_enabled", "dhcpd_start", "dhcpd_stop", "dhcpd_leasetime", "dhcpd_dns_enabled",
  "dhcpd_dns_1", "dhcpd_dns_2", "dhcpd_dns_3", "dhcpd_dns_4", "dhcpd_gateway_enabled", "domain_name",
] as const;

const networksRouter = router(
  {
    list: query(
      { description: "List networks (rest/networkconf) with subnet, VLAN, DHCP range and DHCP DNS.", input: object({ site, full }) },
      async (ctx: Ctx, input) => {
        const data = await restList(clientFor(ctx), input.site, "networkconf");
        return input.full ? data : data.map((n) => pick(n, NETWORK_SUMMARY));
      },
    ),
    get: query(
      { description: "Read one network (rest/networkconf/{id}).", input: object({ site, id }) },
      async (ctx: Ctx, input) =>
        (await restGet(clientFor(ctx), resolveSite(input.site), "networkconf", checkId(input.id))) ?? null,
    ),
    setDhcp: mutation(
      {
        description:
          "Change a network's DHCP server: on/off, range, lease time and the DNS servers handed out " +
          "(empty dnsServers = the gateway / automatic). Validates addresses against the subnet. Returns before/after.",
        input: object({
          site,
          id,
          enabled: boolean().optional(),
          start: string({ description: "First address of the DHCP range." }).optional(),
          stop: string({ description: "Last address of the DHCP range." }).optional(),
          dnsServers: array(string()).optional(),
          leaseTimeSeconds: number().optional(),
        }),
        approval: always(),
      },
      async (ctx: Ctx, input) => {
        const client = clientFor(ctx);
        const ref = resolveSite(input.site);
        const networkId = checkId(input.id);
        return mutate(client, {
          site: input.site,
          action: `set DHCP of network ${networkId}`,
          read: () => restGet(client, ref, "networkconf", networkId),
          write: async (before) => {
            if (before === null) throw new Error(`Network ${networkId} not found in site ${ref}.`);
            const current = before as Obj;
            const subnet = String(current.ip_subnet ?? "");
            if (!parseCidr(subnet)) throw new Error(`Network ${String(current.name)} has no IPv4 subnet.`);
            const next: Obj = {};
            if (input.enabled !== undefined) next.dhcpd_enabled = input.enabled;
            for (const [key, value] of [["dhcpd_start", input.start], ["dhcpd_stop", input.stop]] as const) {
              if (value === undefined) continue;
              if (!isHostInCidr(ipv4(value, key), subnet)) throw new Error(`${value} is outside ${subnet}.`);
              next[key] = value.trim();
            }
            const start = parseIPv4(String(next.dhcpd_start ?? current.dhcpd_start ?? ""));
            const stop = parseIPv4(String(next.dhcpd_stop ?? current.dhcpd_stop ?? ""));
            if (start !== undefined && stop !== undefined && start > stop) throw new Error("DHCP start is after stop.");
            if (input.dnsServers !== undefined) {
              if (input.dnsServers.length > 4) throw new Error("At most 4 DNS servers.");
              const dns = input.dnsServers.map((server) => ipv4(server, "DNS server"));
              next.dhcpd_dns_enabled = dns.length > 0;
              for (let i = 0; i < 4; i++) next[`dhcpd_dns_${i + 1}`] = dns[i] ?? "";
            }
            if (input.leaseTimeSeconds !== undefined) {
              if (!Number.isInteger(input.leaseTimeSeconds) || input.leaseTimeSeconds < 60)
                throw new Error("leaseTimeSeconds must be an integer of at least 60.");
              next.dhcpd_leasetime = input.leaseTimeSeconds;
            }
            if (Object.keys(next).length === 0) throw new Error("Nothing to change.");
            return client.request("PUT", restPath(ref, "networkconf", networkId), withIdentity({ ...current, ...next }, networkId, before));
          },
        });
      },
    ),
    update: mutation(
      {
        description: "Change any fields of a network (rest/networkconf); the whole object is sent with the changes merged in. Returns before/after.",
        input: object({ site, id, changes }),
        approval: always(),
      },
      async (ctx: Ctx, input) =>
        restUpdate(clientFor(ctx), { site: input.site, collection: "networkconf", id: checkId(input.id), changes: input.changes }),
    ),
  },
  { title: "Networks", description: "Networks / VLANs and their DHCP settings (classic API)." },
);

// ---- devices ----------------------------------------------------------------------------------

const DEVICE_SUMMARY = [
  "_id", "mac", "name", "model", "type", "ip", "state", "adopted", "version", "config_network", "uplink", "last_seen",
] as const;

function devicePath(ref: string, address: string) {
  return `/api/s/${encodeURIComponent(ref)}/stat/device/${address}`;
}

async function deviceMutation(ctx: Ctx, input: { site: string; mac: string }, action: string, body: (before: Obj) => Obj) {
  const client = clientFor(ctx);
  const ref = resolveSite(input.site);
  const address = macOf(input.mac);
  return mutate(client, {
    site: input.site,
    action: `${action} ${address}`,
    read: () => client.getOptional(devicePath(ref, address)),
    write: async (before) => {
      const deviceId = idOf(before, `Device ${address}`);
      return client.request("PUT", restPath(ref, "device", deviceId), withIdentity(body(before as Obj), deviceId, before));
    },
  });
}

const devices = router(
  {
    list: query(
      { description: "List UniFi devices (stat/device) with IP and IP config.", input: object({ site, full }) },
      async (ctx: Ctx, input) => {
        const data = await clientFor(ctx).list(`/api/s/${resolveSite(input.site)}/stat/device`);
        return input.full ? data : data.map((d) => pick(d, DEVICE_SUMMARY));
      },
    ),
    get: query(
      { description: "Read one device by MAC (stat/device/{mac}); null when unknown.", input: object({ site, mac }) },
      async (ctx: Ctx, input) =>
        (await clientFor(ctx).getOptional(devicePath(resolveSite(input.site), macOf(input.mac)))) ?? null,
    ),
    setIpConfig: mutation(
      {
        description:
          "Set a device's management IP (config_network): DHCP, or static with ip, netmask, gateway and DNS. " +
          "A wrong static IP makes the device unreachable. Refuses gateways (UDM, USG, UXG, Cloud Gateway: their " +
          "IP is the WAN/LAN config, not config_network) unless force is true. Returns before/after.",
        input: object({
          site,
          mac,
          mode: string({ description: '"dhcp" or "static".' }),
          ip: string().optional(),
          netmask: string({ description: "Such as 255.255.255.0." }).optional(),
          gateway: string().optional(),
          dns1: string().optional(),
          dns2: string().optional(),
          force: boolean({ description: "Also change a gateway device. Only when the user explicitly asks." }).default(false),
        }),
        approval: always(),
      },
      async (ctx: Ctx, input) => {
        let config: Obj;
        if (input.mode === "dhcp") config = { type: "dhcp" };
        else if (input.mode !== "static") throw new Error('mode must be "dhcp" or "static".');
        else {
          if (!input.ip || !input.netmask || !input.gateway) throw new Error("Static mode needs ip, netmask and gateway.");
          config = {
            type: "static",
            ip: ipv4(input.ip, "ip"),
            netmask: ipv4(input.netmask, "netmask"),
            gateway: ipv4(input.gateway, "gateway"),
          };
          if (input.dns1) config.dns1 = ipv4(input.dns1, "dns1");
          if (input.dns2) config.dns2 = ipv4(input.dns2, "dns2");
        }
        return deviceMutation(ctx, input, "set IP config of", (before) => {
          checkIpConfigTarget(before, input.force);
          return { config_network: { ...((before.config_network as Obj | undefined) ?? {}), ...config } };
        });
      },
    ),
    update: mutation(
      {
        description: "Change fields of a device (rest/device/{id}), such as name or LED settings. Returns before/after.",
        input: object({ site, mac, changes }),
        approval: always(),
      },
      async (ctx: Ctx, input) => {
        const fields = sanitize(input.changes);
        return deviceMutation(ctx, input, "update device", () => fields);
      },
    ),
  },
  { title: "Devices", description: "UniFi devices and their management IP (classic API)." },
);

// ---- firewall and port forwards ---------------------------------------------------------------

function v2Path(ref: string, rest: string) {
  return `/v2/api/site/${encodeURIComponent(ref)}/${rest}`;
}

const firewall = router(
  {
    rules: router({
      list: query(
        { description: "List classic firewall rules (rest/firewallrule).", input: object({ site }) },
        async (ctx: Ctx, input) => restList(clientFor(ctx), input.site, "firewallrule"),
      ),
      update: mutation(
        {
          description: "Change a classic firewall rule (rest/firewallrule), such as enabled or action. Returns before/after.",
          input: object({ site, id, changes }),
          approval: always(),
        },
        async (ctx: Ctx, input) =>
          restUpdate(clientFor(ctx), { site: input.site, collection: "firewallrule", id: checkId(input.id), changes: input.changes }),
      ),
    }),
    groups: router({
      list: query(
        { description: "List firewall groups (address and port groups, rest/firewallgroup).", input: object({ site }) },
        async (ctx: Ctx, input) => restList(clientFor(ctx), input.site, "firewallgroup"),
      ),
    }),
    policies: router({
      list: query(
        { description: "List zone-based firewall policies (v2 firewall-policies).", input: object({ site }) },
        async (ctx: Ctx, input) => clientFor(ctx).list(v2Path(resolveSite(input.site), "firewall-policies")),
      ),
      update: mutation(
        {
          description: "Change a zone-based firewall policy; the whole policy is sent with the changes merged in. Returns before/after.",
          input: object({ site, id, changes }),
          approval: always(),
        },
        async (ctx: Ctx, input) => {
          const client = clientFor(ctx);
          const ref = resolveSite(input.site);
          const policyId = checkId(input.id);
          const changes = sanitize(input.changes);
          const read = async () =>
            ((await client.list(v2Path(ref, "firewall-policies"))) as Obj[]).find((p) => p._id === policyId);
          return mutate(client, {
            site: input.site,
            action: `update firewall policy ${policyId}`,
            read,
            write: async (before) => {
              if (before === null) throw new Error(`Firewall policy ${policyId} not found in site ${ref}.`);
              return client.request("PUT", v2Path(ref, `firewall-policies/${policyId}`), withIdentity({ ...(before as Obj), ...changes }, policyId, before));
            },
          });
        },
      ),
    }),
  },
  { title: "Firewall", description: "Classic firewall rules, groups and zone-based policies." },
);

const portForwards = router(
  {
    list: query(
      { description: "List port forwards (rest/portforward).", input: object({ site }) },
      async (ctx: Ctx, input) => restList(clientFor(ctx), input.site, "portforward"),
    ),
    create: mutation(
      {
        description:
          "Create a port forward (rest/portforward), such as {name, enabled, src, dst_port, fwd, fwd_port, proto, pfwd_interface}. Returns after.",
        input: object({ site, data: changes }),
        approval: always(),
      },
      async (ctx: Ctx, input) => restCreate(clientFor(ctx), { site: input.site, collection: "portforward", data: input.data }),
    ),
    update: mutation(
      { description: "Change a port forward. Returns before/after.", input: object({ site, id, changes }), approval: always() },
      async (ctx: Ctx, input) =>
        restUpdate(clientFor(ctx), { site: input.site, collection: "portforward", id: checkId(input.id), changes: input.changes }),
    ),
    delete: mutation(
      { description: "Delete a port forward. Returns before (the backup).", input: object({ site, id }), approval: always() },
      async (ctx: Ctx, input) =>
        restDelete(clientFor(ctx), { site: input.site, collection: "portforward", id: checkId(input.id) }),
    ),
  },
  { title: "Port forwards", description: "Port forwarding on the gateway (classic API)." },
);

// ---- generic ----------------------------------------------------------------------------------

const collection = string({ description: "rest collection, such as user, networkconf, portforward, wlanconf, routing, dynamicdns." });

const rest = router(
  {
    list: query(
      { description: "List any rest/<collection> of a site.", input: object({ site, collection }) },
      async (ctx: Ctx, input) => restList(clientFor(ctx), input.site, checkCollection(input.collection)),
    ),
    create: mutation(
      { description: "Create an object in rest/<collection>. Returns after.", input: object({ site, collection, data: changes }), approval: always() },
      async (ctx: Ctx, input) =>
        restCreate(clientFor(ctx), { site: input.site, collection: checkWritableCollection(input.collection), data: input.data }),
    ),
    update: mutation(
      {
        description: "Change an object in rest/<collection>; the whole object is sent with the changes merged in. Returns before/after.",
        input: object({ site, collection, id, changes }),
        approval: always(),
      },
      async (ctx: Ctx, input) =>
        restUpdate(clientFor(ctx), { ...input, collection: checkWritableCollection(input.collection), id: checkId(input.id) }),
    ),
    delete: mutation(
      { description: "Delete an object in rest/<collection>. Returns before (the backup).", input: object({ site, collection, id }), approval: always() },
      async (ctx: Ctx, input) =>
        restDelete(clientFor(ctx), { ...input, collection: checkWritableCollection(input.collection), id: checkId(input.id) }),
    ),
  },
  { title: "REST", description: "Generic access to the classic API's rest/<collection> objects." },
);

const INSTRUCTIONS = `
Classic UniFi Network controller API (signed in as a local admin). Use it for what the Integration API
tools lack: fixed IPs / DHCP reservations, DHCP range and DNS, device IP config, firewall, port forwards.

Sites (pass as \`site\`; default is the home network):
${KNOWN_SITES.map((s) => `- "${s.name}": internalReference ${s.internalReference}, id ${s.id}`).join("\n")}

Only ${WRITABLE_SITES.map((s) => `"${s.name}"`).join(", ")} can be changed. The app refuses every write to another
site before sending anything (site guard in code), even with approval.

Every write needs approval and returns { before, after }: keep \`before\` as the backup of the object; it
is what to send back to undo the change. Read with list/get first; use \`get\` for any other GET endpoint.
`;

export const controllerTools = router(
  {
    sites: router({
      list: query(
        { description: "List the controller's sites (name = internalReference, desc = display name) and which are writable.", input: object({}) },
        async (ctx: Ctx) => {
          const data = (await clientFor(ctx).list("/api/self/sites")) as Obj[];
          return data.map((s) => ({
            ...pick(s, ["_id", "name", "desc", "role"]),
            writable: WRITABLE_SITES.some((w) => w.internalReference === s.name && w.name === s.desc),
          }));
        },
      ),
    }),
    clients,
    networks: networksRouter,
    devices,
    firewall,
    portForwards,
    rest,
    get: query(
      {
        description:
          "Read-only GET of any Network API path, relative to /proxy/network, such as /api/s/s9humrm0/stat/health, " +
          "/api/s/s9humrm0/rest/wlanconf or /v2/api/site/s9humrm0/trafficroutes.",
        input: object({ path: string({ description: "Starts with /api/ or /v2/api/." }) }),
      },
      async (ctx: Ctx, input) => clientFor(ctx).get(checkReadPath(input.path)),
    ),
  },
  {
    title: "UniFi controller (classic API)",
    description: "Full administration of the self-hosted UniFi Network application; writes only on the home site.",
    instructions: INSTRUCTIONS,
  },
);
