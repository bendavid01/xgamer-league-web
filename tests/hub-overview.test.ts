import { test } from "node:test";
import assert from "node:assert/strict";
import { hubOverview, hubStanding } from "../src/lib/hub-overview";
import { bestFinish, playerAnalytics } from "../src/lib/profile";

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
