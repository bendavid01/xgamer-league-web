"use client";

import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Crown,
  Flame,
  Medal,
  Shield,
  Swords,
  Target,
  Trophy,
} from "lucide-react";
import { PlayerName } from "@/components/PlayerName";
import {
  FORMAT_SHORT,
  LEAGUE_WINNER,
  ordinal,
  PLACE_LABEL,
} from "@/lib/labels";
// Types only: profile.ts and records.ts reach the database on the server.
import type {
  Analytics,
  CareerEntry,
  CareerMatch,
  HeadToHead,
  Honour,
  seasonFinish,
} from "@/lib/profile";

type Finish = ReturnType<typeof seasonFinish>;

/** Everything the dossier shows, prepared on the server. Display fields only. */
export type ProfileViewModel = {
  player: {
    name: string;
    code: string;
    handle: string | null;
    team: string | null;
    /** Already formatted ("November 2026"). */
    since: string | null;
    retired: boolean;
  };
  trophies: { gold: number; silver: number; bronze: number; leagueWinner: number };
  overall: { rank: number; of: number; points: number } | null;
  honours: Honour[];
  /** Tournaments the player took part in, oldest first. */
  scopes: { id: string; label: string }[];
  /** "all" or a tournament id from ?t=. */
  initialScope: string;
  /** Newest first. */
  career: (CareerEntry & { finish: Finish })[];
  /** best: the best final placing (cup podium or league table), dual-crown safe. */
  totals: {
    tournaments: number;
    knockouts: number;
    best: { rank: number; label: string } | null;
  };
  analytics: { all: Analytics; byTournament: Record<string, Analytics> };
  /** Scored matches, newest first. */
  matches: CareerMatch[];
  next: CareerMatch[];
};

const TABS = ["overview", "stats", "matches", "h2h"] as const;
type Tab = (typeof TABS)[number];
type Filter = "all" | "W" | "D" | "L";

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));
const tone = (n: number) => (n > 0 ? "is-pos" : n < 0 ? "is-neg" : "is-zero");
const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;
const rise = (step: number) => ({ "--rise": step }) as CSSProperties;

export default function PlayerProfileView({ view }: { view: ProfileViewModel }) {
  const [scope, setScope] = useState(view.initialScope);
  const [tab, setTab] = useState<Tab>("overview");
  const [filter, setFilter] = useState<Filter>("all");
  const { player } = view;

  const season = scope === "all" ? null : view.career.find((c) => c.id === scope) ?? null;
  const a = season ? view.analytics.byTournament[season.id] : view.analytics.all;
  const matches = useMemo(
    () => (season ? view.matches.filter((m) => m.tournament === season.id) : view.matches),
    [season, view.matches],
  );
  const history = season ? [season] : view.career;
  const next = season ? view.next.filter((m) => m.tournament === season.id) : view.next;
  // Opponent links keep the selected season, like the rest of the site.
  const query = season ? `?t=${encodeURIComponent(season.id)}` : undefined;
  const shown = filter === "all" ? matches : matches.filter((m) => m.outcome === filter);

  const choose = (id: string) => {
    setScope(id);
    setFilter("all");
    // Keep the address shareable, without a reload or a new history entry.
    try {
      const url = new URL(window.location.href);
      if (id === "all") url.searchParams.delete("t");
      else url.searchParams.set("t", id);
      window.history.replaceState(window.history.state, "", url);
    } catch {}
  };

  return (
    <div className="page-shell py-10 pp">
      <header className="pp-hero pp-rise" style={rise(0)}>
        <div className="pp-hero-main">
          <span className="pp-monogram" aria-hidden="true">
            {player.name.slice(0, 2).toUpperCase()}
          </span>
          <div className="min-w-0">
            <p className="pp-eyebrow">
              {player.retired ? "Tournament history" : "Player dossier"}
            </p>
            <h1 className="pp-name">{player.name}</h1>
            <p className="pp-ident">
              {player.handle && <span className="pp-handle">@{player.handle}</span>}
              <span className="pp-code">{player.code}</span>
              {player.team && <span className="pp-team">{player.team}</span>}
            </p>
            {player.since && <p className="pp-since">Member since {player.since}</p>}
          </div>
        </div>
        <div className="pp-hero-side">
          <div className="pp-form-block">
            <span className="pp-label">Last {view.analytics.all.form.length || 5}</span>
            {view.analytics.all.form.length ? (
              <span className="pp-form" aria-label="Recent form, oldest to newest">
                {view.analytics.all.form.map((o, i) => (
                  <span key={i} className={`pp-chip pp-chip-${o}`}>
                    {o}
                  </span>
                ))}
              </span>
            ) : (
              <span className="pp-muted">No matches yet</span>
            )}
            {view.analytics.all.form.length > 0 && (
              <span className="pp-hint">oldest → newest</span>
            )}
          </div>
          {view.overall && (
            <div className="pp-rank">
              <span className="pp-label">XGamer Ranking</span>
              <strong>#{view.overall.rank}</strong>
              <span className="pp-hint">
                of {view.overall.of} · {view.overall.points} pts
              </span>
            </div>
          )}
        </div>
        <ul className="pp-trophies" aria-label="Honours">
          {(
            [
              ["gold", "Champion", view.trophies.gold, Trophy],
              ["silver", "Runner-up", view.trophies.silver, Medal],
              ["bronze", "3rd Place", view.trophies.bronze, Medal],
              // A separate honour: winning the league and the cup is 1 + 1.
              ["league", LEAGUE_WINNER, view.trophies.leagueWinner, Crown],
            ] as const
          ).map(([key, label, n, Icon]) => (
            <li key={key} className={`pp-trophy pp-trophy-${key} ${n ? "is-won" : ""}`}>
              <Icon aria-hidden="true" />
              <strong>{n}</strong>
              <span>{label}</span>
            </li>
          ))}
        </ul>
      </header>

      <div className="pp-scope pp-rise" style={rise(1)}>
        <div className="pp-pills" role="group" aria-label="Statistics scope">
          {[{ id: "all", label: "All-Time" }, ...view.scopes].map((s) => (
            <button
              key={s.id}
              type="button"
              className={`pp-pill ${scope === s.id ? "is-on" : ""}`}
              aria-pressed={scope === s.id}
              onClick={() => choose(s.id)}
            >
              {s.label}
            </button>
          ))}
        </div>
        {season && (
          <Link href={`/tournaments?t=${encodeURIComponent(season.id)}`} className="pp-go">
            View tournament <ArrowRight aria-hidden="true" />
          </Link>
        )}
      </div>

      <section className="pp-kpis pp-rise" style={rise(2)} aria-label="Key numbers">
        <div className="pp-kpi">
          <span className="pp-label">Record</span>
          <strong className="pp-kpi-value">
            {a.won}W · {a.drawn}D · {a.lost}L
          </strong>
          <span className="pp-hint">{plural(a.played, "match", "matches")} played</span>
          {a.played > 0 && (
            <span className="pp-wdl" aria-hidden="true">
              <i className="w" style={{ flexGrow: a.won }} />
              <i className="d" style={{ flexGrow: a.drawn }} />
              <i className="l" style={{ flexGrow: a.lost }} />
            </span>
          )}
        </div>
        <div className="pp-kpi">
          <span className="pp-label">Win rate</span>
          <strong className="pp-kpi-value">{a.played ? `${a.winRate}%` : "—"}</strong>
          <span className="pp-hint">
            {a.played
              ? `${season ? `${a.points} pts · ` : ""}${a.unbeatenRate}% unbeaten`
              : "No matches yet"}
          </span>
        </div>
        <div className="pp-kpi">
          <span className="pp-label">Goals</span>
          <strong className="pp-kpi-value">
            {a.gf} GF · {a.ga} GA
          </strong>
          <span className={`pp-gd ${tone(a.gd)}`}>{signed(a.gd)} GD</span>
        </div>
        <div className="pp-kpi">
          <span className="pp-label">{season ? "Season finish" : "Best finish"}</span>
          <strong className="pp-kpi-value">
            {season
              ? season.finish.label.replace(" (not final)", "")
              : view.totals.best
                ? ordinal(view.totals.best.rank)
                : "—"}
          </strong>
          <span className="pp-hint">
            {season
              ? season.leagueWinner
                ? `${LEAGUE_WINNER} · ${FORMAT_SHORT[season.format]}`
                : `${FORMAT_SHORT[season.format]}${season.finish.final ? "" : " · not final"}`
              : `${
                  view.totals.best && view.totals.best.label !== ordinal(view.totals.best.rank)
                    ? `${view.totals.best.label} · `
                    : ""
                }${plural(view.totals.tournaments, "tournament")} · ${plural(view.totals.knockouts, "knockout")} reached`}
          </span>
        </div>
      </section>

      <div className="pp-tabs pp-rise" style={rise(3)} role="tablist" aria-label="Profile sections">
        {TABS.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            id={`pp-tab-${t}`}
            aria-controls={`pp-panel-${t}`}
            aria-selected={tab === t}
            className={`pp-tab ${tab === t ? "is-on" : ""}`}
            onClick={() => setTab(t)}
          >
            {t === "overview" ? "Overview" : t === "stats" ? "Stats" : t === "matches" ? "Matches" : "H2H"}
            {t === "matches" && <span className="pp-count">{matches.length}</span>}
            {t === "h2h" && <span className="pp-count">{a.headToHead.length}</span>}
          </button>
        ))}
      </div>

      <div
        className="pp-panel pp-rise"
        style={rise(4)}
        role="tabpanel"
        id={`pp-panel-${tab}`}
        aria-labelledby={`pp-tab-${tab}`}
      >
        {tab === "overview" && (
          <>
            <section aria-labelledby="pp-history">
              <h2 id="pp-history" className="pp-h2">
                {season ? "Season" : "Tournament history"}
              </h2>
              {history.length ? (
                <ul className="pp-seasons">
                  {history.map((c) => (
                    <SeasonCard key={c.id} c={c} />
                  ))}
                </ul>
              ) : (
                <p className="pp-empty">No tournaments yet.</p>
              )}
            </section>

            {next.length > 0 && (
              <section aria-labelledby="pp-next" className="pp-section">
                <h2 id="pp-next" className="pp-h2">
                  Next fixtures
                </h2>
                <ul className="pp-rows">
                  {next.map((m) => (
                    <li key={m.id} className="pp-row">
                      <span className="pp-chip pp-chip-next" aria-hidden="true">
                        ·
                      </span>
                      <span className="pp-row-main">
                        <PlayerName
                          code={m.opponent.code}
                          name={m.opponent.name}
                          query={query}
                          className="pp-opp"
                        >
                          {m.home ? "vs" : "@"} {m.opponent.name}
                        </PlayerName>
                        <span className="pp-row-sub">
                          {m.tournamentLabel} · Round {m.round}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {a.bestMatchup && (
              <section aria-labelledby="pp-rivals" className="pp-section">
                <h2 id="pp-rivals" className="pp-h2">
                  Rivalry snapshot
                </h2>
                <div className="pp-rivals">
                  <Rival title="Best matchup" r={a.bestMatchup} query={query} good />
                  {a.toughestOpponent ? (
                    <Rival title="Toughest opponent" r={a.toughestOpponent} query={query} />
                  ) : (
                    <div className="pp-card pp-rival is-empty">
                      <span className="pp-label">Toughest opponent</span>
                      <span className="pp-muted">Needs a second opponent.</span>
                    </div>
                  )}
                </div>
              </section>
            )}

            <section aria-labelledby="pp-recent" className="pp-section">
              <h2 id="pp-recent" className="pp-h2">
                Recent matches
              </h2>
              {matches.length ? (
                <>
                  <MatchRows rows={matches.slice(0, 5)} query={query} showSeason={!season} />
                  {matches.length > 5 && (
                    <button type="button" className="pp-more" onClick={() => setTab("matches")}>
                      View all {matches.length} matches <ArrowRight aria-hidden="true" />
                    </button>
                  )}
                </>
              ) : (
                <p className="pp-empty">No matches played yet.</p>
              )}
            </section>
          </>
        )}

        {tab === "stats" && (
          <>
            <section aria-labelledby="pp-results">
              <h2 id="pp-results" className="pp-h2">
                Result breakdown
              </h2>
              {a.played ? (
                <div className="pp-card">
                  <div className="pp-breakdown" aria-hidden="true">
                    <i className="w" style={{ flexGrow: a.won }} />
                    <i className="d" style={{ flexGrow: a.drawn }} />
                    <i className="l" style={{ flexGrow: a.lost }} />
                  </div>
                  <dl className="pp-legend">
                    <div className="w">
                      <dt>Win</dt>
                      <dd>{a.winRate}%</dd>
                    </div>
                    <div className="d">
                      <dt>Draw</dt>
                      <dd>{a.drawRate}%</dd>
                    </div>
                    <div className="l">
                      <dt>Loss</dt>
                      <dd>{a.lossRate}%</dd>
                    </div>
                    <div>
                      <dt>Unbeaten</dt>
                      <dd>{a.unbeatenRate}%</dd>
                    </div>
                  </dl>
                </div>
              ) : (
                <p className="pp-empty">No matches played yet.</p>
              )}
            </section>

            <section aria-label="Attack and defence" className="pp-section pp-duo">
              <div className="pp-card">
                <h3 className="pp-h3">
                  <Target aria-hidden="true" /> Attack
                </h3>
                <dl className="pp-facts">
                  <Fact label="Goals per match" value={a.played ? a.goalsPerMatch.toFixed(2) : "—"} />
                  <Fact label="Scoring rate" value={a.played ? `${a.scoringRate}%` : "—"} />
                  <Fact
                    label="Biggest win"
                    value={
                      a.biggestWin ? (
                        <>
                          {a.biggestWin.gf}–{a.biggestWin.ga}{" "}
                          <span className="pp-fact-sub">
                            vs {a.biggestWin.opponent.name} · {a.biggestWin.tournamentLabel}
                          </span>
                        </>
                      ) : (
                        "—"
                      )
                    }
                  />
                  <Fact label="Goals for" value={a.gf} />
                </dl>
              </div>
              <div className="pp-card">
                <h3 className="pp-h3">
                  <Shield aria-hidden="true" /> Defence
                </h3>
                <dl className="pp-facts">
                  <Fact label="Conceded per match" value={a.played ? a.concededPerMatch.toFixed(2) : "—"} />
                  <Fact
                    label="Clean sheets"
                    value={a.played ? `${a.cleanSheets} · ${a.cleanSheetRate}%` : "—"}
                  />
                  <Fact label="Goal difference" value={<span className={tone(a.gd)}>{signed(a.gd)}</span>} />
                  <Fact label="Goals against" value={a.ga} />
                </dl>
              </div>
            </section>

            <section aria-labelledby="pp-streaks" className="pp-section">
              <h2 id="pp-streaks" className="pp-h2">
                Momentum &amp; streaks
              </h2>
              <div className="pp-streaks">
                <div className="pp-card">
                  <span className="pp-label">Longest win streak</span>
                  <strong>{a.longestWinStreak}</strong>
                </div>
                <div className="pp-card">
                  <span className="pp-label">Longest unbeaten run</span>
                  <strong>{a.longestUnbeatenStreak}</strong>
                </div>
                <div className="pp-card">
                  <span className="pp-label">Current streak</span>
                  <strong className={a.currentStreak ? `pp-streak-${a.currentStreak.kind}` : ""}>
                    {a.currentStreak && <Flame aria-hidden="true" />}
                    {a.currentStreak?.label ?? "—"}
                  </strong>
                </div>
              </div>
            </section>

            {/* All-time honours: only in the All-Time scope, never inside a season. */}
            {!season && view.honours.length > 0 && (
              <section aria-labelledby="pp-honours" className="pp-section">
                <h2 id="pp-honours" className="pp-h2">
                  XGamer leaderboard honours
                </h2>
                <p className="pp-note">
                  All-time top 3 places on the{" "}
                  <Link href="/champions/rankings">All-Time Ranking</Link> boards.
                </p>
                <ul className="pp-honours">
                  {view.honours.map((h) => (
                    <li key={h.board} className={`pp-honour pp-honour-${h.rank}`}>
                      <span className="pp-honour-rank">#{h.rank}</span>
                      <span className="pp-honour-name">{h.board}</span>
                      <span className="pp-honour-value">{h.value}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}

        {tab === "matches" && (
          <section aria-labelledby="pp-all-matches">
            <div className="pp-head">
              <h2 id="pp-all-matches" className="pp-h2">
                Matches
              </h2>
              <div className="pp-filters" role="group" aria-label="Filter by result">
                {(
                  [
                    ["all", "All", matches.length],
                    ["W", "Wins", a.won],
                    ["D", "Draws", a.drawn],
                    ["L", "Losses", a.lost],
                  ] as const
                ).map(([key, label, n]) => (
                  <button
                    key={key}
                    type="button"
                    className={`pp-filter ${filter === key ? "is-on" : ""}`}
                    aria-pressed={filter === key}
                    onClick={() => setFilter(key)}
                  >
                    {label} <span>{n}</span>
                  </button>
                ))}
              </div>
            </div>
            {shown.length ? (
              <MatchRows rows={shown} query={query} showSeason={!season} />
            ) : (
              <p className="pp-empty">
                {matches.length ? "No matches with this result." : "No matches played yet."}
              </p>
            )}
          </section>
        )}

        {tab === "h2h" && (
          <section aria-labelledby="pp-h2h">
            <h2 id="pp-h2h" className="pp-h2">
              Head-to-head
            </h2>
            {a.headToHead.length ? (
              <div className="pp-card pp-table-wrap">
                <table className="pp-table">
                  <thead>
                    <tr>
                      {["Opponent", "P", "W", "D", "L", "GF", "GA", "GD"].map((h) => (
                        <th key={h} scope="col">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {a.headToHead.map((r) => (
                      <tr key={r.isGuest ? `guest:${r.name}` : r.code}>
                        <th scope="row">
                          <PlayerName code={r.code} name={r.name} query={query} className="pp-opp" />
                        </th>
                        <td>{r.p}</td>
                        <td>{r.w}</td>
                        <td>{r.d}</td>
                        <td>{r.l}</td>
                        <td>{r.gf}</td>
                        <td>{r.ga}</td>
                        <td className={tone(r.gf - r.ga)}>{signed(r.gf - r.ga)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="pp-empty">No opponents faced yet.</p>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function Rival({
  title,
  r,
  query,
  good = false,
}: {
  title: string;
  r: HeadToHead;
  query?: string;
  good?: boolean;
}) {
  const gd = r.gf - r.ga;
  return (
    <div className={`pp-card pp-rival ${good ? "is-good" : "is-tough"}`}>
      <span className="pp-label">
        <Swords aria-hidden="true" /> {title}
      </span>
      <PlayerName code={r.code} name={r.name} query={query} className="pp-rival-name" />
      <span className="pp-rival-line">
        {r.w}W {r.d}D {r.l}L · {plural(r.p, "match", "matches")} ·{" "}
        <span className={tone(gd)}>{signed(gd)} GD</span>
      </span>
    </div>
  );
}

function SeasonCard({ c }: { c: CareerEntry & { finish: Finish } }) {
  return (
    <li className={`pp-card pp-season ${c.finished && c.podium ? `is-p${c.podium}` : ""}`}>
      <div className="pp-season-top">
        <div className="min-w-0">
          <Link href={`/tournaments?t=${encodeURIComponent(c.id)}`} className="pp-season-name">
            {c.label}
          </Link>
          <span className="pp-season-meta">
            {FORMAT_SHORT[c.format]}
            {c.team && <> · {c.team}</>}
          </span>
        </div>
        <span className="pp-badges">
          {c.finished && c.podium ? (
            <span className={`pp-badge pp-badge-${c.podium}`}>
              {c.podium === 1 ? <Trophy aria-hidden="true" /> : <Medal aria-hidden="true" />}
              {PLACE_LABEL[c.podium]}
            </span>
          ) : (
            <span className="pp-badge">{c.finish.label}</span>
          )}
          {c.leagueWinner && (
            <span className="pp-badge pp-badge-league">
              <Crown aria-hidden="true" />
              {LEAGUE_WINNER}
            </span>
          )}
          {c.qualified && !c.podium && c.finish.label !== "Knockout reached" && (
            <span className="pp-badge pp-badge-q">Qualified</span>
          )}
        </span>
      </div>
      {c.played > 0 && (
        <p className="pp-season-line">
          <span>
            <b>{c.won}</b>W <b>{c.drawn}</b>D <b>{c.lost}</b>L
          </span>
          <span>
            Goals <b>{c.gf}</b>–<b>{c.ga}</b>
          </span>
          <span>
            <b>{c.pts}</b> pts
          </span>
        </p>
      )}
      {c.finished && (
        <Link href={`/champions/${encodeURIComponent(c.id)}`} className="pp-season-link">
          Season records <ArrowRight aria-hidden="true" />
        </Link>
      )}
    </li>
  );
}

function MatchRows({
  rows,
  query,
  showSeason,
}: {
  rows: CareerMatch[];
  query?: string;
  showSeason: boolean;
}) {
  return (
    <ul className="pp-rows">
      {rows.map((m) => (
        <li key={m.id} className="pp-row">
          <span className={`pp-chip pp-chip-${m.outcome}`}>{m.outcome}</span>
          <span className="pp-row-main">
            <PlayerName code={m.opponent.code} name={m.opponent.name} query={query} className="pp-opp" />
            <span className="pp-row-sub">
              {m.home ? "Home" : "Away"} · Round {m.round}
              {showSeason && <> · {m.tournamentLabel}</>}
            </span>
          </span>
          <span className="pp-score">
            {m.gf} – {m.ga}
          </span>
        </li>
      ))}
    </ul>
  );
}
