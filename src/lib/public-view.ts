/**
 * Public payloads without internal database ids (F6).
 *
 * Player and fixture UUIDs are private keys: they link rows across tables and
 * never need to leave the server. Anything a public page renders (client
 * component props and the RSC payload, list keys included) uses these
 * page-scoped keys instead: a registered player's XG ID, "guest-N" for a
 * guest (guests share the GUEST code and have no public number), and
 * position-based keys for fixtures, matchups and updates.
 *
 * Types only from tournaments.ts (it reaches the database); safe to import anywhere.
 */
import type { getTournament } from "./tournaments";

export type TournamentData = NonNullable<
  Awaited<ReturnType<typeof getTournament>>
>;

const pad = (n: number) => String(n).padStart(4, "0");

/**
 * The same tournament data with every player id, fixture id, matchup id and
 * update id replaced. Relations keep working (fixtures, standings, Top N and
 * podium all point at the same keys), and the order of fixtures that tie on
 * round and slot is kept, because the keys sort like the original order.
 */
export function publicTournamentView(data: TournamentData) {
  const t = data.tournament.id;
  const keys = new Map<string, string>();
  let guests = 0;
  for (const p of data.players)
    keys.set(p.id, p.isGuest ? `guest-${++guests}` : p.code);
  let unknown = 0;
  const key = (id: string) => {
    let k = keys.get(id);
    if (!k) keys.set(id, (k = `player-${++unknown}`));
    return k;
  };
  const maybe = (id: string | null) => (id === null ? null : key(id));
  return {
    ...data,
    updates: data.updates.map((u, i) => ({ ...u, id: `${t}-update-${pad(i)}` })),
    players: data.players.map((p) => ({ ...p, id: key(p.id) })),
    fixtures: data.fixtures.map((f, i) => ({
      ...f,
      id: `${t}-league-${f.round}-${f.slot}-${pad(i)}`,
      home: key(f.home),
      away: key(f.away),
    })),
    qualified: data.qualified.map(key),
    podium: data.podium.map(maybe),
    leagueWinner: maybe(data.leagueWinner),
    matchups: data.matchups.map((m, i) => ({
      ...m,
      id: `${t}-knockout-${pad(i)}`,
      player1: key(m.player1),
      player2: key(m.player2),
    })),
    standings: data.standings.map((r) => ({ ...r, id: key(r.id) })),
  };
}

export type PublicTournamentView = ReturnType<typeof publicTournamentView>;

/**
 * Stable keys for a player's own matches: tournament, round and slot, with a
 * suffix only if the same three ever repeat. No fixture UUID.
 */
export function matchKeys(
  matches: readonly { tournament_id: string; round: number; slot: number }[],
) {
  const seen = new Map<string, number>();
  return matches.map((m) => {
    const base = `${m.tournament_id}-r${m.round}-s${m.slot}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n ? `${base}-${n}` : base;
  });
}

/** Any UUID (the shape of every internal player, fixture and entry id). */
export const UUID_PATTERN =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
