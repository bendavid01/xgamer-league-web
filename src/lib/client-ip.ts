import { isIP } from "node:net";
import { HttpError } from "./api";

/**
 * The client address that rate limits are counted against. One place for every
 * public endpoint (player sign-in, code redemption, registration).
 *
 * Only headers set by infrastructure we trust are read; anything a browser can
 * send itself is ignored.
 *
 * - On Vercel (VERCEL is set): x-vercel-forwarded-for, which Vercel's edge sets
 *   and overwrites. CLIENT_IP_SOURCE is ignored there.
 * - Elsewhere, CLIENT_IP_SOURCE names the trusted proxy setup:
 *   - "xff:N" — N trusted proxies append to X-Forwarded-For (an AWS ALB alone
 *     is 1; Cloudflare in front of an ALB is 2). The client is the Nth address
 *     from the right; everything to its left can be forged by the client.
 *   - "header:NAME" — a single header that the trusted edge always sets and
 *     overwrites (for example cf-connecting-ip, or x-real-ip from nginx).
 *   - "local" — one shared bucket. Only for a machine nobody else can reach.
 * - Unset, outside production (next dev, tests): "local".
 * - Unset in production off Vercel: no trustworthy address, so the endpoint
 *   answers 503 instead of putting every visitor in one shared bucket.
 *
 * IPv6 clients are counted per /64 (one subscriber's network), since a single
 * host can use any address in it. IPv4-mapped IPv6 counts as the IPv4 address.
 */
export type ClientIpSource =
  | { kind: "vercel" }
  | { kind: "xff"; hops: number }
  | { kind: "header"; name: string }
  | { kind: "local" };

const UNAVAILABLE = "Abuse protection is unavailable.";

export function clientIpSource(
  env: Record<string, string | undefined> = process.env,
): ClientIpSource | null {
  if (env.VERCEL) return { kind: "vercel" };
  const raw = env.CLIENT_IP_SOURCE?.trim();
  if (raw) {
    const xff = /^xff:([1-9])$/.exec(raw);
    if (xff) return { kind: "xff", hops: Number(xff[1]) };
    const header = /^header:([A-Za-z0-9-]{1,64})$/.exec(raw);
    if (header) return { kind: "header", name: header[1].toLowerCase() };
    if (raw === "local") return { kind: "local" };
    return null; // A typo must not silently fall back to a shared bucket.
  }
  return env.NODE_ENV === "production" ? null : { kind: "local" };
}

/** One rate-limit bucket per address: IPv4 as is, IPv6 by its /64. */
export function normalizeClientIp(raw: string | null | undefined) {
  let ip = raw?.trim() ?? "";
  // "[2001:db8::1]:443" or "203.0.113.7:51234" from some proxies.
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(ip);
  if (bracketed) ip = bracketed[1];
  else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(ip)) ip = ip.split(":")[0];
  ip = ip.replace(/%.*$/, ""); // zone index
  const version = isIP(ip);
  if (version === 4) return ip;
  if (version !== 6) return null;
  const mapped = /^(?:0{0,4}:){0,5}ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(
    ip.replace(/^::/, "0:"),
  );
  if (mapped && isIP(mapped[1]) === 4) return mapped[1];
  return ipv6Prefix64(ip);
}

function ipv6Prefix64(ip: string) {
  // Expand "a:b::c" (and a trailing embedded IPv4) to eight 16-bit groups.
  let text = ip.toLowerCase();
  const v4 = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(text);
  if (v4) {
    const [a, b, c, d] = v4[1].split(".").map(Number);
    text =
      text.slice(0, -v4[1].length) +
      ((a << 8) | b).toString(16) +
      ":" +
      ((c << 8) | d).toString(16);
  }
  const [head, tail] = text.split("::");
  const left = head ? head.split(":") : [];
  const right = tail !== undefined && tail ? tail.split(":") : [];
  const fill =
    tail !== undefined ? Array(8 - left.length - right.length).fill("0") : [];
  const groups = [...left, ...fill, ...right];
  if (groups.length !== 8) return null;
  return (
    groups
      .slice(0, 4)
      .map((g) => parseInt(g, 16).toString(16))
      .join(":") + "::/64"
  );
}

/** The trusted client address of a request, or a 503 when there is none. */
export function clientIp(
  request: Request,
  env: Record<string, string | undefined> = process.env,
) {
  const source = clientIpSource(env);
  if (!source) throw new HttpError(503, UNAVAILABLE);
  if (source.kind === "local") return "local";
  let raw: string | null | undefined;
  if (source.kind === "vercel")
    raw = request.headers.get("x-vercel-forwarded-for")?.split(",")[0];
  else if (source.kind === "header") raw = request.headers.get(source.name);
  else {
    const chain = (request.headers.get("x-forwarded-for") ?? "")
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
    raw = chain.length >= source.hops ? chain[chain.length - source.hops] : null;
  }
  const ip = normalizeClientIp(raw);
  if (!ip) throw new HttpError(503, UNAVAILABLE);
  return ip;
}
