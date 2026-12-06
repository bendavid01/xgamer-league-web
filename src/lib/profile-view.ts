import type { ProfileViewModel } from "@/components/PlayerProfileView";
import {
  bestFinish,
  profileHonours,
  resolveScope,
  seasonFinish,
  type Profile,
} from "./profile";
import type { Records } from "./records";

/** "Season 1" when every tournament shares one competition; the full label otherwise. */
function pillLabels(labels: string[]) {
  const prefix = (l: string) => l.split(" · Season ")[0];
  const shared =
    labels.length > 0 &&
    labels.every((l) => l.includes(" · Season ") && prefix(l) === prefix(labels[0]));
  return labels.map((l) => (shared ? `Season ${l.split(" · Season ")[1]}` : l));
}

/**
 * What /players/[id] hands to the client dossier: display fields only. No
 * internal player id (F6); matches carry public keys from getProfile.
 */
export function profileViewModel(
  profile: Profile,
  records: Records | null,
  focusId: string | undefined,
): ProfileViewModel {
  const { player, trophies, totals, career, history, next, analytics } = profile;
  const since = player.since
    ? new Date(`${player.since}T00:00:00Z`).toLocaleDateString("en-IN", {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      })
    : null;
  // Pills oldest first; the career list stays newest first.
  const chronological = [...career].reverse();
  const pills = pillLabels(chronological.map((c) => c.label));
  const honours = profileHonours(records, player.id);
  return {
    player: {
      name: player.name,
      code: player.code,
      handle: player.handle,
      team: player.team,
      since,
      retired: player.retired,
    },
    trophies,
    overall: honours.overall,
    honours: honours.boards,
    scopes: chronological.map((c, i) => ({ id: c.id, label: pills[i] })),
    initialScope: resolveScope(career, focusId),
    career: career.map((c) => ({ ...c, finish: seasonFinish(c) })),
    totals: {
      tournaments: totals.tournaments,
      knockouts: totals.knockouts,
      best: bestFinish(career),
    },
    analytics,
    matches: history,
    next,
  };
}
