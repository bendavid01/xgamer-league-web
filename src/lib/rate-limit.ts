import type { TransactionSql } from "postgres";
import { db } from "./db";
import { fingerprint } from "./private-data";

/**
 * Counters in the rate_limit table (key, hits, expires_at). Keys are keyed
 * hashes of a label (fingerprint): no address, XG ID or number is stored.
 *
 * A counter past its expires_at counts as absent: the next hit starts it again
 * at 1. That makes every expired row safe to delete at any time, which keeps
 * the table from growing without bound (pruneExpiredRateLimits).
 */
type Runner = ReturnType<typeof db> | TransactionSql;

export const rateKey = (label: string) => fingerprint(label);

/** One more hit in a window of `seconds`; returns the count including this one. */
export async function hitRateLimit(sql: Runner, key: string, seconds: number) {
  const [row] = await sql<{ hits: number }[]>`
    insert into rate_limit(key,hits,expires_at)
      values(${key},1,now() + make_interval(secs => ${seconds}))
    on conflict(key) do update set
      hits = case when rate_limit.expires_at < now() then 1 else rate_limit.hits + 1 end,
      expires_at = case when rate_limit.expires_at < now()
        then now() + make_interval(secs => ${seconds}) else rate_limit.expires_at end
    returning hits`;
  return row.hits;
}

/** The live count of a counter: 0 when it doesn't exist or has expired. */
export async function peekRateLimit(sql: Runner, key: string) {
  const [row] = await sql<{ hits: number }[]>`
    select hits from rate_limit where key=${key} and expires_at >= now()`;
  return row?.hits ?? 0;
}

/** Rows removed per cleanup, and the least time between cleanups per instance. */
export const PRUNE_BATCH = 200;
export const PRUNE_EVERY_MS = 60_000;

/**
 * Deletes up to `batch` expired counters, oldest first. Rows another request
 * holds are skipped (skip locked), so it never waits on a busy counter, and
 * the expires_at index (016) keeps it to an index range scan.
 */
export async function pruneExpiredRateLimits(
  sql: Runner = db(),
  batch = PRUNE_BATCH,
) {
  const removed = await sql`
    delete from rate_limit where key in (
      select key from rate_limit where expires_at < now()
      order by expires_at limit ${batch} for update skip locked)
    returning key`;
  return removed.length;
}

let lastPrune = 0;
/**
 * Piggybacks a bounded cleanup on a rate-limit write, at most once a minute per
 * server instance. Its own short statement, outside any transaction, and its
 * errors are dropped: a failed cleanup never fails the request.
 */
export async function maybePruneRateLimits(now = Date.now()) {
  if (now - lastPrune < PRUNE_EVERY_MS) return false;
  lastPrune = now;
  try {
    await pruneExpiredRateLimits();
  } catch (error) {
    console.error("Rate-limit cleanup skipped", (error as Error).message);
  }
  return true;
}
