// What a pairing code carries (#230's contract, docs/design/phone-desktop-api.md):
// the QR is JSON {version:1,address:"http://100.x.x.x:4479",code:"XXXX-XXXX"}; Enter code types the same two.

export const DESKTOP_PORT = 4479;

export type PairingCode = { address: string; code: string };

const CODE = /^[A-Z0-9]{4}-[A-Z0-9]{4}$/;

/** "abcd efgh", "ABCDEFGH" or "abcd-efgh" become "ABCD-EFGH"; anything else is null. */
export function normalizeCode(input: string): string | null {
  const bare = input.toUpperCase().replace(/[\s-]/g, '');
  if (!/^[A-Z0-9]{8}$/.test(bare)) return null;
  const code = `${bare.slice(0, 4)}-${bare.slice(4)}`;
  return CODE.test(code) ? code : null;
}

/**
 * The desktop's phone listener as an origin. Accepts what the desktop shows ("http://100.x.x.x:4479"),
 * a bare host or IP, or a host with its port. Only http on the tailnet: Tailscale encrypts the transport.
 */
export function normalizeAddress(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' || !url.hostname || url.username || url.password) return null;
  // The desktop listener binds only a Tailscale address. Never send a pairing
  // code or bearer token to a public HTTP endpoint from an arbitrary QR code.
  const ip = /^100\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(url.hostname);
  if (!(ip && Number(ip[1]) >= 64 && Number(ip[1]) <= 127) &&
    !/^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/i.test(url.hostname)) return null;
  if (url.pathname !== '/' && url.pathname !== '') return null;
  if (url.search || url.hash) return null;
  const port = url.port || String(DESKTOP_PORT);
  return `http://${url.hostname}:${port}`;
}

/** The scanned QR code, or null when it isn't a Wayfinder pairing code. */
export function parsePairingPayload(data: string): PairingCode | null {
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const { version, address, code } = value as Record<string, unknown>;
  if (version !== 1 || typeof address !== 'string' || typeof code !== 'string') return null;
  const origin = normalizeAddress(address);
  const exact = normalizeCode(code);
  return origin && exact ? { address: origin, code: exact } : null;
}

/** What Settings → Desktop shows under "Through Tailscale": the host without the scheme. */
export function addressLabel(address: string): string {
  return address.replace(/^http:\/\//, '');
}
