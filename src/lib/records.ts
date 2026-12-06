import { cache } from "react";
import { db } from "./db";
import { playerCode } from "./codes";
import { tournamentLabel } from "./labels";
import { teamDisplay, tournamentTeam, type TeamDisplay } from "./team-display";
import { tournamentParticipants } from "./tournament-participants";
import { publicCached } from "./public-cache";

/**
 * All-time numbers for the Champions page, computed from real OM data only:
 * published tournaments, tournament participants, recorded league scores and
 * organizer-confirmed final positions. Public fields only.
 *
 * "Goals" are the goals a player's eFootball team scored in their matches.
 */

/** XGamer Ranking points. Tuned after testing; shown on the page. */
export const RANKING_POINTS = {
  champion: 10,
  runnerUp: 7,
  third: 5,
  knockout: 3,
  leagueWin: 1,
};
/** Percentages and averages need a fair sample. */
export const MIN_MATCHES = 5;

export type PlayerRecord = {
  id: string;
  code: string;
  name: string;
  team: string | null;
  tournaments: number;
  titles: number;
  runnerUps: number;
  thirds: number;
  podiums: number;
  /**
   * League Winner honours: #1 of the league stage of a completed League +
   * Knockout tournament. Never counted as a title (titles are cup champions).
   */
  leagueWins: number;
  knockouts: number;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  gf: number;
  ga: number;
  gd: number;
  cleanSheets: number;
  winRate: number;
  pointsPerGame: number;
  concededPerGame: number;
  bestWinStreak: number;
  bestUnbeaten: number;
  form: ("W" | "D" | "L")[];
  formPoints: number;
  ranking: number;
};

export type MatchRecord = {
  tournament: string;
  tournamentId: string;
  round: number;
  winner: { code: string; name: string };
  loser: { code: string; name: string };
  winnerGoals: number;
  loserGoals: number;
  drawn: boolean;
};

export type HallEntry = {
  id: string;
  name: string;
  format: string;
  knockout: boolean;
  label: string;
  competition: string | null;
  season: number | null;
  photo: number | null;
  /** A guest is shown by name (isGuest) with no profile link. */
  places: ({ code: string; name: string; team: string | null; isGuest: boolean } | null)[];
  /** League + Knockout only: #1 of the league stage, shown beside the cup podium. */
  leagueWinner: { code: string; name: string; team: string | null; isGuest: boolean } | null;
};

type TournamentRow = {
  id: string;
  name: string;
  competition: string | null;
  season: number | null;
  status: string;
  format?: string;
  knockout?: boolean;
  photo: number | null;
};

/** Published tournaments in career order (only completed ones, for the Hall of Fame). */
function publishedTournaments(sql: ReturnType<typeof db>, completedOnly = false) {
  return sql<TournamentRow[]>`
    select t.id,t.name,t.competition,t.season,t.status,t.format,t.knockout,extract(epoch from p.updated_at)::int as photo
    from tournament t left join tournament_photo p on p.tournament_id=t.id
    where t.published and t.deleted_at is null ${completedOnly ? sql`and t.status='completed'` : sql``}
    order by t.created_at, t.id`; // ties broken like profile.ts
}

function placements(sql: ReturnType<typeof db>, ids: string[]) {
  return Promise.all([
    sql<
      { tournament_id: string; place: number; player_id: string }[]
    >`select tournament_id,place,player_id from podium where tournament_id = any(${ids})`,
    sql<
      { tournament_id: string; player_id: string; rank: number }[]
    >`select tournament_id,player_id,rank from qualification where tournament_id = any(${ids})`,
  ]);
}

/**
 * Raw loader for all-time records (throws on database errors). Admin reads
 * such as Data health call this directly, so they always see live rows.
 */
export async function loadRecords() {
  const sql = db();
  const tournaments = await publishedTournaments(sql);
  const ids = tournaments.map((t) => t.id);
  if (!ids.length) return empty();
  const [fixtures, [podium, qualified], entries] = await Promise.all([
    sql<
      {
        tournament_id: string;
        round: number;
        slot: number;
        home: string;
        away: string;
        home_score: number;
        away_score: number;
      }[]
    >`select tournament_id,round,slot,home,away,home_score,away_score from fixture
      where tournament_id = any(${ids}) and stage='league' and away is not null and home_score is not null`,
    placements(sql, ids),
    tournamentParticipants(sql, ids),
  ]);
  return compute(tournaments, entries, fixtures, podium, qualified);
}
const cachedRecords = publicCached(loadRecords, "records");

/** All-time records for the public pages; null when unavailable. */
export const getRecords = cache(async () => {
  if (!process.env.DATABASE_URL) return null;
  try {
    return await cachedRecords();
  } catch {
    console.error("Records unavailable");
    return null;
  }
});

/**
 * Raw loader for the Hall of Fame alone: completed tournaments, their final
 * positions and League Winners, and only their participants. No fixtures and
 * no career totals. The same calculation as getRecords().hall.
 */
export async function loadHallOfFame() {
  const sql = db();
  const tournaments = await publishedTournaments(sql, true);
  const ids = tournaments.map((t) => t.id);
  if (!ids.length) return [] as HallEntry[];
  const [[podium, qualified], entries] = await Promise.all([
    placements(sql, ids),
    tournamentParticipants(sql, ids),
  ]);
  return compute(tournaments, entries, [], podium, qualified).hall;
}
const cachedHallOfFame = publicCached(loadHallOfFame, "hall-of-fame");

/** The /champions landing's Hall of Fame; null when unavailable. */
export const getHallOfFame = cache(async () => {
  if (!process.env.DATABASE_URL) return null;
  try {
    return await cachedHallOfFame();
  } catch {
    console.error("Hall of Fame unavailable");
    return null;
  }
});

function empty() {
  return {
    players: [] as PlayerRecord[],
    hall: [] as HallEntry[],
    biggestWins: [] as MatchRecord[],
    highestScoring: [] as MatchRecord[],
    totals: { tournaments: 0, matches: 0, goals: 0, players: 0 },
  };
}

/** Pure calculation, exported for tests. */
export function compute(
  tournaments: {
    id: string;
    name: string;
    competition: string | null;
    season: number | null;
    status: string;
    format?: string;
    knockout?: boolean;
    photo: number | null;
  }[],
  entries: {
    tournament_id: string;
    id: string;
    no: number;
    name: string;
    /** The player's current team (all-time boards). */
    team: string | null;
    /** The team used in that tournament; null when it wasn't recorded. */
    entry_team?: string | null;
    /** Guests play in tournament tables only: never in all-time boards or totals. */
    guest?: boolean;
  }[],
  fixtures: {
    tournament_id: string;
    round: number;
    slot: number;
    home: string;
    away: string;
    home_score: number;
    away_score: number;
  }[],
  podium: { tournament_id: string; place: number; player_id: string }[],
  qualified: { tournament_id: string; player_id: string; rank?: number }[],
  mode: TeamDisplay = teamDisplay(),
) {
  // Placements count only once a tournament is completed (C5): a podium saved
  // during the knockout is a draft and never reaches titles or the ranking.
  const finished = new Set(
    tournaments.filter((t) => t.status === "completed").map((t) => t.id),
  );
  podium = podium.filter((p) => finished.has(p.tournament_id));
  // Knockout qualifications and League Winner honours count the same way, so
  // stepping a tournament back can never change anyone's career numbers.
  qualified = qualified.filter((q) => finished.has(q.tournament_id));
  const leagueKnockout = new Set(
    tournaments
      .filter((t) => t.format === "league" && t.knockout)
      .map((t) => t.id),
  );
  const leagueWinners = qualified.filter(
    (q) => q.rank === 1 && leagueKnockout.has(q.tournament_id),
  );
  const order = new Map(tournaments.map((t, i) => [t.id, i]));
  const teamAt = new Map(
    entries.map((e) => [`${e.tournament_id}:${e.id}`, e.entry_team ?? null]),
  );
  const label = new Map(tournaments.map((t) => [t.id, tournamentLabel(t)]));
  const people = new Map<
    string,
    { code: string; name: string; team: string | null; guest: boolean; in: Set<string> }
  >();
  for (const e of entries) {
    const p = people.get(e.id) ?? {
      code: playerCode(e.no),
      name: e.name,
      team: e.team,
      guest: !!e.guest,
      in: new Set<string>(),
    };
    p.in.add(e.tournament_id);
    people.set(e.id, p);
  }
  const who = (id: string) => {
    const p = people.get(id);
    return { code: p?.code ?? "", name: p?.name ?? "Player" };
  };
  const games = [...fixtures].sort(
    (a, b) =>
      order.get(a.tournament_id)! - order.get(b.tournament_id)! ||
      a.round - b.round ||
      a.slot - b.slot,
  );

  const isGuest = (id: string) => !!people.get(id)?.guest;
  // One pass over the data, indexed by player and tournament, so the cost
  // grows with players + matches rather than players × matches.
  const gamesOf = new Map<string, typeof games>();
  for (const g of games)
    for (const id of g.home === g.away ? [g.home] : [g.home, g.away]) {
      const list = gamesOf.get(id);
      if (list) list.push(g);
      else gamesOf.set(id, [g]);
    }
  const count = <T,>(rows: T[], key: (r: T) => string) => {
    const n = new Map<string, number>();
    for (const r of rows) n.set(key(r), (n.get(key(r)) ?? 0) + 1);
    return n;
  };
  const placeCount = (place: number) =>
    count(
      podium.filter((x) => x.place === place),
      (x) => x.player_id,
    );
  const [titlesOf, runnerUpsOf, thirdsOf] = [1, 2, 3].map(placeCount);
  const knockoutsOf = count(qualified, (q) => q.player_id);
  const leagueWinsOf = count(leagueWinners, (q) => q.player_id);
  // Tournament → place → player (the first row wins, as a find() would).
  const podiumAt = new Map<string, Map<number, string>>();
  for (const p of podium) {
    const places = podiumAt.get(p.tournament_id) ?? new Map<number, string>();
    if (!places.has(p.place)) places.set(p.place, p.player_id);
    podiumAt.set(p.tournament_id, places);
  }
  const leagueWinnerAt = new Map<string, string>();
  for (const q of leagueWinners)
    if (!leagueWinnerAt.has(q.tournament_id))
      leagueWinnerAt.set(q.tournament_id, q.player_id);
  // All-time boards are for XG players. A guest's matches still count for their
  // registered opponents, exactly as in the tournament table.
  const registered = [...people].filter(([, p]) => !p.guest);
  const players: PlayerRecord[] = registered.map(([id, p]) => {
    let won = 0,
      drawn = 0,
      lost = 0,
      gf = 0,
      ga = 0,
      clean = 0,
      win = 0,
      unbeaten = 0,
      bestWin = 0,
      bestUnbeaten = 0;
    const results: ("W" | "D" | "L")[] = [];
    for (const g of gamesOf.get(id) ?? []) {
      const mine = g.home === id ? g.home_score : g.away_score;
      const theirs = g.home === id ? g.away_score : g.home_score;
      gf += mine;
      ga += theirs;
      if (theirs === 0) clean++;
      const r = mine > theirs ? "W" : mine < theirs ? "L" : "D";
      results.push(r);
      if (r === "W") won++;
      else if (r === "D") drawn++;
      else lost++;
      win = r === "W" ? win + 1 : 0;
      unbeaten = r === "L" ? 0 : unbeaten + 1;
      bestWin = Math.max(bestWin, win);
      bestUnbeaten = Math.max(bestUnbeaten, unbeaten);
    }
    const titles = titlesOf.get(id) ?? 0;
    const runnerUps = runnerUpsOf.get(id) ?? 0;
    const thirds = thirdsOf.get(id) ?? 0;
    const knockouts = knockoutsOf.get(id) ?? 0;
    const leagueWins = leagueWinsOf.get(id) ?? 0;
    const played = won + drawn + lost;
    const form = results.slice(-5);
    return {
      id,
      code: p.code,
      name: p.name,
      team: p.team,
      tournaments: p.in.size,
      titles,
      runnerUps,
      thirds,
      podiums: titles + runnerUps + thirds,
      leagueWins,
      knockouts,
      played,
      won,
      drawn,
      lost,
      gf,
      ga,
      gd: gf - ga,
      cleanSheets: clean,
      winRate: played ? Math.round((won / played) * 100) : 0,
      pointsPerGame: played
        ? Math.round(((won * 3 + drawn) / played) * 100) / 100
        : 0,
      concededPerGame: played ? Math.round((ga / played) * 100) / 100 : 0,
      bestWinStreak: bestWin,
      bestUnbeaten,
      form,
      formPoints: form.reduce(
        (s, r) => s + (r === "W" ? 3 : r === "D" ? 1 : 0),
        0,
      ),
      ranking:
        titles * RANKING_POINTS.champion +
        runnerUps * RANKING_POINTS.runnerUp +
        thirds * RANKING_POINTS.third +
        knockouts * RANKING_POINTS.knockout +
        won * RANKING_POINTS.leagueWin,
    };
  });
  players.sort(
    (a, b) =>
      b.ranking - a.ranking ||
      b.titles - a.titles ||
      b.won - a.won ||
      b.gd - a.gd ||
      a.name.localeCompare(b.name),
  );

  const matches: MatchRecord[] = games.filter((g) => !isGuest(g.home) && !isGuest(g.away)).map((g) => {
    const homeWins = g.home_score >= g.away_score;
    return {
      tournament: label.get(g.tournament_id)!,
      tournamentId: g.tournament_id,
      round: g.round,
      winner: who(homeWins ? g.home : g.away),
      loser: who(homeWins ? g.away : g.home),
      winnerGoals: Math.max(g.home_score, g.away_score),
      loserGoals: Math.min(g.home_score, g.away_score),
      drawn: g.home_score === g.away_score,
    };
  });
  const biggestWins = matches
    .filter((m) => !m.drawn)
    .sort(
      (a, b) =>
        b.winnerGoals - b.loserGoals - (a.winnerGoals - a.loserGoals) ||
        b.winnerGoals - a.winnerGoals,
    )
    .slice(0, 5);
  const highestScoring = [...matches]
    .sort(
      (a, b) =>
        b.winnerGoals + b.loserGoals - (a.winnerGoals + a.loserGoals) ||
        b.winnerGoals - a.winnerGoals,
    )
    .filter((m) => m.winnerGoals + m.loserGoals > 0)
    .slice(0, 5);

  const hall: HallEntry[] = tournaments
    .filter(
      (t) => t.status === "completed" && !!podiumAt.get(t.id)?.has(1),
    )
    .reverse()
    .map((t) => ({
      id: t.id,
      name: t.name,
      format: t.format ?? "league",
      knockout: t.knockout ?? false,
      label: label.get(t.id)!,
      competition: t.competition,
      season: t.season,
      photo: t.photo,
      leagueWinner: (() => {
        const id = leagueWinnerAt.get(t.id);
        const p = id ? people.get(id) : null;
        return p
          ? {
              code: p.code,
              name: p.name,
              isGuest: p.guest,
              team: tournamentTeam(p.team, teamAt.get(`${t.id}:${id}`) ?? null, mode),
            }
          : null;
      })(),
      places: [1, 2, 3].map((n) => {
        const id = podiumAt.get(t.id)?.get(n);
        const p = id ? people.get(id) : null;
        // "entry" mode: the team they used in THAT tournament, never their
        // current one ("Not recorded" when unknown). "current" mode: as before 007.
        return p
          ? {
              code: p.code,
              name: p.name,
              isGuest: p.guest,
              team: tournamentTeam(
                p.team,
                teamAt.get(`${t.id}:${id}`) ?? null,
                mode,
              ),
            }
          : null;
      }),
    }));

  return {
    players,
    hall,
    biggestWins,
    highestScoring,
    totals: {
      tournaments: tournaments.length,
      matches: games.length,
      goals: games.reduce((s, g) => s + g.home_score + g.away_score, 0),
      players: registered.length,
    },
  };
}

export type Records = NonNullable<Awaited<ReturnType<typeof getRecords>>>;

export type Board = {
  title: string;
  note?: string;
  /** The public top 5, in board order. */
  rows: PlayerRecord[];
  value: (p: PlayerRecord) => string | number;
};

/**
 * The all-time leaderboards shown on /champions/rankings (and the profile's
 * leaderboard honours): titles, filters, minimum samples and order in one place.
 * `players` is getRecords().players, already in XGamer Ranking order.
 */
export function leaderboards(players: PlayerRecord[]): Board[] {
  const active = players.filter((p) => p.played > 0);
  const qualified = players.filter((p) => p.played >= MIN_MATCHES);
  const top = (
    list: PlayerRecord[],
    key: (p: PlayerRecord) => number,
    asc = false,
  ) =>
    [...list]
      .sort((a, b) => (asc ? key(a) - key(b) : key(b) - key(a)))
      .slice(0, 5);

  return [
    {
      title: "Most titles",
      rows: top(
        players.filter((p) => p.titles),
        (p) => p.titles,
      ),
      value: (p) => p.titles,
    },
    {
      // League + Knockout seasons: #1 of the league stage. Never a cup title.
      title: "Most League Winner honours",
      note: "League + Knockout seasons",
      rows: top(
        players.filter((p) => p.leagueWins),
        (p) => p.leagueWins,
      ),
      value: (p) => p.leagueWins,
    },
    {
      title: "Most podiums",
      note: "1st, 2nd or 3rd",
      rows: top(
        players.filter((p) => p.podiums),
        (p) => p.podiums,
      ),
      value: (p) => p.podiums,
    },
    {
      title: "Knockouts reached",
      rows: top(
        players.filter((p) => p.knockouts),
        (p) => p.knockouts,
      ),
      value: (p) => p.knockouts,
    },
    {
      title: "Most wins",
      rows: top(
        active.filter((p) => p.won),
        (p) => p.won,
      ),
      value: (p) => p.won,
    },
    {
      title: "Win rate",
      note: `${MIN_MATCHES}+ matches`,
      rows: top(qualified, (p) => p.winRate),
      value: (p) => `${p.winRate}%`,
    },
    {
      title: "Points per game",
      note: `${MIN_MATCHES}+ matches`,
      rows: top(qualified, (p) => p.pointsPerGame),
      value: (p) => p.pointsPerGame.toFixed(2),
    },
    {
      title: "Goals scored",
      note: "by the player's team",
      rows: top(
        active.filter((p) => p.gf),
        (p) => p.gf,
      ),
      value: (p) => p.gf,
    },
    {
      title: "Goal difference",
      rows: top(active, (p) => p.gd),
      value: (p) => (p.gd > 0 ? `+${p.gd}` : p.gd),
    },
    {
      title: "Best defence",
      note: `goals conceded per game · ${MIN_MATCHES}+ matches`,
      rows: top(qualified, (p) => p.concededPerGame, true),
      value: (p) => p.concededPerGame.toFixed(2),
    },
    {
      title: "Clean sheets",
      rows: top(
        active.filter((p) => p.cleanSheets),
        (p) => p.cleanSheets,
      ),
      value: (p) => p.cleanSheets,
    },
    {
      title: "Longest winning streak",
      rows: top(
        active.filter((p) => p.bestWinStreak),
        (p) => p.bestWinStreak,
      ),
      value: (p) => p.bestWinStreak,
    },
    {
      title: "Longest unbeaten run",
      rows: top(
        active.filter((p) => p.bestUnbeaten),
        (p) => p.bestUnbeaten,
      ),
      value: (p) => p.bestUnbeaten,
    },
  ];
}

/**
 * Current champion of each competition (latest finished season), and of each
 * one-off cup. For the homepage.
 */
export function currentChampions(hall: HallEntry[]) {
  const seen = new Set<string>();
  return hall.filter((h) => {
    const key = h.competition?.toLowerCase() ?? `cup:${h.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
