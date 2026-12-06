import { revalidateTag, unstable_cache } from "next/cache";

/**
 * Cached public reads and their invalidation, kept in this one thin layer.
 *
 * Every published read (tournament list and views, Hall of Fame, career
 * records and rankings, homepage champions) is cached under PUBLIC_DATA_TAG
 * with a short time-to-live as a safety net. Organizer writes call
 * invalidatePublicData() once their transaction has committed, which expires
 * the tag at once (expire: 0), so new scores, podiums and rosters show on the
 * very next request. Pages that used the data (ISR "/") carry the tag too and
 * are invalidated with it.
 *
 * Outside a Next.js server (node --test integration suites, scripts) both
 * helpers step aside: reads call the loader directly and invalidation does
 * nothing, so tests always see the database as it is.
 *
 * Failures are never cached: loaders throw on database errors, and only the
 * callers turn that into "unavailable".
 */
export const PUBLIC_DATA_TAG = "xg:public";

/** Seconds a cached public read may be served without a write (safety net). */
export const PUBLIC_TTL = 60;

/** Inside next build / next start / next dev (set by Next.js for server code). */
const inNextServer = () => !!process.env.NEXT_RUNTIME;

export function publicCached<A extends unknown[], R>(
  load: (...args: A) => Promise<R>,
  key: string,
  revalidate = PUBLIC_TTL,
) {
  // The deployment is part of the key: a new deploy never reads entries a
  // previous one wrote (their shape may differ), even before the TTL ends.
  const deployment = process.env.VERCEL_DEPLOYMENT_ID ?? "local";
  const cached = unstable_cache(load, ["xg-public", deployment, key], {
    revalidate,
    tags: [PUBLIC_DATA_TAG],
  });
  return (...args: A): Promise<R> =>
    // No database (local builds, previews without storage): nothing to cache,
    // and an empty answer must never land in the data cache.
    inNextServer() && process.env.DATABASE_URL ? cached(...args) : load(...args);
}

/**
 * Call after a committed write that changes anything the public site shows.
 * Never inside a transaction: the next reader must see the committed rows.
 */
export function invalidatePublicData() {
  if (!inNextServer()) return;
  try {
    revalidateTag(PUBLIC_DATA_TAG, { expire: 0 });
  } catch (error) {
    // Only outside a request (no work store), e.g. a script. The TTL still applies.
    console.error("Public data invalidation skipped", (error as Error).message);
  }
}
