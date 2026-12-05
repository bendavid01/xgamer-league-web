import { cache } from "react";
import { db } from "./db";
import { standings } from "./tournament";
import { codeNumber, playerCode } from "./codes";
import {
  formatChoice,
  ordinal,
  PLACE_LABEL,
  tournamentLabel,
  type FormatChoice,
} from "./labels";
import { leaderboards, type Records } from "./records";
import { careerTeam } from "./team-display";
import { participantIds, tournamentParticipants } from "./tournament-participants";

/**
 * A player's whole X-Gamer career, by permanent ID (XG-0007).
 * Public fields only: name, team, ID, results. Never phone numbers or eFootball IDs.
 */
export type CareerMatch = {
  id: string;
  tournament: string;
  tournamentLabel: string;
  round: number;
  /** A guest opponent has GUEST_CODE and no profile page. */
  opponent: { code: string; name: string; isGuest: boolean };
  home: boolean;
  gf: number | null;
  ga: number | null;
  outcome: "W" | "D" | "L" | null;
};
export type CareerEntry = {
  id: string;
  label: string;
  /** The team used in this tournament; null when it wasn't recorded. */
  team: string | null;
  format: FormatChoice;
  status: string;
  finished: boolean;
  /** Podium place (1–3), or table position for a finished league. */
  position: number | null;
  podium: number | null;
  qualified: boolean;
  /**
   * #1 of the league stage of a completed League + Knockout tournament: the
   * League Winner honour, separate from the cup podium (never a title).
   */
  leagueWinner: boolean;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  gf: number;
  ga: number;
  pts: number;
  field: number;
};

/* ───────────── Player analytics (pure; all-time and per tournament) ───────────── */

type Outcome = "W" | "D" | "L";
/** A rivalry line: one opponent, every scored match against them. */
export type HeadToHead = {
  code: string;
  name: string;
  isGuest: boolean;
  p: number;
  w: number;
  d: number;
  l: number;
  gf: number;
  ga: number;
};
export type BiggestWin = {
  matchId: string;
  gf: number;
  ga: number;
  opponent: CareerMatch["opponent"];
  tournament: string;
  tournamentLabel: string;
  round: number;
};
export type Analytics = {
  played: number;
  won: number;
  drawn: number;
  lost: number;
  gf: number;
  ga: number;
  gd: number;
  /** League points: 3 a win, 1 a draw. */
  points: number;
  /** Whole percentages (0 with no matches, never NaN). */
  winRate: number;
  drawRate: number;
  lossRate: number;
  /** (W + D) / P. */
  unbeatenRate: number;
  /** Two decimals; 0 with no matches. */
  goalsPerMatch: number;
  concededPerMatch: number;
  /** % of matches with at least one goal scored. */
  scoringRate: number;
  cleanSheets: number;
  cleanSheetRate: number;
  /** Largest margin, then most goals scored, then the earliest such match. */
  biggestWin: BiggestWin | null;
  longestWinStreak: number;
  longestUnbeatenStreak: number;
  /**
   * The run going into the next match, from the newest result back:
   * last W → consecutive wins ("3W"); last L → consecutive losses ("2L");
   * last D → the unbeaten run (wins and draws) it extends ("3 Unbeaten").
   */
  currentStreak: { kind: "W" | "L" | "unbeaten"; count: number; label: string } | null;
  /** Last 5 results, OLDEST FIRST (newest last), like the rankings' form. */
  form: Outcome[];
  headToHead: HeadToHead[];
  /** Highest points per game, then goal difference, then more matches, then name. */
  bestMatchup: HeadToHead | null;
  /**
   * Lowest points per game, then goal difference, then more matches, then
   * name — never the best matchup itself (null with a single opponent).
   */
  toughestOpponent: HeadToHead | null;
};

const pct = (n: number, of: number) => (of ? Math.round((n / of) * 100) : 0);
const per = (n: number, of: number) => (of ? Math.round((n / of) * 100) / 100 : 0);
const h2hKey = (o: CareerMatch["opponent"]) =>
  o.isGuest ? `guest:${o.name}` : o.code;

/**
 * Everything the dossier shows for a set of matches. `matches` must be in
 * chronological order (oldest first); unscored fixtures are ignored.
 */
export function playerAnalytics(matches: readonly CareerMatch[]): Analytics {
  const games = matches.filter(
    (m): m is CareerMatch & { gf: number; ga: number; outcome: Outcome } =>
      m.outcome !== null && m.gf !== null && m.ga !== null,
  );
  let won = 0,
    drawn = 0,
    lost = 0,
    gf = 0,
    ga = 0,
    scored = 0,
    clean = 0,
    win = 0,
    unbeaten = 0,
    bestWin = 0,
    bestUnbeaten = 0;
  let biggest: (typeof games)[number] | null = null;
  const h2h = new Map<string, HeadToHead>();
  for (const m of games) {
    gf += m.gf;
    ga += m.ga;
    if (m.gf > 0) scored++;
    if (m.ga === 0) clean++;
    if (m.outcome === "W") won++;
    else if (m.outcome === "D") drawn++;
    else lost++;
    win = m.outcome === "W" ? win + 1 : 0;
    unbeaten = m.outcome === "L" ? 0 : unbeaten + 1;
    bestWin = Math.max(bestWin, win);
    bestUnbeaten = Math.max(bestUnbeaten, unbeaten);
    if (
      m.outcome === "W" &&
      (!biggest ||
        m.gf - m.ga > biggest.gf - biggest.ga ||
        (m.gf - m.ga === biggest.gf - biggest.ga && m.gf > biggest.gf))
    )
      biggest = m;
    const key = h2hKey(m.opponent);
    const r = h2h.get(key) ?? { ...m.opponent, p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0 };
    r.p++;
    r.gf += m.gf;
    r.ga += m.ga;
    if (m.outcome === "W") r.w++;
    else if (m.outcome === "D") r.d++;
    else r.l++;
    h2h.set(key, r);
  }
  const played = games.length;

  let currentStreak: Analytics["currentStreak"] = null;
  const last = games.at(-1)?.outcome;
  if (last) {
    const run = (ok: (o: Outcome) => boolean) => {
      let n = 0;
      for (let i = games.length - 1; i >= 0 && ok(games[i].outcome); i--) n++;
      return n;
    };
    if (last === "W") {
      const n = run((o) => o === "W");
      currentStreak = { kind: "W", count: n, label: `${n}W` };
    } else if (last === "L") {
      const n = run((o) => o === "L");
      currentStreak = { kind: "L", count: n, label: `${n}L` };
    } else {
      const n = run((o) => o !== "L");
      currentStreak = { kind: "unbeaten", count: n, label: `${n} Unbeaten` };
    }
  }

  const rows = [...h2h.values()];
  const pts = (r: HeadToHead) => r.w * 3 + r.d;
  // Points per game compared exactly (cross-multiplied), never as rounded floats.
  const better = (a: HeadToHead, b: HeadToHead) =>
    pts(b) * a.p - pts(a) * b.p ||
    b.gf - b.ga - (a.gf - a.ga) ||
    b.p - a.p ||
    a.name.localeCompare(b.name) ||
    a.code.localeCompare(b.code);
  const worse = (a: HeadToHead, b: HeadToHead) =>
    pts(a) * b.p - pts(b) * a.p ||
    a.gf - a.ga - (b.gf - b.ga) ||
    b.p - a.p ||
    a.name.localeCompare(b.name) ||
    a.code.localeCompare(b.code);
  const bestMatchup = rows.length ? [...rows].sort(better)[0] : null;
  const toughest =
    bestMatchup && rows.length > 1
      ? ([...rows].sort(worse).find((r) => h2hKey(r) !== h2hKey(bestMatchup)) ?? null)
      : null;

  return {
    played,
    won,
    drawn,
    lost,
    gf,
    ga,
    gd: gf - ga,
    points: won * 3 + drawn,
    winRate: pct(won, played),
    drawRate: pct(drawn, played),
    lossRate: pct(lost, played),
    unbeatenRate: pct(won + drawn, played),
    goalsPerMatch: per(gf, played),
    concededPerMatch: per(ga, played),
    scoringRate: pct(scored, played),
    cleanSheets: clean,
    cleanSheetRate: pct(clean, played),
    biggestWin: biggest
      ? {
          matchId: biggest.id,
          gf: biggest.gf,
          ga: biggest.ga,
          opponent: biggest.opponent,
          tournament: biggest.tournament,
          tournamentLabel: biggest.tournamentLabel,
          round: biggest.round,
        }
      : null,
    longestWinStreak: bestWin,
    longestUnbeatenStreak: bestUnbeaten,
    currentStreak,
    form: games.slice(-5).map((m) => m.outcome),
    headToHead: rows.sort((a, b) => b.p - a.p || a.name.localeCompare(b.name)),
    bestMatchup,
    toughestOpponent: toughest,
  };
}

/**
 * The dossier's scope: a tournament the player took part in (?t=<id>), or
 * the whole career ("all") for anything else.
 */
export function resolveScope(
  career: readonly Pick<CareerEntry, "id">[],
  t: string | null | undefined,
): string {
  return t && career.some((c) => c.id === t) ? t : "all";
}

/**
 * How one tournament ended for the player, dual-crown safe: the cup podium is
 * the finish of a League + Knockout season (League Winner is its own badge,
 * never "1st"); a league's final table place; a running one is "not final".
 * `rank` is set only for a real final placing.
 */
export function seasonFinish(
  c: Pick<
    CareerEntry,
    "format" | "finished" | "podium" | "position" | "qualified" | "field"
  >,
): { label: string; rank: number | null; final: boolean } {
  if (c.finished && c.podium)
    return { label: PLACE_LABEL[c.podium], rank: c.podium, final: true };
  if (c.finished) {
    if (c.format === "league" && c.position)
      return {
        label: `Finished ${ordinal(c.position)} of ${c.field}`,
        rank: c.position,
        final: true,
      };
    if (c.qualified) return { label: "Knockout reached", rank: null, final: true };
    return { label: "Finished", rank: null, final: true };
  }
  if (c.format !== "knockout" && c.position)
    return {
      label: `Now ${ordinal(c.position)} of ${c.field} (not final)`,
      rank: null,
      final: false,
    };
  return { label: "In progress", rank: null, final: false };
}

/** Best final placing across completed tournaments (cup podium or league table). */
export function bestFinish(
  career: readonly Parameters<typeof seasonFinish>[0][],
): { rank: number; label: string } | null {
  const ranks = career
    .map((c) => ({ c, f: seasonFinish(c) }))
    .filter(({ f }) => f.rank !== null);
  if (!ranks.length) return null;
  const top = ranks.reduce((a, b) => (b.f.rank! < a.f.rank! ? b : a));
  return {
    rank: top.f.rank!,
    label: top.c.podium ? PLACE_LABEL[top.c.podium] : ordinal(top.f.rank!),
  };
}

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
  const [fixtures, podium, qualified] = ids.length
    ? await Promise.all([
        sql<
          {
            id: string;
            tournament_id: string;
            round: number;
            slot: number;
            home: string;
            away: string;
            home_score: number | null;
            away_score: number | null;
          }[]
        >`select id,tournament_id,round,slot,home,away,home_score,away_score from fixture
          where tournament_id = any(${ids}) and stage='league' and away is not null`,
        sql<
          { tournament_id: string; place: number }[]
        >`select po.tournament_id,po.place from podium po join tournament t on t.id=po.tournament_id
          where po.tournament_id = any(${ids}) and po.player_id=${player.id} and t.status='completed'`, // draft podiums never count (C5)
        sql<
          { tournament_id: string; rank: number }[]
        >`select tournament_id,rank from qualification where tournament_id = any(${ids}) and player_id=${player.id}`,
      ])
    : [[], [], []];
  const entrants = ids.length ? await tournamentParticipants(sql, ids) : [];

  const people = new Map(
    entrants.map((e) => [
      e.id,
      { code: playerCode(e.no), name: e.name, isGuest: e.guest },
    ]),
  );
  const order = new Map(ids.map((id, i) => [id, i]));
  const labels = new Map(tournaments.map((t) => [t.id, tournamentLabel(t)]));

  const career: CareerEntry[] = tournaments.map((t) => {
    const field = entrants.filter((e) => e.tournament_id === t.id);
    const results = fixtures
      .filter((f) => f.tournament_id === t.id && f.home_score !== null)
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

  const mine = fixtures
    .filter((f) => f.home === player.id || f.away === player.id)
    .sort(
      (a, b) =>
        order.get(a.tournament_id)! - order.get(b.tournament_id)! ||
        a.round - b.round ||
        a.slot - b.slot,
    )
    .map((f): CareerMatch => {
      const home = f.home === player.id;
      const gf = home ? f.home_score : f.away_score,
        ga = home ? f.away_score : f.home_score;
      const opp = people.get(home ? f.away : f.home) ?? {
        code: "XG-????",
        name: "Player",
        isGuest: false,
      };
      return {
        id: f.id,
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

  // Keyed by opponent and name: every guest shares GUEST_CODE.
  const h2h = new Map<
    string,
    {
      code: string;
      name: string;
      isGuest: boolean;
      p: number;
      w: number;
      d: number;
      l: number;
      gf: number;
      ga: number;
    }
  >();
  for (const m of playedMatches) {
    const key = m.opponent.isGuest
      ? `guest:${m.opponent.name}`
      : m.opponent.code;
    const r = h2h.get(key) ?? {
      ...m.opponent,
      p: 0,
      w: 0,
      d: 0,
      l: 0,
      gf: 0,
      ga: 0,
    };
    r.p++;
    r.gf += m.gf!;
    r.ga += m.ga!;
    if (m.outcome === "W") r.w++;
    else if (m.outcome === "D") r.d++;
    else r.l++;
    h2h.set(key, r);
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
    headToHead: [...h2h.values()].sort(
      (a, b) => b.p - a.p || a.name.localeCompare(b.name),
    ),
    // The dossier: the whole career and each tournament on its own.
    analytics: {
      all: playerAnalytics(playedMatches),
      byTournament: Object.fromEntries(
        career.map((c) => [
          c.id,
          playerAnalytics(playedMatches.filter((m) => m.tournament === c.id)),
        ]),
      ) as Record<string, Analytics>,
    },
  };
});

export type Profile = NonNullable<Awaited<ReturnType<typeof getProfile>>>;
