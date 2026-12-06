import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { getProfile } from "@/lib/profile";
import { profileViewModel } from "@/lib/profile-view";
import { getRecords } from "@/lib/records";
import { codeNumber, playerCode } from "@/lib/codes";
import PlayerProfileView from "@/components/PlayerProfileView";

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
  // The player first: an unknown XG ID costs one query, nothing else.
  const profile = await getProfile(id);
  if (!profile) notFound();
  // All-time honours need the full boards: the shared cached records (cheap
  // after the first request, refreshed when an organizer changes results).
  const records = await getRecords();
  const view = profileViewModel(profile, records, focusId);
  // Keyed by player and scope: moving to another profile starts fresh (scope, tab, filter).
  return (
    <PlayerProfileView key={`${view.player.code}:${view.initialScope}`} view={view} />
  );
}
