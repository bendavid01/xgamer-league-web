import { test } from "node:test";
import assert from "node:assert/strict";
import {
  hubHistory,
  hubOverview,
  hubStanding,
  hubTournaments,
  seasonLine,
  shortSeasonLabels,
  type HubSeason,
} from "../src/lib/hub-overview";
import { bestFinish, playerAnalytics, seasonFinish } from "../src/lib/player-analytics";

type Data = Parameters<typeof hubOverview>[0];
const entry = (tournamentId: string, tournamentStatus: string, status: string) => ({
  tournamentId,
  tournament: tournamentId,
  tournamentStatus,
  status,
  team: null,
  enteredAt: "2026-11-01T00:00:00.000Z",
});
const match = (id: string, outcome: "W" | "D" | "L" | null) => ({
  id,
  tournament: "s1",
  tournamentLabel: "Pro League · Season 1",
  round: 1,
  opponent: { code: "XG-0002", name: "Bilal", isGuest: false },
  home: true,
  gf: outcome === null ? null : outcome === "L" ? 0 : 2,
  ga: outcome === null ? null : outcome === "W" ? 0 : 2,
  outcome,
});
const news = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `a${i}`,
    tournamentId: "s1",
    title: `News ${i}`,
    message: "…",
    createdAt: `2026-12-0${9 - i}T00:00:00.000Z`,
  }));
const data = (patch: Partial<Data> = {}): Data => ({
  entries: [],
  upcomingMatches: [],
  pastMatches: [],
  announcements: [],
  ...patch,
});

test("hub overview: active duty only for live entries (not rejected, withdrawn or completed)", () => {
  const o = hubOverview(
    data({
      entries: [
        entry("s2", "league", "approved"),
        entry("cup", "open", "pending"),
        entry("night", "locked", "waitlisted"),
        entry("x", "league", "rejected"),
        entry("y", "open", "withdrawn"),
        entry("s1", "completed", "approved"),
      ],
      upcomingMatches: [match("next", null), match("later", null)],
    }),
    3,
  );
  assert.equal(o.mode, "active");
  assert.deepEqual(o.active.map((e) => e.tournamentId), ["s2", "cup", "night"]);
  assert.equal(o.next?.id, "next");
});

test("hub overview: open-to-join when nothing is active; off-season otherwise", () => {
  const past = data({ entries: [entry("s1", "completed", "approved"), entry("x", "league", "rejected")] });
  assert.equal(hubOverview(past, 1).mode, "open", "the one-click join path stays");
  const off = hubOverview(past, 0);
  assert.equal(off.mode, "offseason");
  assert.deepEqual(off.active, []);
  assert.equal(off.next, null);
});

test("hub overview: latest two announcements and the five most recent matches", () => {
  const o = hubOverview(
    data({
      announcements: news(4),
      pastMatches: ["m7", "m6", "m5", "m4", "m3", "m2", "m1"].map((id) => match(id, "W")),
    }),
    0,
  );
  assert.deepEqual(o.announcements.map((a) => a.id), ["a0", "a1"]);
  assert.deepEqual(o.recent.map((m) => m.id), ["m7", "m6", "m5", "m4", "m3"]);
  const empty = hubOverview(data(), 0);
  assert.deepEqual([empty.announcements, empty.recent], [[], []]);
});

test("hub standing: dual-crown-safe best finish and the ranking line; a new player is ready for debut", () => {
  // A League Winner who missed the cup podium has no best finish of "1st".
  const leagueTopper = {
    format: "league_knockout" as const,
    finished: true,
    podium: null,
    position: 1,
    qualified: true,
    field: 8,
  };
  assert.deepEqual(hubStanding(6, bestFinish([leagueTopper]), null), {
    value: "—",
    hint: "Unranked",
  });
  assert.deepEqual(
    hubStanding(6, bestFinish([{ ...leagueTopper, podium: 2 }]), { rank: 2, of: 4 }),
    { value: "2nd · Runner-up", hint: "#2 of 4 · XGamer Ranking" },
  );
  assert.deepEqual(
    hubStanding(9, bestFinish([{ ...leagueTopper, format: "league", podium: null, position: 5 }]), null),
    { value: "5th", hint: "Unranked" },
  );
  // Brand new: nothing invented, no NaN anywhere in the KPI source.
  const none = playerAnalytics([]);
  assert.deepEqual(hubStanding(none.played, bestFinish([]), null), {
    value: "—",
    hint: "Ready for debut",
  });
  for (const v of Object.values(none))
    if (typeof v === "number") assert.ok(Number.isFinite(v) && v === 0);
  assert.deepEqual(none.form, []);
});

/* ───────────── Tournaments and History tabs ───────────── */

const season = (id: string, patch: Partial<HubSeason> = {}): HubSeason => {
  const c = {
    id,
    label: `XGamer Pro League · Season ${id.slice(1)}`,
    team: null,
    format: "league" as const,
    status: "completed",
    finished: true,
    position: 2,
    podium: 2,
    qualified: false,
    leagueWinner: false,
    played: 6,
    won: 3,
    drawn: 2,
    lost: 1,
    gf: 13,
    ga: 6,
    pts: 11,
    field: 4,
    ...patch,
  };
  return { ...c, finish: seasonFinish(c) };
};
const played = (id: string, tournament: string, vs: string, gf: number, ga: number, round: number) => ({
  id,
  tournament,
  tournamentLabel: `XGamer Pro League · Season ${tournament.slice(1)}`,
  round,
  opponent: { code: vs === "Guest" ? "GUEST" : `XG-000${vs.length}`, name: vs, isGuest: vs === "Guest" },
  home: round % 2 === 1,
  gf,
  ga,
  outcome: (gf > ga ? "W" : gf < ga ? "L" : "D") as "W" | "D" | "L",
});
// Newest first, as the hub loads them: Season 2 (newer), then Season 1.
const log = [
  played("m6", "s2", "Bilal", 0, 2, 3),
  played("m5", "s2", "Guest", 5, 0, 2),
  played("m4", "s2", "Chen", 1, 1, 1),
  played("m3", "s1", "Bilal", 1, 2, 3),
  played("m2", "s1", "Chen", 2, 0, 2),
  played("m1", "s1", "Dev", 3, 1, 1),
];
const seasons = [season("s2", { finished: false, status: "league", podium: null, position: 1 }), season("s1")];
const all = { season: "all", result: "all" as const, query: "" };

test("history: groups by season newest first, newest round first, with each group's record", () => {
  const h = hubHistory(log, all, seasons);
  assert.equal(h.total, 6);
  assert.deepEqual(h.seasonOptions, [
    { id: "s2", label: "Season 2" },
    { id: "s1", label: "Season 1" },
  ]);
  assert.deepEqual(h.groups.map((g) => [g.id, g.matches.map((m) => m.round)]), [
    ["s2", [3, 2, 1]],
    ["s1", [3, 2, 1]],
  ]);
  assert.deepEqual(h.groups.map((g) => [g.record.won, g.record.drawn, g.record.lost]), [
    [1, 1, 1],
    [2, 0, 1],
  ]);
  // The running season shows its (not final) standing; the finished one its podium.
  assert.equal(h.groups[0].finish, "Now 1st of 4 (not final)");
  assert.equal(h.groups[0].podium, null);
  assert.equal(h.groups[1].podium, 2);
  assert.deepEqual(
    [h.summary.played, h.summary.won, h.summary.drawn, h.summary.lost, h.summary.gf, h.summary.ga, h.summary.winRate],
    [6, 3, 1, 2, 12, 6, 50],
  );
});

test("history: result, season and opponent filters update the counts and the summary", () => {
  const wins = hubHistory(log, { ...all, result: "W" }, seasons);
  assert.deepEqual(wins.groups.flatMap((g) => g.matches.map((m) => m.id)), ["m5", "m2", "m1"]);
  assert.deepEqual(wins.counts, { all: 6, W: 3, D: 1, L: 2 });
  assert.deepEqual([wins.summary.played, wins.summary.winRate, wins.summary.gd], [3, 100, 9]);
  const s1 = hubHistory(log, { ...all, season: "s1" }, seasons);
  assert.deepEqual(s1.groups.map((g) => g.id), ["s1"]);
  assert.deepEqual(s1.counts, { all: 3, W: 2, D: 0, L: 1 });
  // Search is case-insensitive on the opponent's name; counts follow it.
  const bilal = hubHistory(log, { ...all, query: "  bIL " }, seasons);
  assert.deepEqual(bilal.groups.flatMap((g) => g.matches.map((m) => m.id)), ["m6", "m3"]);
  assert.deepEqual(bilal.counts, { all: 2, W: 0, D: 0, L: 2 });
  // An unknown season id falls back to all seasons.
  assert.equal(hubHistory(log, { ...all, season: "nope" }, seasons).season, "all");
});

test("history: nothing matching the filters is an empty (resettable) state; no matches at all is the debut state", () => {
  const none = hubHistory(log, { season: "s1", result: "D", query: "" }, seasons);
  assert.equal(none.filtered, "empty");
  assert.deepEqual(none.groups, []);
  assert.equal(none.summary.played, 0);
  for (const v of Object.values(none.summary))
    if (typeof v === "number") assert.ok(Number.isFinite(v), "no NaN in the summary");
  // Resetting is just the default filters again.
  assert.equal(hubHistory(log, all, seasons).groups.length, 2);
  const debut = hubHistory([], all, []);
  assert.deepEqual([debut.total, debut.groups.length, debut.filtered], [0, 0, "ok"]);
  // Unscored fixtures never reach the log.
  assert.equal(hubHistory([{ ...log[0], gf: null, ga: null, outcome: null }], all, []).total, 0);
});

test("tournaments: one off-season state, slim notices otherwise, and 'other' only when one is entered", () => {
  const e = (id: string, ts: string, st: string) => ({ tournamentId: id, tournament: id, tournamentStatus: ts, status: st, team: null, enteredAt: "2026-11-01T00:00:00.000Z" });
  const off = hubTournaments([e("s1", "completed", "approved")], 0, [season("s1")], []);
  assert.equal(off.offseason, true);
  assert.deepEqual(off.counts, { open: 0, active: 0, completed: 1 });
  const live = hubTournaments(
    [e("s2", "league", "approved"), e("x", "league", "rejected"), e("s1", "completed", "approved")],
    0,
    seasons,
    [{ tournament: "s2", round: 4 }],
  );
  assert.equal(live.offseason, false);
  assert.deepEqual(live.active.map((a) => [a.entry.tournamentId, a.season?.id, a.next?.round]), [["s2", "s2", 4]]);
  assert.deepEqual(live.closed.map((c) => c.tournamentId), ["x"]);
  assert.equal(live.noneOpen, "No tournaments are open for entry right now.");
  // Entered an open tournament, nothing else open: "other" is accurate.
  assert.equal(
    hubTournaments([e("cup", "open", "pending")], 0, [], []).noneOpen,
    "No other tournament is open for entry right now.",
  );
});

test("completed cards: dual-crown finish badges and safe stat lines", () => {
  // League + Knockout: topped the league, missed the cup podium.
  const lk = season("s3", { format: "league_knockout", podium: null, position: 1, qualified: true, leagueWinner: true });
  assert.equal(lk.finish.label, "Knockout reached", "never shown as 1st or Champion");
  assert.equal(lk.leagueWinner, true);
  assert.equal(season("s4", { podium: 1, position: 3 }).finish.label, "Champion");
  assert.equal(seasonLine(season("s1")), "6P · 3W 2D 1L · 13–6 · 11 pts");
  assert.equal(seasonLine(season("s5", { played: 0 })), "No matches recorded");
  assert.equal(seasonLine(season("s6", { played: 0, format: "knockout" })), "Played in the eFootball app");
  assert.deepEqual(shortSeasonLabels(["Cup", "XGamer Pro League · Season 1"]), ["Cup", "XGamer Pro League · Season 1"]);
});
