// Client-safe: types only from the server modules (they reach the database).
import type { PlayerHubData } from "./player-account";
import { ordinal } from "./labels";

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
