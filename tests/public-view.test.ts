/** F6: public tournament payloads carry page keys, never internal UUIDs. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  matchKeys,
  publicTournamentView,
  UUID_PATTERN,
  type TournamentData,
} from "../src/lib/public-view";
import { officialOrder, tournamentRecords } from "../src/lib/champions";

const [a, b, g1, g2] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
const fx = (round: number, slot: number, home: string, away: string, hs: number | null, as: number | null) => ({
  id: randomUUID(),
  round,
  slot,
  home,
  away,
  home_score: hs,
  away_score: as,
});
const data = {
  tournament: { id: "pro-league-s2" },
  updates: [{ id: randomUUID(), title: "Kick-off", message: "Round 1 is out.", created_at: "2026-12-01" }],
  players: [
    { id: a, code: "XG-0001", name: "Arjun", team: null, isGuest: false },
    { id: b, code: "XG-0002", name: "Bilal", team: null, isGuest: false },
    { id: g1, code: "GUEST", name: "Visitor One", team: null, isGuest: true },
    { id: g2, code: "GUEST", name: "Visitor Two", team: null, isGuest: true },
  ],
  fixtures: [
    fx(1, 0, a, g1, 2, 1),
    fx(1, 1, b, g2, 0, 0),
    fx(2, 0, a, b, null, null),
    fx(2, 0, g1, g2, 1, 3), // same round and slot: the order must survive
  ],
  qualified: [a, g2],
  podium: [a, null, g2],
  leagueWinner: a,
  matchups: [{ id: randomUUID(), stage: "Final", player1: a, player2: g2 }],
  standings: [
    { id: a, name: "Arjun", played: 1, won: 1, drawn: 0, lost: 0, gf: 2, ga: 1, gd: 1, pts: 3 },
    { id: g2, name: "Visitor Two", played: 2, won: 1, drawn: 1, lost: 0, gf: 3, ga: 1, gd: 2, pts: 4 },
  ],
} as unknown as TournamentData;

test("public tournament view: no UUID anywhere, relations intact", () => {
  assert.match(JSON.stringify(data), UUID_PATTERN, "the fixture has UUIDs to strip");
  const v = publicTournamentView(data);
  assert.doesNotMatch(JSON.stringify(v), UUID_PATTERN);
  // Registered players by XG ID; guests (who share GUEST) by a page key.
  assert.deepEqual(v.players.map((p) => p.id), ["XG-0001", "XG-0002", "guest-1", "guest-2"]);
  assert.deepEqual(v.fixtures.map((f) => [f.home, f.away]), [
    ["XG-0001", "guest-1"],
    ["XG-0002", "guest-2"],
    ["XG-0001", "XG-0002"],
    ["guest-1", "guest-2"],
  ]);
  assert.deepEqual(v.qualified, ["XG-0001", "guest-2"]);
  assert.deepEqual(v.podium, ["XG-0001", null, "guest-2"]);
  assert.equal(v.leagueWinner, "XG-0001");
  assert.deepEqual([v.matchups[0].player1, v.matchups[0].player2], ["XG-0001", "guest-2"]);
  assert.deepEqual(v.standings.map((r) => r.id), ["XG-0001", "guest-2"]);
  // Unique, deterministic keys for list rendering.
  assert.equal(new Set(v.fixtures.map((f) => f.id)).size, 4);
  assert.deepEqual(publicTournamentView(data).fixtures.map((f) => f.id), v.fixtures.map((f) => f.id));
  assert.equal(v.updates[0].id, "pro-league-s2-update-0000");
  // Fixtures tied on round and slot keep their order (records use it as the tie-break).
  assert.deepEqual(
    officialOrder(v.fixtures).map((f) => [f.home, f.away]),
    [["XG-0001", "guest-1"], ["XG-0002", "guest-2"], ["guest-1", "guest-2"]],
  );
  const records = tournamentRecords(v.players, v.fixtures);
  assert.doesNotMatch(JSON.stringify(records), UUID_PATTERN);
});

test("match keys: tournament, round and slot; unique even if they repeat", () => {
  assert.deepEqual(
    matchKeys([
      { tournament_id: "cup", round: 1, slot: 0 },
      { tournament_id: "cup", round: 2, slot: 1 },
      { tournament_id: "cup", round: 2, slot: 1 },
    ]),
    ["cup-r1-s0", "cup-r2-s1", "cup-r2-s1-1"],
  );
});
