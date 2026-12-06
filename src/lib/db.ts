import postgres from "postgres";
let connection: ReturnType<typeof postgres> | undefined;
export function db() {
  if (!process.env.DATABASE_URL)
    throw new Error("Private storage is unavailable.");
  const url = connectionUrl(process.env.DATABASE_URL);
  return (connection ??= postgres(url, {
    // Neon's PgBouncer pooler: a small pool, no prepared statements.
    max: 3,
    prepare: false,
    ssl: databaseTls(url),
    idle_timeout: 20,
    connect_timeout: 10,
    onnotice: () => {},
  }));
}

/** Neon adds `channel_binding`, which the postgres driver would forward to the server as an unknown setting. */
export function connectionUrl(raw: string) {
  try {
    const url = new URL(raw);
    url.searchParams.delete("channel_binding");
    return url.toString();
  } catch {
    return raw;
  }
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/**
 * TLS for the database connection (F2). Always verified: the certificate
 * chain against Node's trusted CAs and the hostname (postgres.js passes the
 * host as the TLS servername), so a forged or intercepted endpoint fails to
 * connect. postgres.js's "require" would skip both checks, and an explicit
 * option here also wins over `sslmode=require` in the URL.
 *
 * TLS is off only for a disposable database on this machine: DATABASE_SSL=disable
 * and a loopback host (the CI service and local test servers). Anything else
 * that asks for it is refused rather than connected in the clear.
 */
export function databaseTls(
  url: string,
  env: Record<string, string | undefined> = process.env,
): false | { rejectUnauthorized: true } {
  if (env.DATABASE_SSL !== "disable") return { rejectUnauthorized: true };
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    // Unparseable: never treated as local.
  }
  if (!LOOPBACK.has(host))
    throw new Error(
      "DATABASE_SSL=disable is only allowed for a database on localhost.",
    );
  return false;
}
