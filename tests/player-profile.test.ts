import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bestFinish,
  playerAnalytics,
  profileHonours,
  resolveScope,
  seasonFinish,
  type CareerMatch,
} from "../src/lib/profile";
import { compute, leaderboards, MIN_MATCHES } from "../src/lib/records";

let k = 0;
const opp = (name: string) => ({
  code: name === "Guest" ? "GUEST" : `XG-${String(name.charCodeAt(0)).padStart(4, "0")}`,
  name,
  isGuest: name === "Guest",
});
/** A scored match from the player's side (gf = player's goals). */
const M = (
  vs: string,
  gf: number | null,
  ga: number | null,
  tournament = "s1",
  round = ++k,
): CareerMatch => ({
  id: `m${k}`,
  tournament,
  tournamentLabel: tournament === "s1" ? "Pro League · Season 1" : "Pro League · Season 2",
  round,
  opponent: opp(vs),
  home: k % 2 === 0,
  gf,
  ga,
  outcome:
    gf === null || ga === null ? null : gf > ga ? "W" : gf < ga ? "L" : "D",
});

test("analytics: rates, per-match averages, scoring rate and clean sheets", () => {
  const a = playerAnalytics([
    M("Ana", 3, 0), // W, clean sheet
    M("Ben", 1, 1), // D
    M("Cal", 0, 2), // L, didn't score
    M("Ana", 2, 1), // W
    M("Ben", null, null), // not played: ignored
  ]);
  assert.deepEqual(
    [a.played, a.won, a.drawn, a.lost, a.gf, a.ga, a.gd, a.points],
    [4, 2, 1, 1, 6, 4, 2, 7],
  );
  assert.deepEqual(
    [a.winRate, a.drawRate, a.lossRate, a.unbeatenRate],
    [50, 25, 25, 75],
  );
  assert.equal(a.goalsPerMatch, 1.5);
  assert.equal(a.concededPerMatch, 1);
  assert.equal(a.scoringRate, 75);
  assert.equal(a.cleanSheets, 1);
  assert.equal(a.cleanSheetRate, 25);
  // Form: the last five, OLDEST FIRST (newest last).
  assert.deepEqual(a.form, ["W", "D", "L", "W"]);
  // Per-match averages round to two decimals.
  assert.equal(playerAnalytics([M("Ana", 1, 0), M("Ben", 1, 0), M("Cal", 0, 0)]).goalsPerMatch, 0.67);
});

test("analytics: zero matches gives zeros and nulls, never NaN or Infinity", () => {
  for (const a of [playerAnalytics([]), playerAnalytics([M("Ana", null, null)])]) {
    assert.equal(a.played, 0);
    for (const [key, value] of Object.entries(a))
      if (typeof value === "number")
        assert.ok(Number.isFinite(value) && value === 0, `${key} is ${value}`);
    assert.equal(a.biggestWin, null);
    assert.equal(a.currentStreak, null);
    assert.equal(a.bestMatchup, null);
    assert.equal(a.toughestOpponent, null);
    assert.deepEqual(a.form, []);
    assert.deepEqual(a.headToHead, []);
  }
});

test("analytics: longest streaks and the current-streak convention", () => {
  const seq = (...r: ("W" | "D" | "L")[]) =>
    playerAnalytics(r.map((o) => M("Ana", o === "W" ? 2 : o === "D" ? 1 : 0, o === "L" ? 1 : o === "D" ? 1 : 0)));
  const a = seq("W", "W", "W", "L", "W", "D", "W", "W");
  assert.equal(a.longestWinStreak, 3);
  assert.equal(a.longestUnbeatenStreak, 4); // W D W W at the end
  // Last W: consecutive wins.
  assert.deepEqual(a.currentStreak, { kind: "W", count: 2, label: "2W" });
  // Last D: the unbeaten run it extends (wins and draws).
  assert.deepEqual(seq("L", "W", "D", "W", "D").currentStreak, {
    kind: "unbeaten",
    count: 4,
    label: "4 Unbeaten",
  });
  // Last L: consecutive losses.
  assert.deepEqual(seq("W", "L", "L").currentStreak, { kind: "L", count: 2, label: "2L" });
  assert.deepEqual(seq("D").currentStreak, { kind: "unbeaten", count: 1, label: "1 Unbeaten" });
});

test("analytics: biggest win — largest margin, then most goals, then the earliest", () => {
  const a = playerAnalytics([
    M("Ana", 2, 0, "s1", 1),
    M("Ben", 4, 2, "s1", 2), // same margin, more goals: wins the tie
    M("Cal", 5, 3, "s2", 3), // same margin, more goals again
    M("Dee", 5, 3, "s2", 4), // exact tie: the earlier one stays
    M("Eve", 0, 6, "s2", 5), // a loss never counts
  ]);
  assert.deepEqual(
    a.biggestWin && [a.biggestWin.gf, a.biggestWin.ga, a.biggestWin.opponent.name, a.biggestWin.tournament],
    [5, 3, "Cal", "s2"],
  );
  assert.equal(playerAnalytics([M("Ana", 0, 1), M("Ben", 2, 2)]).biggestWin, null);
});

test("rivalries: points per game, then goal difference, then matches played, deterministic", () => {
  const a = playerAnalytics([
    // Ana: 2 W → 3.00 ppg, GD +3
    M("Ana", 2, 0), M("Ana", 2, 1),
    // Ben: 1 W → 3.00 ppg, GD +4 → best (same ppg, better GD)
    M("Ben", 5, 1),
    // Cal: W + L → 1.50 ppg, GD 0
    M("Cal", 1, 0), M("Cal", 0, 1),
    // Dee: L → 0 ppg, GD -1;  Eve: L L → 0 ppg, GD -2 → toughest
    M("Dee", 1, 2),
    M("Eve", 0, 1), M("Eve", 1, 2),
    // Guest: D → 1.00 ppg
    M("Guest", 1, 1),
  ]);
  assert.equal(a.bestMatchup?.name, "Ben");
  assert.equal(a.toughestOpponent?.name, "Eve");
  // Equal ppg and GD: more matches played comes first.
  const b = playerAnalytics([M("Ana", 1, 0), M("Ana", 0, 1), M("Ben", 1, 1)]);
  assert.deepEqual([b.bestMatchup?.name, b.toughestOpponent?.name], ["Ana", "Ben"]);
  const c = playerAnalytics([M("Ana", 1, 1), M("Ana", 1, 1), M("Ben", 2, 2)]);
  assert.deepEqual([c.bestMatchup?.name, c.toughestOpponent?.name], ["Ana", "Ben"]);
  // One opponent: a best matchup, no separate toughest opponent.
  const one = playerAnalytics([M("Ana", 1, 0), M("Ana", 0, 3)]);
  assert.equal(one.bestMatchup?.name, "Ana");
  assert.equal(one.toughestOpponent, null);
  // Head-to-head rows: most played first; guests keyed by name.
  assert.deepEqual(
    a.headToHead.map((r) => [r.name, r.p, r.w, r.d, r.l, r.gf, r.ga]),
    [
      ["Ana", 2, 2, 0, 0, 4, 1],
      ["Cal", 2, 1, 0, 1, 1, 1],
      ["Eve", 2, 0, 0, 2, 1, 3],
      ["Ben", 1, 1, 0, 0, 5, 1],
      ["Dee", 1, 0, 0, 1, 1, 2],
      ["Guest", 1, 0, 1, 0, 1, 1],
    ],
  );
});

test("scope: ?t= picks one of the player's tournaments, anything else is All-Time", () => {
  const career = [{ id: "s2" }, { id: "s1" }];
  assert.equal(resolveScope(career, "s1"), "s1");
  assert.equal(resolveScope(career, "s2"), "s2");
  assert.equal(resolveScope(career, "someone-elses-cup"), "all");
  assert.equal(resolveScope(career, ""), "all");
  assert.equal(resolveScope(career, undefined), "all");
  assert.equal(resolveScope([], "s1"), "all");
  // A season scope is that tournament's matches only.
  const matches = [M("Ana", 2, 0, "s1"), M("Ben", 0, 1, "s2"), M("Cal", 1, 1, "s2")];
  const s2 = playerAnalytics(matches.filter((m) => m.tournament === "s2"));
  assert.deepEqual([s2.played, s2.won, s2.drawn, s2.lost], [2, 0, 1, 1]);
  assert.equal(playerAnalytics(matches).played, 3);
});

const entry = (patch: Partial<Parameters<typeof seasonFinish>[0]>) => ({
  format: "league" as const,
  finished: true,
  podium: null,
  position: null,
  qualified: false,
  field: 8,
  ...patch,
});

test("dual crown: League Winner is never a 1st-place finish; the cup podium is", () => {
  // League + Knockout, completed: topped the league (position 1) but not on the cup podium.
  const leagueTopper = entry({ format: "league_knockout", position: 1, qualified: true });
  assert.deepEqual(seasonFinish(leagueTopper), { label: "Knockout reached", rank: null, final: true });
  assert.equal(bestFinish([leagueTopper]), null, "a League Winner honour is not a best finish of 1st");
  // The cup champion of the same season.
  const champion = entry({ format: "league_knockout", podium: 1, position: 4, qualified: true });
  assert.deepEqual(seasonFinish(champion), { label: "Champion", rank: 1, final: true });
  assert.deepEqual(bestFinish([leagueTopper, champion]), { rank: 1, label: "Champion" });
  // A pure league: the final table place.
  assert.deepEqual(seasonFinish(entry({ position: 5 })), { label: "Finished 5th of 8", rank: 5, final: true });
  assert.deepEqual(bestFinish([entry({ position: 5 }), entry({ podium: 2, position: 2 })]), {
    rank: 2,
    label: "Runner-up",
  });
  // Running: never final, never counted.
  const running = entry({ finished: false, position: 1 });
  assert.deepEqual(seasonFinish(running), { label: "Now 1st of 8 (not final)", rank: null, final: false });
  assert.equal(bestFinish([running]), null);
  // A draft podium during the knockout does not count either.
  assert.equal(seasonFinish(entry({ finished: false, podium: 1, format: "league_knockout" })).rank, null);
  assert.deepEqual(seasonFinish(entry({ format: "knockout", finished: false })), {
    label: "In progress",
    rank: null,
    final: false,
  });
});

/* Leaderboard honours from the real records.ts computation. */
const T = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: id,
  competition: null,
  season: null,
  status: "completed",
  photo: null,
  ...extra,
});
const E = (t: string, id: string, no: number) => ({
  tournament_id: t,
  id,
  no,
  name: id.toUpperCase(),
  team: null,
});
let slot = 0;
const F = (t: string, round: number, home: string, away: string, hs: number, as: number) => ({
  tournament_id: t,
  round,
  slot: slot++,
  home,
  away,
  home_score: hs,
  away_score: as,
});

test("leaderboards: the 13 public boards, in order, with the minimum sample on rate boards", () => {
  const records = compute(
    [T("lk", { format: "league", knockout: true })],
    ["a", "b", "c", "d"].map((p, i) => E("lk", p, i + 1)),
    [
      // a plays 6 (enough for rate boards); b, c, d play fewer than MIN_MATCHES
      F("lk", 1, "a", "b", 2, 0), F("lk", 2, "a", "c", 1, 0), F("lk", 3, "a", "d", 3, 1),
      F("lk", 4, "b", "a", 1, 1), F("lk", 5, "c", "a", 0, 2), F("lk", 6, "d", "a", 0, 0),
      F("lk", 7, "b", "c", 2, 1),
    ],
    // b is the cup Champion; a topped the league (League Winner) — separate honours.
    [{ tournament_id: "lk", place: 1, player_id: "b" }, { tournament_id: "lk", place: 2, player_id: "a" }, { tournament_id: "lk", place: 3, player_id: "c" }],
    [{ tournament_id: "lk", player_id: "a", rank: 1 }, { tournament_id: "lk", player_id: "b", rank: 2 }],
  );
  const boards = leaderboards(records.players);
  assert.deepEqual(boards.map((b) => b.title), [
    "Most titles",
    "Most League Winner honours",
    "Most podiums",
    "Knockouts reached",
    "Most wins",
    "Win rate",
    "Points per game",
    "Goals scored",
    "Goal difference",
    "Best defence",
    "Clean sheets",
    "Longest winning streak",
    "Longest unbeaten run",
  ]);
  for (const title of ["Win rate", "Points per game", "Best defence"])
    assert.ok(
      boards.find((b) => b.title === title)!.rows.every((p) => p.played >= MIN_MATCHES),
      `${title} needs ${MIN_MATCHES}+ matches`,
    );

  // Dual crown: the Champion's title and the League Winner honour stay apart.
  const a = profileHonours(records, "a");
  const b = profileHonours(records, "b");
  const board = (h: typeof a, title: string) => h.boards.find((x) => x.board === title);
  assert.equal(board(b, "Most titles")?.rank, 1);
  assert.equal(board(a, "Most titles"), undefined, "a League Winner is never a title");
  assert.equal(board(a, "Most League Winner honours")?.rank, 1);
  assert.equal(board(b, "Most League Winner honours"), undefined);
  assert.equal(records.players.find((p) => p.id === "a")!.titles, 0);
  assert.equal(records.players.find((p) => p.id === "a")!.leagueWins, 1);
  // Only top 3, only real boards, values as the rankings page shows them.
  assert.ok(a.boards.every((h) => h.rank <= 3 && boards.some((x) => x.title === h.board)));
  assert.equal(board(a, "Win rate")?.rank, 1);
  assert.equal(board(b, "Win rate"), undefined, "fewer than 5 matches: no rate honour");
  // Overall XGamer Ranking position, from the same ordered list.
  assert.deepEqual(b.overall, {
    rank: records.players.findIndex((p) => p.id === "b") + 1,
    of: 4,
    points: records.players.find((p) => p.id === "b")!.ranking,
  });
  // No records (database unavailable): nothing invented.
  assert.deepEqual(profileHonours(null, "a"), { overall: null, boards: [] });
  // A player with no ranking points has no overall rank.
  const quiet = compute([T("x")], [E("x", "z", 9)], [], [], []);
  assert.equal(profileHonours(quiet, "z").overall, null);
});

test("analytics agree with the all-time records for the same matches", () => {
  const records = compute(
    [T("s")],
    ["a", "b", "c"].map((p, i) => E("s", p, i + 1)),
    [
      F("s", 1, "a", "b", 2, 0), F("s", 2, "c", "a", 1, 1), F("s", 3, "a", "c", 0, 3),
      F("s", 4, "b", "a", 0, 0), F("s", 5, "a", "b", 4, 1),
    ],
    [],
    [],
  );
  const rec = records.players.find((p) => p.id === "a")!;
  const mine = playerAnalytics([
    M("Bob", 2, 0), M("Cat", 1, 1), M("Cat", 0, 3), M("Bob", 0, 0), M("Bob", 4, 1),
  ]);
  assert.deepEqual(
    [mine.won, mine.drawn, mine.lost, mine.gf, mine.ga, mine.cleanSheets, mine.winRate, mine.longestWinStreak, mine.longestUnbeatenStreak, mine.form.join("")],
    [rec.won, rec.drawn, rec.lost, rec.gf, rec.ga, rec.cleanSheets, rec.winRate, rec.bestWinStreak, rec.bestUnbeaten, rec.form.join("")],
  );
});
