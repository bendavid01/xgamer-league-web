import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import {
  bestFinish,
  getProfile,
  profileHonours,
  resolveScope,
  seasonFinish,
} from "@/lib/profile";
import { getRecords } from "@/lib/records";
import { codeNumber, playerCode } from "@/lib/codes";
import PlayerProfileView, {
  type ProfileViewModel,
} from "@/components/PlayerProfileView";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const profile = await getProfile((await params).id).catch(() => null);
  return profile
    ? {
        title: `${profile.player.name} (${profile.player.code})`,
        description: `${profile.player.name}'s XGamer career: trophies, results and head-to-head.`,
      }
    : { title: "Player" };
}

/** "Season 1" when every tournament shares one competition; the full label otherwise. */
function pillLabels(labels: string[]) {
  const prefix = (l: string) => l.split(" · Season ")[0];
  const shared =
    labels.length > 0 &&
    labels.every((l) => l.includes(" · Season ") && prefix(l) === prefix(labels[0]));
  return labels.map((l) => (shared ? `Season ${l.split(" · Season ")[1]}` : l));
}

export default async function PlayerProfile({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ t?: string }>;
}) {
  const { t: focusId } = await searchParams;
  const { id } = await params;
  const no = codeNumber(id);
  if (!no) notFound();
  if (id !== playerCode(no))
    permanentRedirect(
      `/players/${playerCode(no)}${focusId ? `?t=${encodeURIComponent(focusId)}` : ""}`,
    );
  const [profile, records] = await Promise.all([getProfile(id), getRecords()]);
  if (!profile) notFound();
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
  const best = bestFinish(career);
  const honours = profileHonours(records, player.id);

  // Display fields only: never the internal player id.
  const view: ProfileViewModel = {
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
      best,
    },
    analytics,
    matches: history,
    next,
  };
  // Keyed by player and scope: moving to another profile starts fresh (scope, tab, filter).
  return (
    <PlayerProfileView key={`${view.player.code}:${view.initialScope}`} view={view} />
  );
}
