/**
 * The trusted client address used for every public rate limit
 * (src/lib/client-ip.ts): Vercel, a configured proxy chain or header, and
 * local development. No database.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import {
  clientIp,
  clientIpSource,
  normalizeClientIp,
} from "../src/lib/client-ip";

const req = (headers: Record<string, string>) =>
  new Request("http://localhost:3000/api/player/login", { method: "POST", headers });
const status = (fn: () => unknown) => {
  try {
    fn();
    return 200;
  } catch (error) {
    return (error as { status?: number }).status;
  }
};

test("Vercel: x-vercel-forwarded-for only; client-sent forwarding headers are ignored", () => {
  const env = { VERCEL: "1", NODE_ENV: "production" };
  assert.equal(
    clientIp(req({ "x-vercel-forwarded-for": "203.0.113.7", "x-forwarded-for": "198.51.100.1" }), env),
    "203.0.113.7",
  );
  assert.equal(clientIp(req({ "x-vercel-forwarded-for": "203.0.113.7, 10.0.0.1" }), env), "203.0.113.7");
  // CLIENT_IP_SOURCE can't override Vercel's own header.
  assert.equal(
    clientIp(req({ "x-vercel-forwarded-for": "203.0.113.7", "x-real-ip": "198.51.100.1" }), {
      ...env,
      CLIENT_IP_SOURCE: "header:x-real-ip",
    }),
    "203.0.113.7",
  );
  assert.equal(status(() => clientIp(req({ "x-forwarded-for": "198.51.100.1" }), env)), 503);
  assert.equal(status(() => clientIp(req({ "x-vercel-forwarded-for": "not-an-ip" }), env)), 503);
});

test("behind trusted proxies: the Nth address from the right of X-Forwarded-For", () => {
  // An AWS ALB appends the address it saw; whatever the client sent sits to its left.
  const alb = { NODE_ENV: "production", CLIENT_IP_SOURCE: "xff:1" };
  assert.equal(clientIp(req({ "x-forwarded-for": "203.0.113.7" }), alb), "203.0.113.7");
  assert.equal(clientIp(req({ "x-forwarded-for": "1.1.1.1, 203.0.113.7" }), alb), "203.0.113.7");
  // Cloudflare in front of the ALB: two trusted hops.
  const cf = { NODE_ENV: "production", CLIENT_IP_SOURCE: "xff:2" };
  assert.equal(
    clientIp(req({ "x-forwarded-for": "1.1.1.1, 203.0.113.7, 172.68.0.1" }), cf),
    "203.0.113.7",
  );
  assert.equal(status(() => clientIp(req({ "x-forwarded-for": "172.68.0.1" }), cf)), 503);
  assert.equal(status(() => clientIp(req({}), alb)), 503);
  // A single header the edge overwrites.
  const header = { NODE_ENV: "production", CLIENT_IP_SOURCE: "header:CF-Connecting-IP" };
  assert.equal(clientIp(req({ "cf-connecting-ip": "2001:db8:1:2:3:4:5:6" }), header), "2001:db8:1:2::/64");
  assert.equal(status(() => clientIp(req({ "x-forwarded-for": "203.0.113.7" }), header)), 503);
});

test("no shared bucket in production: unconfigured or mistyped sources answer 503", () => {
  assert.equal(clientIpSource({ NODE_ENV: "production" }), null);
  assert.equal(status(() => clientIp(req({ "x-forwarded-for": "203.0.113.7" }), { NODE_ENV: "production" })), 503);
  for (const typo of ["xff", "xff:0", "xff:10", "header:", "header:x y", "vercel", "LOCAL"])
    assert.equal(clientIpSource({ NODE_ENV: "production", CLIENT_IP_SOURCE: typo }), null, typo);
  // Local development and tests: one local bucket, unless a source is configured.
  assert.equal(clientIp(req({ "x-forwarded-for": "203.0.113.7" }), {}), "local");
  assert.equal(clientIp(req({}), { NODE_ENV: "development" }), "local");
  assert.equal(clientIp(req({}), { NODE_ENV: "production", CLIENT_IP_SOURCE: "local" }), "local");
  assert.equal(
    clientIp(req({ "x-forwarded-for": "203.0.113.7" }), { NODE_ENV: "development", CLIENT_IP_SOURCE: "xff:1" }),
    "203.0.113.7",
  );
});

test("addresses: IPv4 as is, IPv6 per /64, mapped IPv4 unwrapped, junk refused", () => {
  assert.equal(normalizeClientIp(" 203.0.113.7 "), "203.0.113.7");
  assert.equal(normalizeClientIp("203.0.113.7:51234"), "203.0.113.7");
  assert.equal(normalizeClientIp("::ffff:203.0.113.7"), "203.0.113.7");
  assert.equal(normalizeClientIp("0:0:0:0:0:ffff:203.0.113.7"), "203.0.113.7");
  // Two addresses in one /64 share a bucket; another /64 doesn't.
  const a = normalizeClientIp("2001:db8:abcd:12::1");
  assert.equal(a, "2001:db8:abcd:12::/64");
  assert.equal(normalizeClientIp("2001:0DB8:ABCD:0012:ffff:ffff:ffff:ffff"), a);
  assert.equal(normalizeClientIp("[2001:db8:abcd:12::99]:443"), a);
  assert.equal(normalizeClientIp("fe80::1%eth0"), "fe80:0:0:0::/64");
  assert.notEqual(normalizeClientIp("2001:db8:abcd:13::1"), a);
  assert.equal(normalizeClientIp("::1"), "0:0:0:0::/64");
  for (const bad of ["", "local", "unknown", "999.1.1.1", "1.2.3", "2001:db8::g", "<script>"])
    assert.equal(normalizeClientIp(bad), null, bad);
  assert.equal(normalizeClientIp(null), null);
});

test("every public endpoint takes its address from the shared helper", async () => {
  for (const file of [
    "../src/app/api/player/login/route.ts",
    "../src/app/api/player/redeem-code/route.ts",
    "../src/app/api/registrations/route.ts",
  ]) {
    const source = await readFile(new URL(file, import.meta.url), "utf8");
    assert.match(source, /clientIp\(request\)/, file);
    assert.doesNotMatch(source, /x-vercel-forwarded-for|x-forwarded-for/, file);
  }
});
