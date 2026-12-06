import { cache } from "react";
import { db } from "./db";
import { standings, type Result } from "./tournament";
import { playerCode } from "./codes";
import { tournamentLabel } from "./labels";
import { tournamentTeam } from "./team-display";
import { tournamentParticipants } from "./tournament-participants";
import { publicCached } from "./public-cache";

/**
 * Public view of OM tournaments. Explicit columns only — never phone numbers,
 * eFootball IDs or organizer data. Only tournaments switched to "Publish on website".
 */
export type PublicTournament = {
  id: string;
  name: string;
  competition: string | null;
  season: number | null;
  label: string;
  status: "draft" | "open" | "locked" | "league" | "knockout" | "completed";
  format: "league" | "knockout";
  knockout: boolean;
  qualifiers: number;
  legs: number;
  starts_on: string | null;
  description: string | null;
  prize: string | null;
  photo: number | null;
};

export const STATUS_LABEL: Record<PublicTournament["status"], string> = {
  draft: "To be announced",
  open: "Registration open",
  locked: "Registration closed",
  league: "League in progress",
  knockout: "Knockout in eFootball app",
  completed: "Completed",
};

const LIVE = ["open", "locked", "league", "knockout"];

async function rows(where: "all" | string) {
  const sql = db();
  const list = await sql<Omit<PublicTournament, "label">[]>`
    select t.id,t.name,t.competition,t.season,t.status,t.format,t.knockout,t.qualifiers,t.legs,
      to_char(t.starts_on,'YYYY-MM-DD') as starts_on,t.description,t.prize,
      extract(epoch from p.updated_at)::int as photo
    from tournament t left join tournament_photo p on p.tournament_id=t.id
    where t.deleted_at is null and t.published ${where === "all" ? sql`` : sql`and t.id=${where}`}
    order by t.created_at desc`;
  return list.map((t) => ({ ...t, label: tournamentLabel(t) }));
}

/**
 * The database could not answer (connection or query error). Distinct from
 * "not found": pages show "temporarily unavailable", never a 404 or an empty
 * list that reads as "nothing here".
 */
export class DataUnavailableError extends Error {
  constructor(what: string) {
    super(`${what} unavailable`);
    this.name = "DataUnavailableError";
  }
}

type TournamentList = {
  live: PublicTournament[];
  upcoming: PublicTournament[];
  past: PublicTournament[];
};

/** Raw loader (throws on database errors); callable directly in tests. */
export async function loadTournamentList(): Promise<TournamentList> {
  const all = await rows("all");
  return {
    // Matches being played first, then registration.
    live: all
      .filter((t) => LIVE.includes(t.status))
      .sort((a, b) => LIVE.indexOf(b.status) - LIVE.indexOf(a.status)),
    upcoming: all
      .filter((t) => t.status === "draft")
      .sort((a, b) =>
        (a.starts_on ?? "9999").localeCompare(b.starts_on ?? "9999"),
      ),
    past: all.filter((t) => t.status === "completed"),
  };
}
const cachedTournamentList = publicCached(loadTournamentList, "tournament-list");

/**
 * Live first, then upcoming, then past — the order of the public selector.
 * null means unavailable (no storage configured, or the database failed).
 */
export const listTournaments = cache(
  async (): Promise<TournamentList | null> => {
    if (!process.env.DATABASE_URL) return null;
    try {
      return await cachedTournamentList();
    } catch {
      console.error("Tournament list unavailable");
      return null;
    }
  },
);

export type PublicPlayer = {
  id: string;
  /** XG ID, or GUEST_CODE for a guest (no profile page). */
  code: string;
  name: string;
  team: string | null;
  /** Guests count in this tournament's fixtures and standings like anyone else. */
  isGuest: boolean;
};
/** A knockout pairing as the public sees it: stage and two players, no scores. */
export type PublicMatchup = {
  id: string;
  stage: string;
  player1: string;
  player2: string;
};
export type PublicFixture = {
  id: string;
  round: number;
  slot: number;
  home: string;
  away: string;
  home_score: number | null;
  away_score: number | null;
};

/**
 * Raw loader: one published tournament, or null when there is none with this
 * id. Throws on database errors (never cached, never reported as "not found").
 */
export async function loadTournament(id: string) {
  const sql = db();
  const [tournament] = await rows(id);
  if (!tournament) return null;
  const [fixtures, qualifiedRows, podiumRows, matchups, entrants, updates] =
    await Promise.all([
      sql<
        PublicFixture[]
      >`select id,round,slot,home,away,home_score,away_score from fixture where tournament_id=${id} and stage='league' and away is not null order by round,slot,id`,
      sql<
        { player_id: string }[]
      >`select player_id from qualification where tournament_id=${id} order by rank`,
      sql<
        { place: number; player_id: string }[]
      >`select po.place,po.player_id from podium po join tournament t on t.id=po.tournament_id
        where po.tournament_id=${id} and t.status='completed'`, // official only once completed (C5)
      // Only what a main admin approved: a coordinator's proposal stays hidden,
      // and a removal request keeps the matchup visible until it is approved.
      sql<PublicMatchup[]>`select id,stage_label as stage,player1_id as player1,player2_id as player2
        from knockout_matchups where tournament_id=${id} and approval_status in ('published','pending_delete')
        order by sort_order,created_at`,
      tournamentParticipants(sql, [id]),
      sql<
        { id: string; title: string; message: string; created_at: string }[]
      >`select id,title,message,created_at::text as created_at from announcement
        where tournament_id=${id} and published and deleted_at is null order by created_at desc limit 50`,
    ]);
  const qualified = qualifiedRows.map((q) => q.player_id);
  const podium = [1, 2, 3].map(
    (n) => podiumRows.find((r) => r.place === n)?.player_id ?? null,
  );
  // League + Knockout: the league stage's #1 is the League Winner (rank 1 of
  // the confirmed Top N). Shown from the knockout on; a separate honour from
  // the cup podium, and counted in careers only once completed.
  const leagueWinner =
    tournament.format === "league" && tournament.knockout
      ? (qualified[0] ?? null)
      : null;
  const players: PublicPlayer[] = entrants.map(
    ({ id, name, no, team, entry_team, guest }) => ({
      id,
      name,
      code: playerCode(no),
      team: tournamentTeam(team, entry_team),
      isGuest: guest,
    }),
  );
  return {
    tournament,
    updates: [...updates],
    players,
    fixtures: [...fixtures],
    qualified,
    podium,
    leagueWinner,
    matchups: [...matchups],
    standings: standings(players, played(fixtures)),
  };
}
const cachedTournament = publicCached(loadTournament, "tournament");

/**
 * One published tournament for the public pages: null when it does not exist
 * (or storage is not configured); DataUnavailableError when the database fails.
 */
export const getTournament = cache(async (id: string) => {
  if (!process.env.DATABASE_URL) return null;
  try {
    return await cachedTournament(id);
  } catch {
    console.error("Tournament data unavailable");
    throw new DataUnavailableError("Tournament data");
  }
});

export const played = (fixtures: PublicFixture[]): Result[] =>
  fixtures
    .filter((f) => f.home_score !== null && f.away_score !== null)
    .map((f) => ({
      home: f.home,
      away: f.away,
      homeScore: f.home_score!,
      awayScore: f.away_score!,
    }));

/** Raw loader for the champions shelf (throws on database errors). */
export async function loadChampions() {
    const list = await db()<
      (Omit<
        PublicTournament,
        | "label"
        | "status"
        | "starts_on"
        | "description"
        | "prize"
        | "qualifiers"
        | "legs"
        | "knockout"
        | "format"
      > & {
        place: number;
        no: number;
        player: string;
        current_team: string | null;
        entry_team: string | null;
        guest: boolean;
      })[]
    >`select t.id,t.name,t.competition,t.season,extract(epoch from ph.updated_at)::int as photo,
        po.place,p.public_no as no,p.gaming_name as player,p.team_name as current_team,a.team_name as entry_team,
        p.player_type='guest' as guest
      from tournament t join podium po on po.tournament_id=t.id join player p on p.id=po.player_id
      left join application a on a.tournament_id=t.id and a.player_id=p.id
      left join tournament_photo ph on ph.tournament_id=t.id
      where t.published and t.deleted_at is null and t.status='completed'
      order by t.created_at desc, po.place`;
    const out = new Map<
      string,
      {
        id: string;
        label: string;
        name: string;
        competition: string | null;
        season: number | null;
        photo: number | null;
        places: {
          place: number;
          code: string;
          name: string;
          team: string | null;
          isGuest: boolean;
        }[];
      }
    >();
    for (const r of list) {
      const entry = out.get(r.id) ?? {
        id: r.id,
        label: tournamentLabel(r),
        name: r.name,
        competition: r.competition,
        season: r.season,
        photo: r.photo,
        places: [],
      };
      entry.places.push({
        place: r.place,
        code: playerCode(r.no),
        name: r.player,
        team: tournamentTeam(r.current_team, r.entry_team),
        isGuest: r.guest,
      });
      out.set(r.id, entry);
    }
    return [...out.values()].filter((e) => e.places.some((p) => p.place === 1));
}
const cachedChampions = publicCached(loadChampions, "champions-shelf");

/**
 * Champions shelf: every finished, published tournament with a recorded
 * winner. [] without storage; null when the database fails (the homepage then
 * leaves the shelf out rather than implying there are no champions).
 */
export const getChampions = cache(async () => {
  if (!process.env.DATABASE_URL) return [];
  try {
    return await cachedChampions();
  } catch {
    console.error("Champions unavailable");
    return null;
  }
});
