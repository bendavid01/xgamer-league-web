/**
 * The three organizer limits share one source (src/lib/limits.ts) across the
 * fixture generator, the API schemas, the database check and the OM screens.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { TransactionSql } from "postgres";
import {
  MAX_BODY_BYTES,
  MAX_ENTRANTS,
  MAX_OPPONENTS,
  MAX_REVIEW_BATCH,
} from "../src/lib/limits";
import { HttpError } from "../src/lib/api";
import { execute } from "../src/lib/control";
import { requireEntrantRoom } from "../src/lib/registration-review";
import { knockout, leaguePhase } from "../src/lib/tournament";

/** Resolving the organizer happens only after the input is parsed. */
const PARSED = new Error("parsed");
const parsedOk = async (raw: unknown) => {
  try {
    await execute(raw, async () => {
      throw PARSED;
    });
  } catch (error) {
    if (error === PARSED) return true;
    if (error instanceof HttpError && error.status === 400) return false;
    throw error;
  }
  throw new Error("unreachable");
};

const entrants = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `Player ${i}` }));

test("entrants: the fixture generator takes 2–128, the approval check stops at 128", async () => {
  assert.equal(MAX_ENTRANTS, 128);
  assert.equal(knockout(entrants(MAX_ENTRANTS)).filter((f) => f.round === 1).length, 64);
  assert.throws(() => knockout(entrants(MAX_ENTRANTS + 1)), /between 2 and 128/);
  assert.throws(() => leaguePhase(entrants(MAX_ENTRANTS + 1), 1), /between 2 and 128/);
  // Approvals: counted under the tournament lock by every approval path.
  const tx = (approved: number) =>
    (async () => [{ n: approved }]) as unknown as TransactionSql;
  await requireEntrantRoom(tx(127), "cup", 1);
  await requireEntrantRoom(tx(128), "cup", 0);
  await assert.rejects(
    () => requireEntrantRoom(tx(128), "cup", 1),
    (e: unknown) => e instanceof HttpError && e.status === 409 && /at most 128/.test(e.message),
  );
  await assert.rejects(() => requireEntrantRoom(tx(100), "cup", 29), /at most 128/);
  await requireEntrantRoom(tx(100), "cup", 28);
});

const configure = (perPlayer: number | null) => ({
  action: "configure",
  tournament: "limits-cup",
  revision: 1,
  name: "Limits Cup",
  season: null,
  published: false,
  format: "league",
  qualifiers: 4,
  legs: 1,
  perPlayer,
  startsOn: null,
  registrationCloses: null,
  entryFee: null,
  prize: null,
  description: null,
});

test("matches per player: 1–63, the database's own range (tournament_opponents_check)", async () => {
  assert.equal(MAX_OPPONENTS, 63);
  assert.equal(await parsedOk(configure(null)), true);
  assert.equal(await parsedOk(configure(1)), true);
  assert.equal(await parsedOk(configure(MAX_OPPONENTS)), true);
  assert.equal(await parsedOk(configure(MAX_OPPONENTS + 1)), false);
  assert.equal(await parsedOk(configure(127)), false);
  assert.equal(await parsedOk(configure(0)), false);
});

const review = (count: number, reason: string, revision = 999_999) => ({
  action: "review",
  // The longest tournament slug the API accepts.
  tournament: "t".repeat(80),
  items: Array.from({ length: count }, () => ({ id: randomUUID(), revision })),
  status: "approved",
  verified: true,
  reason,
});

test("bulk review: at most 100 entries, and the largest request still fits the body limit", async () => {
  assert.equal(MAX_REVIEW_BATCH, 100);
  const reason = "Verified on WhatsApp " + "€".repeat(279); // 300 characters, 3 bytes each
  assert.equal(reason.length, 300);
  assert.equal(await parsedOk(review(MAX_REVIEW_BATCH, reason)), true);
  assert.equal(await parsedOk(review(MAX_REVIEW_BATCH + 1, reason)), false);
  // The biggest accepted request, as the browser sends it.
  const bytes = Buffer.byteLength(JSON.stringify(review(MAX_REVIEW_BATCH, reason)));
  assert.ok(bytes < MAX_BODY_BYTES, `${bytes} bytes must stay under ${MAX_BODY_BYTES}`);
  // The old cap of 200 did not fit: those requests failed with 413.
  assert.ok(Buffer.byteLength(JSON.stringify(review(200, reason))) > MAX_BODY_BYTES);
});
