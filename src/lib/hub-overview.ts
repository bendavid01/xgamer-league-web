// Client-safe: types only from the server modules (they reach the database).
import type { PlayerHubData } from "./player-account";
import { ordinal } from "./labels";
import {
  playerAnalytics,
  type CareerEntry,
  type CareerMatch,
  type seasonFinish,
} from "./player-analytics";

/** An entry that still counts as "on duty": not rejected, not withdrawn. */
const ON_DUTY = ["approved", "pending", "waitlisted"];

/**
 * What the Player Hub Overview shows, picked from the hub data the page
 * already loads. Selection only: every number comes from playerAnalytics.
 *
 * - active: entries in tournaments that are not completed (newest first).
 * - mode: "active" with such an entry; "open" when none but a tournament is
 *   open to join; "offseason" otherwise.
 * - next: the next scheduled fixture, if any.
 * - announcements: the latest two (the Announcements tab's own list).
 * - recent: the five most recent scored matches (newest first).
 */
export function hubOverview(
  data: Pick<
    PlayerHubData,
    "entries" | "upcomingMatches" | "pastMatches" | "announcements"
  >,
  openToJoin: number,
) {
  const active = data.entries.filter(
    (e) => e.tournamentStatus !== "completed" && ON_DUTY.includes(e.status),
  );
  return {
    mode: active.length
      ? ("active" as const)
      : openToJoin
        ? ("open" as const)
        : ("offseason" as const),
    active: active.slice(0, 3),
    next: data.upcomingMatches[0] ?? null,
    announcements: data.announcements.slice(0, 2),
    recent: data.pastMatches.slice(0, 5),
  };
}

/**
 * The Best Finish / Standing card: the dual-crown-safe best finish
 * (bestFinish in profile.ts) and the all-time XGamer Ranking position.
 */
export function hubStanding(
  played: number,
  best: { rank: number; label: string } | null,
  overall: { rank: number; of: number } | null,
) {
  return {
    value: best
      ? best.label === ordinal(best.rank)
        ? best.label
        : `${ordinal(best.rank)} · ${best.label}`
      : "—",
    hint: overall
      ? `#${overall.rank} of ${overall.of} · XGamer Ranking`
      : played
        ? "Unranked"
        : "Ready for debut",
  };
}

/* ───────────── Tournaments and History tabs (selection and grouping only) ───────────── */


/** A tournament the player took part in, with its dual-crown-safe finish. */
export type HubSeason = CareerEntry & { finish: ReturnType<typeof seasonFinish> };
type Entry = PlayerHubData["entries"][number];

/** "Season 1" when every label shares one competition; the full label otherwise. */
export function shortSeasonLabels(labels: string[]) {
  const prefix = (l: string) => l.split(" · Season ")[0];
  const shared =
    labels.length > 0 &&
    labels.every((l) => l.includes(" · Season ") && prefix(l) === prefix(labels[0]));
  return labels.map((l) => (shared ? `Season ${l.split(" · Season ")[1]}` : l));
}

/** A season's stat line, safe for no recorded matches (Knockout-only is played in the app). */
export function seasonLine(c: Pick<HubSeason, "format" | "played" | "won" | "drawn" | "lost" | "gf" | "ga" | "pts">) {
  if (!c.played)
    return c.format === "knockout" ? "Played in the eFootball app" : "No matches recorded";
  return `${c.played}P · ${c.won}W ${c.drawn}D ${c.lost}L · ${c.gf}–${c.ga} · ${c.pts} pts`;
}

/**
 * The Tournaments tab: open to join, the player's live entries (with their
 * standing or next fixture), closed entries, and completed seasons newest
 * first. One off-season card when nothing is open or active.
 */
export function hubTournaments<M extends Pick<CareerMatch, "tournament">>(
  entries: readonly Entry[],
  openToJoin: number,
  seasons: readonly HubSeason[],
  upcoming: readonly M[],
) {
  const live = entries.filter((e) => e.tournamentStatus !== "completed");
  const active = live.filter((e) => ON_DUTY.includes(e.status));
  const closed = live.filter((e) => !ON_DUTY.includes(e.status));
  const byId = new Map(seasons.map((c) => [c.id, c]));
  // Completed seasons the player actually played in, in career order (newest first).
  const completed = seasons.filter((c) => c.finished);
  const enteredOpen = active.some((e) => e.tournamentStatus === "open");
  return {
    counts: { open: openToJoin, active: active.length, completed: completed.length },
    offseason: openToJoin === 0 && active.length === 0,
    /** Shown as a slim line when nothing is open but something else is on. */
    noneOpen: enteredOpen
      ? "No other tournament is open for entry right now."
      : "No tournaments are open for entry right now.",
    active: active.map((e) => ({
      entry: e,
      season: byId.get(e.tournamentId) ?? null,
      next: upcoming.find((m) => m.tournament === e.tournamentId) ?? null,
    })),
    closed,
    completed,
  };
}

export type HistoryFilters = {
  /** "all" or a tournament id. */
  season: string;
  result: "all" | "W" | "D" | "L";
  query: string;
};

/**
 * The History tab: filter by season, result and opponent name, then group by
 * tournament (newest season first, newest round first inside). Every number
 * comes from playerAnalytics over the filtered matches.
 */
export function hubHistory(
  matches: readonly CareerMatch[],
  filters: HistoryFilters,
  seasons: readonly HubSeason[],
) {
  const scored = matches.filter((m) => m.outcome !== null);
  const order: string[] = [];
  for (const m of scored) if (!order.includes(m.tournament)) order.push(m.tournament);
  const labelOf = new Map(scored.map((m) => [m.tournament, m.tournamentLabel]));
  const short = shortSeasonLabels(order.map((id) => labelOf.get(id)!));
  const seasonOptions = order.map((id, i) => ({ id, label: short[i] }));
  const season = order.includes(filters.season) ? filters.season : "all";
  const inSeason = season === "all" ? scored : scored.filter((m) => m.tournament === season);
  const q = filters.query.trim().toLowerCase();
  const searched = q ? inSeason.filter((m) => m.opponent.name.toLowerCase().includes(q)) : inSeason;
  const counts = {
    all: searched.length,
    W: searched.filter((m) => m.outcome === "W").length,
    D: searched.filter((m) => m.outcome === "D").length,
    L: searched.filter((m) => m.outcome === "L").length,
  };
  const filtered =
    filters.result === "all" ? searched : searched.filter((m) => m.outcome === filters.result);
  // playerAnalytics expects oldest first; the history list is newest first.
  const summary = playerAnalytics([...filtered].reverse());
  const meta = new Map(seasons.map((c) => [c.id, c]));
  const groups = order
    .map((id, i) => {
      const rows = filtered.filter((m) => m.tournament === id);
      return {
        id,
        label: labelOf.get(id)!,
        short: short[i],
        finish: meta.get(id)?.finish.label ?? null,
        podium: meta.get(id)?.finished ? (meta.get(id)?.podium ?? null) : null,
        leagueWinner: meta.get(id)?.leagueWinner ?? false,
        record: playerAnalytics([...rows].reverse()),
        matches: rows,
      };
    })
    .filter((g) => g.matches.length > 0);
  return {
    total: scored.length,
    seasonOptions,
    season,
    counts,
    summary,
    groups,
    filtered: filtered.length > 0 || scored.length === 0 ? "ok" : "empty",
  };
}
