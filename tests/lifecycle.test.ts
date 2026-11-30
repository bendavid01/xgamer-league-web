/** End-of-tournament lifecycle: pure rules (no database). */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AUDIT_TEXT_ERROR,
  auditNote,
  auditText,
  playoffNote,
  playoffText,
} from "../src/lib/audit-text";
import {
  cutoffTie,
  lateEntryFixtures,
  levelOnTable,
  qualifyTopN,
  standings,
} from "../src/lib/tournament";
import { compute } from "../src/lib/records";

const playoff = playoffNote(10, 2000);
const general = auditNote(10, 300);

test("playoff evidence: scorelines and dates pass, phone numbers and secrets still fail", () => {
  for (const ok of [
    "Won 2-1, 3-2 on 28/11/2026",
    "Won 2-1. Then 3-2. Then 4-0 on 2026-11-28",
    "Playoff at 18:30, won 4-2, 1-1 and 3-0",
    "Penalties 5–4 after 2-2 on 1.12.26",
  ])
    assert.equal(playoff.safeParse(ok).success, true, ok);
  for (const bad of [
    "Call +91 98765 43210 for proof",
    "Proof from 9876543210 on WhatsApp",
    "98765 4-3 21 was the score",
    "98-76-54-32-10 confirmed it",
    "98.76.54.32.10 confirmed it",
    "Sent to player@example.com, won 2-1",
    "Verification code 123456, won 2-1",
    "Won 2-1, password: hunter22",
  ])
    assert.equal(playoff.safeParse(bad).success, false, bad);
  assert.equal(playoffText("Won 2-1, 3-2 on 28/11/2026"), "Won 2-1, 3-2 on 28/11/2026");
  assert.equal(playoffText("Call +91 98765 43210"), "[REDACTED]");
});

test("general audit notes are unchanged: scorelines in a Reason are still refused", () => {
  const r = general.safeParse("Won 2-1, 3-2 on 28/11/2026");
  assert.equal(r.success, false);
  assert.equal(r.error!.issues[0].message, AUDIT_TEXT_ERROR);
  assert.equal(general.safeParse("Call +91 98765 43210 now").success, false);
  assert.equal(general.safeParse("Score typed into the wrong match").success, true);
  assert.equal(auditText("Won 2-1, 3-2 on 28/11/2026"), "[REDACTED]");
});

const P = (id: string) => ({ id, name: id.toUpperCase() });
const R = (home: string, away: string, homeScore: number, awayScore: number) => ({
  home,
  away,
  homeScore,
  awayScore,
});

test("cutoff tie: only when level on points, goal difference AND goals scored", () => {
  const players = ["a", "b", "c", "d", "e", "f"].map(P);
  // a beats everyone; d and e are level on pts/GD/GF across the Top 4 cutoff.
  const level = [
    R("a", "b", 1, 0),
    R("a", "c", 1, 0),
    R("a", "d", 1, 0),
    R("a", "e", 1, 0),
    R("a", "f", 1, 0),
    R("b", "c", 1, 0),
    R("b", "d", 1, 0),
    R("b", "e", 1, 0),
    R("c", "d", 1, 0),
    R("c", "e", 1, 0),
    R("d", "e", 1, 1),
    R("d", "f", 1, 0),
    R("e", "f", 1, 0),
    R("b", "f", 1, 0),
    R("c", "f", 1, 0),
  ];
  const ranked = standings(players, level);
  const tie = cutoffTie(ranked, 4)!;
  assert.deepEqual(tie.tied.map((p) => p.id).sort(), ["d", "e"]);
  assert.equal(tie.needed, 1);
  assert.equal(tie.start, 3);
  assert.throws(() => qualifyTopN(players, level, 4), /choose 1 playoff winner/);
  assert.deepEqual(
    qualifyTopN(players, level, 4, ["e"]).map((p) => p.id),
    ["a", "b", "c", "e"],
  );
  // Same points and GD but more goals scored: no tie, no playoff box.
  const clean = level.map((r) =>
    r.home === "d" && r.away === "f" ? R("d", "f", 3, 2) : r,
  );
  assert.equal(cutoffTie(standings(players, clean), 4), null);
  assert.throws(
    () => qualifyTopN(players, clean, 4, ["e"]),
    /only needed for a tied cutoff/,
  );
  assert.equal(
    levelOnTable(
      { id: "x", pts: 3, gd: 1, gf: 2 },
      { id: "y", pts: 3, gd: 1, gf: 3 },
    ),
    false,
  );
});

test("late entry: exactly the missing fixtures, nothing existing moved, nobody twice in a round", () => {
  for (const legs of [1, 2] as const)
    for (const n of [4, 5, 6, 7]) {
      const ids = Array.from({ length: n }, (_, i) => `p${i}`);
      // Circle-method schedule like buildLeague's first leg (and a mirrored second).
      const ring: (string | null)[] = [...ids];
      if (ring.length % 2) ring.push(null);
      const existing: { round: number; slot: number; home: string; away: string }[] = [];
      const R1 = ring.length - 1;
      for (let r = 0; r < R1; r++) {
        let slot = 0;
        for (let i = 0; i < ring.length / 2; i++) {
          const a = ring[i],
            b = ring[ring.length - 1 - i];
          if (a && b) {
            existing.push({ round: r + 1, slot, home: a, away: b });
            if (legs === 2)
              existing.push({ round: r + 1 + R1, slot, home: b, away: a });
            slot++;
          }
        }
        ring.splice(1, 0, ring.pop()!);
      }
      const before = JSON.stringify(existing);
      const added = lateEntryFixtures("new", ids, existing, legs);
      assert.equal(JSON.stringify(existing), before, "existing untouched");
      assert.equal(added.length, n * legs, `${n} players × ${legs} legs`);
      for (const id of ids) {
        const mine = added.filter((f) => f.home === id || f.away === id);
        assert.equal(mine.length, legs);
        if (legs === 2)
          assert.notEqual(mine[0].home, mine[1].home, "home and away swapped");
      }
      const homes = added.filter((f) => f.home === "new").length;
      assert(Math.abs(homes - (added.length - homes)) <= 1, "home/away balanced");
      const all = [...existing, ...added];
      const rounds = new Map<number, string[]>();
      for (const f of all)
        rounds.set(f.round, [...(rounds.get(f.round) ?? []), f.home, f.away]);
      for (const [round, people] of rounds)
        assert.equal(new Set(people).size, people.length, `round ${round}`);
      // Odd field: every newcomer match fits the round its opponent rests.
      if (n % 2 && legs === 1)
        assert(added.every((f) => f.round <= R1), "fits existing rounds");
    }
  assert.throws(() => lateEntryFixtures("p1", ["p1", "p2"], [], 1));
});

test("records: a podium saved before 'completed' never counts toward titles or the ranking", () => {
  const tournaments = [
    { id: "done", name: "Done", competition: null, season: null, status: "completed", photo: null },
    { id: "ko", name: "Live", competition: null, season: null, status: "knockout", photo: null },
  ];
  const entries = ["a", "b", "c"].flatMap((id, i) =>
    tournaments.map((t) => ({ tournament_id: t.id, id, no: i + 1, name: id, team: null })),
  );
  const podium = [
    { tournament_id: "done", place: 1, player_id: "a" },
    { tournament_id: "ko", place: 1, player_id: "b" },
    { tournament_id: "ko", place: 2, player_id: "a" },
  ];
  const r = compute(tournaments, entries, [], podium, []);
  const by = (id: string) => r.players.find((p) => p.id === id)!;
  assert.equal(by("a").titles, 1);
  assert.equal(by("a").runnerUps, 0, "draft runner-up not counted");
  assert.equal(by("b").titles, 0, "draft title not counted");
  assert.deepEqual(
    r.hall.map((h) => h.id),
    ["done"],
  );
});
