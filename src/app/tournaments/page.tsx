import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ArrowUpRight, Trophy } from "lucide-react";
import { PageTitle, Unavailable } from "@/components/LeagueUI";
import LeaderboardClient from "@/components/LeaderboardClient";
import AutoRefresh from "@/components/AutoRefresh";
import LiveChannels from "@/components/live/LiveChannels";
import LiveHeader from "@/components/live/LiveHeader";
import TournamentTile from "@/components/TournamentTile";
import KnockoutBoard, { CupAndLeague } from "@/components/KnockoutBoard";
import RoundList, { type HubRound } from "@/components/hub/RoundList";
import {
  getTournament,
  listTournaments,
  STATUS_LABEL,
  type PublicFixture,
  type PublicTournament,
} from "@/lib/tournaments";
import { getLiveStatus, REFRESH_SECONDS } from "@/lib/live";
import { publicTournamentView } from "@/lib/public-view";
import { PlayerCode, PlayerName } from "@/components/PlayerName";
import { FORMAT_LABEL, formatChoice, PLACE_LABEL } from "@/lib/labels";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Tournaments",
  description:
    "Fixtures, results, standings and players for every XGamer eFootball tournament.",
};

const TABS = [
  ["live", "Live"],
  ["fixtures", "Fixtures"],
  ["results", "Results"],
  ["standings", "Standings"],
  ["players", "Players"],
  ["updates", "Updates"],
] as const;
type Tab = (typeof TABS)[number][0];

const defaultTab = (t: PublicTournament): Tab =>
  // Knockout-only tournaments are played in the eFootball app: news first.
  t.format === "knockout"
    ? "updates"
    : t.status === "league"
      ? "fixtures"
      : t.status === "completed" || t.status === "knockout"
        ? "standings"
        : "players";

export default async function Tournaments({
  searchParams,
}: {
  searchParams: Promise<{ t?: string; tab?: string; past?: string }>;
}) {
  const params = await searchParams;
  const list = await listTournaments();
  if (!list)
    return (
      <div className="page-shell py-12">
        <PageTitle
          compact
          label="COMPETE / EFOOTBALL"
          title="Tournaments."
          description="Fixtures, results, standings and players."
        />
        <Unavailable />
      </div>
    );
  const all = [...list.live, ...list.upcoming, ...list.past];
  const chosen = all.find((t) => t.id === params.t);
  // No tournament picked: the selection page (nothing is chosen automatically).
  if (!chosen)
    return (
      <TournamentCards
        list={list}
        tab={TABS.some(([k]) => k === params.tab) ? params.tab! : null}
        showAllPast={params.past === "all"}
        missing={!!params.t}
      />
    );
  const tab: Tab = TABS.some(([k]) => k === params.tab)
    ? (params.tab as Tab)
    : defaultTab(chosen);
  const [loaded, stream] = await Promise.all([
    // A database failure shows "temporarily unavailable" below (data null).
    getTournament(chosen.id).catch(() => null),
    tab === "live" ? getLiveStatus() : Promise.resolve(null),
  ]);
  // Public keys only from here on: no player or fixture UUID reaches the page (F6).
  const data = loaded ? publicTournamentView(loaded) : null;
  const t = chosen;
  const format = formatChoice(t);
  const players = data?.players ?? [];
  const byId = new Map(players.map((p) => [p.id, p]));
  const who = (id: string) => {
    const p = byId.get(id);
    return p ? { name: p.name, code: p.code } : { name: "Player", code: "" };
  };
  const toRounds = (fixtures: PublicFixture[], newestFirst = false) => {
    const map = new Map<number, HubRound>();
    for (const f of fixtures) {
      const r = map.get(f.round) ?? { round: f.round, matches: [] };
      r.matches.push({
        id: f.id,
        home: who(f.home),
        away: who(f.away),
        homeScore: f.home_score,
        awayScore: f.away_score,
      });
      map.set(f.round, r);
    }
    const out = [...map.values()].sort((a, b) => a.round - b.round);
    return newestFirst ? out.reverse() : out;
  };
  const fixtures = data?.fixtures ?? [];
  const upcoming = fixtures.filter((f) => f.home_score === null);
  const done = fixtures.filter((f) => f.home_score !== null);
  const qualified = new Set(data?.qualified ?? []);
  const knockoutOnly = format === "knockout";
  const href = (k: Tab) =>
    `/tournaments?t=${encodeURIComponent(t.id)}&tab=${k}`;

  return (
    <div className="page-shell py-12">
      <Link href="/tournaments" className="hub-back">
        <ArrowLeft size={16} aria-hidden="true" /> All tournaments
      </Link>
      <header className="hub-head">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-2xl sm:text-3xl font-bold">{t.label}</h2>
          <span className={`status-pill status-${t.status}`}>
            {STATUS_LABEL[t.status]}
          </span>
        </div>
        <p className="text-slate-400 mt-2">
          {FORMAT_LABEL[format]}
          {format !== "knockout" && t.legs === 2 ? " · home & away" : ""}
          {format === "league_knockout" ? ` · Top ${t.qualifiers} qualify` : ""}
          {players.length ? ` · ${players.length} players` : ""}
          {t.starts_on
            ? ` · starts ${new Date(t.starts_on).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}`
            : ""}
          {t.prize ? ` · Prize: ${t.prize}` : ""}
        </p>
        {t.description && (
          <p className="text-slate-300 mt-3 max-w-3xl">{t.description}</p>
        )}
        {t.status === "open" && (
          <Link href={`/register?t=${t.id}`} className="button-primary mt-4">
            Register now <ArrowUpRight size={16} />
          </Link>
        )}
      </header>
      {data && t.status === "knockout" && (
        // From "Confirm Top N" until the cup is decided: on every tab.
        <div className="mb-6">
          <KnockoutBoard
            qualified={data.qualified}
            leagueWinner={data.leagueWinner}
            matchups={data.matchups}
            who={who}
            qualifiers={t.qualifiers}
            headingId="knockout-stage"
          />
        </div>
      )}
      <nav className="hub-tabs" aria-label="Tournament sections">
        {TABS.map(([k, label]) => (
          <Link
            key={k}
            href={href(k)}
            aria-current={k === tab ? "page" : undefined}
            className={k === tab ? "hub-tab hub-tab-on" : "hub-tab"}
          >
            {k === "live" && <span className="live-dot" aria-hidden="true" />}
            {label}
          </Link>
        ))}
      </nav>
      {t.status === "league" && <AutoRefresh />}
      {!data ? (
        <Unavailable />
      ) : tab === "live" ? (
        // Global XGamer broadcasts — the same data as /live, never tied to this tournament.
        <div className="space-y-5">
          <LiveHeader note="These are XGamer's official channels. Broadcasts may include other content and aren't necessarily about this tournament." />
          <LiveChannels
            initial={stream ?? []}
            refreshSeconds={REFRESH_SECONDS}
          />
        </div>
      ) : tab === "fixtures" ? (
        knockoutOnly ? (
          <KnockoutNote />
        ) : (
          <RoundList
            rounds={toRounds(upcoming)}
            empty={
              fixtures.length
                ? "Every match has been played. See Results."
                : "Fixtures appear here once the organizers generate them."
            }
          />
        )
      ) : tab === "results" ? (
        knockoutOnly ? (
          <KnockoutNote />
        ) : (
          <RoundList rounds={toRounds(done, true)} empty="No results yet." />
        )
      ) : tab === "standings" ? (
        <div className="space-y-6">
          {data.podium[0] &&
            (format === "league_knockout" ? (
              // Two separate honours, side by side: never one title.
              <CupAndLeague
                podium={data.podium}
                leagueWinner={data.leagueWinner}
                who={who}
              />
            ) : (
              <PodiumStrip podium={data.podium} who={who} />
            ))}
          {t.status === "completed" &&
            (data.matchups.length > 0 || qualified.size > 0) && (
              // The season's record: who qualified and who met whom.
              <KnockoutBoard
                qualified={data.qualified}
                leagueWinner={null}
                matchups={data.matchups}
                who={who}
                qualifiers={t.qualifiers}
                finished
                headingId="knockout-record"
              />
            )}
          {knockoutOnly ? (
            !data.podium[0] && <KnockoutNote />
          ) : (
            <LeaderboardClient
              // The server's table, trimmed to what is shown: no match list
              // is sent to the browser and nothing is recalculated there.
              standings={data.standings.map((r) => ({
                id: r.id,
                name: r.name,
                group: null,
                played: r.played,
                won: r.won,
                drawn: r.drawn,
                lost: r.lost,
                gd: r.gd,
                pts: r.pts,
              }))}
              links={Object.fromEntries(
                players
                  .filter((p) => !p.isGuest)
                  .map((p) => [p.id, `/players/${p.code}`]),
              )}
              cutoff={format === "league_knockout" ? t.qualifiers : null}
            />
          )}
        </div>
      ) : tab === "updates" ? (
        data.updates.length ? (
          <ol className="updates-list">
            {data.updates.map((u) => (
              <li key={u.id} className="panel update-card">
                <time dateTime={u.created_at}>
                  {new Date(u.created_at).toLocaleDateString("en-IN", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                    timeZone: "Asia/Kolkata",
                  })}
                </time>
                <h3>{u.title}</h3>
                <p>{u.message}</p>
              </li>
            ))}
          </ol>
        ) : (
          <p className="notice">
            No updates yet. Announcements from the organizers appear here.
          </p>
        )
      ) : players.length ? (
        <ul className="hub-players">
          {players.map((p) => (
            <li key={p.id}>
              <PlayerName
                code={p.code}
                name={p.name}
                badge={false}
                className="panel hub-player"
              >
                <span className="hub-avatar" aria-hidden="true">
                  {p.name.slice(0, 2).toUpperCase()}
                </span>
                <span className="min-w-0">
                  <strong>
                    {p.name}
                    {qualified.has(p.id) && (
                      <span className="qualified-badge">Qualified</span>
                    )}
                  </strong>
                  <span className="block text-sm text-slate-400">
                    {p.team ?? "—"} · <PlayerCode code={p.code} />
                  </span>
                </span>
              </PlayerName>
            </li>
          ))}
        </ul>
      ) : (
        <p className="notice">
          {t.status === "open"
            ? "Registration is open. Confirmed players appear here."
            : "Players appear here once the organizers confirm them."}
        </p>
      )}
    </div>
  );
}

function KnockoutNote() {
  return (
    <p className="notice">
      Knockout matches are played in the eFootball app. Final positions appear
      here when the tournament ends.
    </p>
  );
}

function PodiumStrip({
  podium,
  who,
}: {
  podium: (string | null)[];
  who: (id: string) => { name: string; code: string };
}) {
  return (
    <ol className="podium-strip" aria-label="Final positions">
      {podium.map((id, i) =>
        id ? (
          <li key={i} className={`podium-card podium-${i + 1}`}>
            <Trophy aria-hidden="true" className="podium-icon" />
            <span className="podium-place">{PLACE_LABEL[i + 1]}</span>
            <PlayerName
              code={who(id).code}
              name={who(id).name}
              className="podium-name"
            />
          </li>
        ) : null,
      )}
    </ol>
  );
}

const PAST_SHOWN = 3;

/** /tournaments with nothing selected: one card per published tournament. */
function TournamentCards({
  list,
  tab,
  showAllPast,
  missing,
}: {
  list: {
    live: PublicTournament[];
    upcoming: PublicTournament[];
    past: PublicTournament[];
  };
  tab: string | null;
  showAllPast: boolean;
  missing: boolean;
}) {
  const past = showAllPast ? list.past : list.past.slice(0, PAST_SHOWN);
  const groups = [
    { id: "live", title: "Live", items: list.live },
    { id: "upcoming", title: "Upcoming", items: list.upcoming },
    { id: "past", title: "Completed", items: past },
  ].filter((g) => g.items.length);
  return (
    <div className="page-shell py-12">
      <PageTitle
        compact
        label="COMPETE / EFOOTBALL"
        title="Tournaments."
        description="Choose a tournament to see its fixtures, results, standings, players and updates."
      />
      {missing && (
        <p className="notice mb-8">
          That tournament isn&apos;t available. Pick one below.
        </p>
      )}
      {groups.length ? (
        <div className="space-y-10">
          {groups.map((g) => (
            <section key={g.id} aria-labelledby={`group-${g.id}`}>
              <h2 id={`group-${g.id}`} className="t-group-title">
                {g.title}
              </h2>
              <ul className="xg-tiles">
                {g.items.map((t) => (
                  <li key={t.id}>
                    <TournamentTile
                      t={t}
                      href={`/tournaments?t=${encodeURIComponent(t.id)}${tab ? `&tab=${tab}` : ""}`}
                    />
                  </li>
                ))}
              </ul>
              {g.id === "past" && list.past.length > PAST_SHOWN && (
                <Link
                  href={
                    showAllPast
                      ? "/tournaments"
                      : `/tournaments?past=all${tab ? `&tab=${tab}` : ""}#group-past`
                  }
                  className="editorial-link mt-5"
                >
                  {showAllPast
                    ? "Show fewer"
                    : `Show all ${list.past.length} completed tournaments`}
                </Link>
              )}
            </section>
          ))}
        </div>
      ) : (
        <p className="notice">
          No tournament is published yet. Join our Discord to hear about the
          next one.
        </p>
      )}
    </div>
  );
}
