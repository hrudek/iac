// Small IPv4 and MAC helpers for input validation. No imports, unit-tested.

export function parseIPv4(value: string): number | undefined {
  const parts = value.trim().split(".");
  if (parts.length !== 4) return undefined;
  let result = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return undefined;
    const octet = Number(part);
    if (octet > 255) return undefined;
    result = result * 256 + octet;
  }
  return result;
}

export function isIPv4(value: string): boolean {
  return parseIPv4(value) !== undefined;
}

/** Parse "10.8.10.1/24" into network address, prefix and broadcast address (as numbers). */
export function parseCidr(cidr: string): { network: number; prefix: number; broadcast: number } | undefined {
  const [address, prefixText] = cidr.trim().split("/");
  if (address === undefined || prefixText === undefined || !/^\d{1,2}$/.test(prefixText)) return undefined;
  const ip = parseIPv4(address);
  const prefix = Number(prefixText);
  if (ip === undefined || prefix > 32) return undefined;
  const size = 2 ** (32 - prefix);
  const network = Math.floor(ip / size) * size;
  return { network, prefix, broadcast: network + size - 1 };
}

/** True when `ip` is a usable host address inside `cidr` (not the network or broadcast address). */
export function isHostInCidr(ip: string, cidr: string): boolean {
  const address = parseIPv4(ip);
  const net = parseCidr(cidr);
  if (address === undefined || net === undefined) return false;
  if (net.prefix >= 31) return address >= net.network && address <= net.broadcast;
  return address > net.network && address < net.broadcast;
}

/** Lower-case colon-separated MAC, or undefined when `value` is not a MAC address. */
export function normalizeMac(value: string): string | undefined {
  const hex = value.trim().toLowerCase().replace(/[^0-9a-f]/g, "");
  if (hex.length !== 12 || !/^[0-9a-f:\-. ]+$/i.test(value.trim())) return undefined;
  return hex.match(/../g)!.join(":");
}
