import { ordinal, PLACE_LABEL, type FormatChoice } from "./labels";

/*
 * Client-safe player analytics: pure functions over a player's matches and
 * tournament entries, shared by the public profile (/players/[id]) and the
 * Player Hub. No database access here; profile.ts loads the data.
 */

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

