import { cache } from "react";
import { db } from "./db";
import { standings } from "./tournament";
import { codeNumber, playerCode } from "./codes";
import { formatChoice, tournamentLabel } from "./labels";
import { leaderboards, type Records } from "./records";
import { careerTeam } from "./team-display";
import { participantIds, tournamentParticipants } from "./tournament-participants";
import { matchKeys } from "./public-view";

export {
  bestFinish,
  playerAnalytics,
  resolveScope,
  seasonFinish,
} from "./player-analytics";
export type {
  Analytics,
  BiggestWin,
  CareerEntry,
  CareerMatch,
  HeadToHead,
} from "./player-analytics";
import {
  playerAnalytics,
  type Analytics,
  type CareerEntry,
  type CareerMatch,
} from "./player-analytics";

export type Honour = {
  board: string;
  rank: number;
  value: string | number;
};

/**
 * All-time leaderboard places (top 3 of the public /champions/rankings boards)
 * and the XGamer Ranking position, straight from records.ts. Nothing invented.
 */
export function profileHonours(records: Records | null, playerId: string) {
  if (!records) return { overall: null, boards: [] as Honour[] };
  const me = records.players.find((p) => p.id === playerId);
  const index = records.players.findIndex((p) => p.id === playerId);
  const boards: Honour[] = [];
  for (const b of leaderboards(records.players)) {
    const i = b.rows.findIndex((p) => p.id === playerId);
    if (i >= 0 && i < 3) boards.push({ board: b.title, rank: i + 1, value: b.value(b.rows[i]) });
  }
  return {
    // Ranked once they have ranking points; "of" counts every XG player.
    overall:
      me && me.ranking > 0
        ? { rank: index + 1, of: records.players.length, points: me.ranking }
        : null,
    boards,
  };
}

export const getProfile = cache(async (code: string) => {
  const no = codeNumber(code);
  if (!no || !process.env.DATABASE_URL) return null;
  const sql = db();
  const [player] = await sql<
    {
      id: string;
      name: string;
      team: string | null;
      since: string | null;
      retired: boolean;
      handle: string | null;
    }[]
  >`select id,gaming_name as name,deleted_at is not null as retired,
      case when deleted_at is null then team_name end as team,
      case when deleted_at is null then display_nickname end as handle,
      case when deleted_at is null then to_char(consent_at,'YYYY-MM-DD') end as since
    from player where public_no=${no} and player_type='registered'`;
  // Guests have no XG ID and no public dossier.
  if (!player) return null;

  const tournaments = await sql<
    {
      id: string;
      name: string;
      competition: string | null;
      season: number | null;
      format: string;
      knockout: boolean;
      status: string;
      team: string | null;
      active_entry: boolean;
    }[]
  >`select t.id,t.name,t.competition,t.season,t.format,t.knockout,t.status,a.team_name as team,
      coalesce(a.status='approved' and a.deleted_at is null,false) as active_entry
    from tournament t join (${participantIds(sql)}) h on h.tournament_id=t.id
    left join application a on a.tournament_id=t.id and a.player_id=h.player_id
    where h.player_id=${player.id}
      and t.published and t.deleted_at is null
    order by t.created_at, t.id`; // same career order as records.ts
  // Keep the history links working for published participants. A retired test
  // identity with no public tournament history still has no public profile.
  if (player.retired && !tournaments.length) return null;
  const ids = tournaments.map((t) => t.id);
  // Only the tournaments this player took part in. Each one's full league
  // fixture list is still read: their finishing position needs the table.
  const [fixtures, podium, qualified, entrants] = ids.length
    ? await Promise.all([
        sql<
          {
            tournament_id: string;
            round: number;
            slot: number;
            home: string;
            away: string;
            home_score: number | null;
            away_score: number | null;
          }[]
        >`select tournament_id,round,slot,home,away,home_score,away_score from fixture
          where tournament_id = any(${ids}) and stage='league' and away is not null`,
        sql<
          { tournament_id: string; place: number }[]
        >`select po.tournament_id,po.place from podium po join tournament t on t.id=po.tournament_id
          where po.tournament_id = any(${ids}) and po.player_id=${player.id} and t.status='completed'`, // draft podiums never count (C5)
        sql<
          { tournament_id: string; rank: number }[]
        >`select tournament_id,rank from qualification where tournament_id = any(${ids}) and player_id=${player.id}`,
        tournamentParticipants(sql, ids),
      ])
    : [[], [], [], []];
  // Grouped once by tournament, not filtered again for every tournament.
  const grouped = <T extends { tournament_id: string }>(rows: readonly T[]) => {
    const by = new Map<string, T[]>();
    for (const r of rows) {
      const list = by.get(r.tournament_id);
      if (list) list.push(r);
      else by.set(r.tournament_id, [r]);
    }
    return by;
  };
  const fieldOf = grouped(entrants);
  const fixturesOf = grouped(fixtures);

  const people = new Map(
    entrants.map((e) => [
      e.id,
      { code: playerCode(e.no), name: e.name, isGuest: e.guest },
    ]),
  );
  const order = new Map(ids.map((id, i) => [id, i]));
  const labels = new Map(tournaments.map((t) => [t.id, tournamentLabel(t)]));

  const career: CareerEntry[] = tournaments.map((t) => {
    const field = fieldOf.get(t.id) ?? [];
    const results = (fixturesOf.get(t.id) ?? [])
      .filter((f) => f.home_score !== null)
      .map((f) => ({
        home: f.home,
        away: f.away,
        homeScore: f.home_score!,
        awayScore: f.away_score!,
      }));
    const table = standings(field, results);
    const index = table.findIndex((r) => r.id === player.id);
    const row = table[index];
    const place = podium.find((p) => p.tournament_id === t.id)?.place ?? null;
    const finished = t.status === "completed";
    const format = formatChoice(t);
    return {
      id: t.id,
      label: labels.get(t.id)!,
      team: careerTeam(t.team),
      format,
      status: t.status,
      finished,
      podium: place,
      position:
        place ??
        (format !== "knockout" && results.length && index >= 0
          ? index + 1
          : null),
      qualified: qualified.some((q) => q.tournament_id === t.id),
      leagueWinner:
        finished &&
        format === "league_knockout" &&
        qualified.some((q) => q.tournament_id === t.id && q.rank === 1),
      played: row?.played ?? 0,
      won: row?.won ?? 0,
      drawn: row?.drawn ?? 0,
      lost: row?.lost ?? 0,
      gf: row?.gf ?? 0,
      ga: row?.ga ?? 0,
      pts: row?.pts ?? 0,
      field: field.length,
    };
  });

  const own = fixtures
    .filter((f) => f.home === player.id || f.away === player.id)
    .sort(
      (a, b) =>
        order.get(a.tournament_id)! - order.get(b.tournament_id)! ||
        a.round - b.round ||
        a.slot - b.slot,
    );
  // Public keys (F6): these matches reach the public dossier and the hub.
  const keys = matchKeys(own);
  const mine = own
    .map((f, i): CareerMatch => {
      const home = f.home === player.id;
      const gf = home ? f.home_score : f.away_score,
        ga = home ? f.away_score : f.home_score;
      const opp = people.get(home ? f.away : f.home) ?? {
        code: "XG-????",
        name: "Player",
        isGuest: false,
      };
      return {
        id: keys[i],
        tournament: f.tournament_id,
        tournamentLabel: labels.get(f.tournament_id)!,
        round: f.round,
        opponent: opp,
        home,
        gf,
        ga,
        outcome:
          gf === null || ga === null
            ? null
            : gf > ga
              ? "W"
              : gf < ga
                ? "L"
                : "D",
      };
    });
  const playedMatches = mine.filter((m) => m.outcome);
  const live = new Set(
    tournaments.filter((t) => t.status === "league" && t.active_entry).map((t) => t.id),
  );
  const count = (o: string) =>
    playedMatches.filter((m) => m.outcome === o).length;
  const gf = playedMatches.reduce((s, m) => s + m.gf!, 0),
    ga = playedMatches.reduce((s, m) => s + m.ga!, 0);
  const finishes = career
    .filter((c) => c.finished && c.position)
    .map((c) => c.position!);

  // One source for head-to-head and every dossier number: playerAnalytics.
  const all = playerAnalytics(playedMatches);
  const playedIn = new Map<string, CareerMatch[]>();
  for (const m of playedMatches) {
    const list = playedIn.get(m.tournament);
    if (list) list.push(m);
    else playedIn.set(m.tournament, [m]);
  }

  return {
    player: { ...player, code: playerCode(no) },
    trophies: {
      gold: career.filter((c) => c.podium === 1).length,
      silver: career.filter((c) => c.podium === 2).length,
      bronze: career.filter((c) => c.podium === 3).length,
      // A separate honour: winning the league AND the cup is 1 + 1, never 2 titles.
      leagueWinner: career.filter((c) => c.leagueWinner).length,
    },
    totals: {
      tournaments: career.length,
      matches: playedMatches.length,
      won: count("W"),
      drawn: count("D"),
      lost: count("L"),
      winRate: playedMatches.length
        ? Math.round((count("W") / playedMatches.length) * 100)
        : 0,
      gf,
      ga,
      gd: gf - ga,
      best: finishes.length ? Math.min(...finishes) : null,
      // Counted once the tournament is completed, like every career total.
      knockouts: career.filter((c) => c.qualified && c.finished).length,
    },
    career: [...career].reverse(),
    form: playedMatches.slice(-5).map((m) => m.outcome!),
    history: [...playedMatches].reverse(),
    next: player.retired
      ? []
      : mine.filter((m) => !m.outcome && live.has(m.tournament)).slice(0, 5),
    // Keyed by opponent and name (every guest shares GUEST_CODE), most played first.
    headToHead: all.headToHead,
    // The dossier: the whole career and each tournament on its own.
    analytics: {
      all,
      byTournament: Object.fromEntries(
        career.map((c) => [c.id, playerAnalytics(playedIn.get(c.id) ?? [])]),
      ) as Record<string, Analytics>,
    },
  };
});

export type Profile = NonNullable<Awaited<ReturnType<typeof getProfile>>>;
