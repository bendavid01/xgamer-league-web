import type { Metadata } from "next";
import Link from "next/link";
import {
  BarChart3,
  CalendarDays,
  ChevronRight,
  Layers,
  Trophy,
} from "lucide-react";
import { PageTitle, Unavailable } from "@/components/LeagueUI";
import { LaurelTrophy } from "@/components/ChampionsArt";
import { getRecords } from "@/lib/records";
import { championsLanding } from "@/lib/champions";
import {
  championTitle,
  FORMAT_SHORT,
  formatChoice,
  LEAGUE_WINNER,
} from "@/lib/labels";
import {
  listTournaments,
  STATUS_LABEL,
  type PublicTournament,
} from "@/lib/tournaments";

export const dynamic = "force-dynamic";
const SUBTITLE =
  "Hall of Fame · Explore the history of every XGamer competition.";
export const metadata: Metadata = { title: "Champions", description: SUBTITLE };

/** What the slim live line says, by the season's real status. */
const LIVE_NOW: Partial<Record<PublicTournament["status"], string>> = {
  open: "· registration is open",
  locked: "· starting soon",
  league: "is live now",
  knockout: "is live now",
};

/**
 * Champions landing, tournament-first and compact:
 * Hall of Fame → Tournaments → Archive → All-Time Ranking.
 * The all-time tables live on /champions/rankings.
 */
export default async function Champions() {
  const [records, list] = await Promise.all([getRecords(), listTournaments()]);
  const heading = (
    <PageTitle
      compact
      label="HALL OF FAME"
      title="Champions."
      description={SUBTITLE}
    />
  );
  if (!records)
    return (
      <div className="page-shell py-12">
        <div className="champ-home">
          {heading}
          <Unavailable />
        </div>
      </div>
    );
  const tournaments = [
    ...(list?.live ?? []),
    ...(list?.upcoming ?? []),
    ...(list?.past ?? []),
  ];
  // Trophy cards only for finished tournaments; running seasons get one slim line.
  const { completed, live } = championsLanding(list);
  const official = new Set(records.hall.map((h) => h.id));
  // No official champion yet: still being played, or finished but final positions not confirmed.
  const undecided = tournaments.filter(
    (t) =>
      t.status === "league" ||
      t.status === "knockout" ||
      (t.status === "completed" && !official.has(t.id)),
  );

  return (
    <div className="page-shell py-12">
      <div className="champ-home">
        {heading}

        <section aria-labelledby="hall" className="champ-fame">
          <div className="champ-fame-head">
            <LaurelTrophy className="champ-fame-emblem" />
            <div className="min-w-0">
              <h2 id="hall" className="champ-fame-title">
                Hall of Fame
              </h2>
              <p className="champ-fame-text">
                Official champions of completed tournaments.
              </p>
            </div>
          </div>
          {records.hall.length || undecided.length ? (
            <ul className="champ-fame-list">
              {records.hall.map((h) => {
                const champion = h.places[0];
                return (
                  <li key={h.id}>
                    <Link
                      href={`/champions/${h.id}`}
                      className="champ-fame-row"
                    >
                      <span className="champ-fame-icon" aria-hidden="true">
                        <Trophy />
                      </span>
                      <span className="champ-fame-info">
                        <span className="champ-fame-name">{h.label}</span>
                        <span className="champ-fame-sub">
                          {championTitle(h)}
                          {champion && (
                            <>
                              : <b>{champion.name}</b>{" "}
                              <span className="champ-code">
                                {champion.code}
                              </span>
                            </>
                          )}
                        </span>
                        {h.leagueWinner && (
                          // A separate honour, never a second title.
                          <span className="champ-fame-sub">
                            {LEAGUE_WINNER}: <b>{h.leagueWinner.name}</b>{" "}
                            <span className="champ-code">
                              {h.leagueWinner.code}
                            </span>
                          </span>
                        )}
                      </span>
                      <ChevronRight className="champ-chev" aria-hidden="true" />
                    </Link>
                  </li>
                );
              })}
              {undecided.map((t) => (
                <li key={t.id}>
                  <Link
                    href={`/champions/${t.id}`}
                    className="champ-fame-row is-pending"
                  >
                    <span className="champ-fame-icon" aria-hidden="true">
                      <Trophy />
                    </span>
                    <span className="champ-fame-info">
                      <span className="champ-fame-name">{t.label}</span>
                      <span className="champ-fame-sub">
                        {t.status === "completed"
                          ? "Finished — champion not confirmed yet"
                          : "In progress — champion not decided"}
                      </span>
                    </span>
                    <ChevronRight className="champ-chev" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="champ-fame-empty">
              No champions yet. Winners appear here when a tournament finishes.
            </p>
          )}
        </section>

        {live.length > 0 && (
          <ul className="champ-live" aria-label="Live now">
            {live.map((t) => (
              <li key={t.id}>
                <Link
                  href={`/tournaments?t=${encodeURIComponent(t.id)}`}
                  className="champ-live-row"
                >
                  <span className="champ-live-dot" aria-hidden="true" />
                  <span className="champ-live-text">
                    <b>{t.competition ?? t.name}</b>
                    {t.season ? ` · Season ${t.season}` : ""}{" "}
                    {LIVE_NOW[t.status]}
                  </span>
                  <span className="champ-live-go">
                    View tournament <span aria-hidden="true">→</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}

        <section aria-labelledby="tournaments" className="champ-block">
          <div className="champ-block-head">
            <h2 id="tournaments" className="champ-h2">
              Completed Tournaments
            </h2>
            <span className="champ-count">{completed.length} completed</span>
          </div>
          {completed.length ? (
            <ul className="champ-cards">
              {completed.map((t) => (
                <li key={t.id}>
                  <TournamentCard t={t} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="notice">
              No completed tournaments yet. Finished seasons appear here.
            </p>
          )}
        </section>

        <nav aria-label="More from Champions" className="champ-more">
          <Link href="/champions/archive" className="champ-link-card">
            <Layers className="champ-link-icon" aria-hidden="true" />
            <span className="champ-link-text">
              <strong>Archive</strong> — Results from before XGamer 2.0
            </span>
            <ChevronRight className="champ-chev" aria-hidden="true" />
          </Link>
          <Link
            href="/champions/rankings"
            className="champ-link-card champ-rank-card"
          >
            <BarChart3 className="champ-link-icon" aria-hidden="true" />
            <span className="champ-link-text">
              <strong>All-Time Ranking</strong>
              <span className="champ-link-sub">
                Overall ranking, 14 leaderboards and match records
              </span>
            </span>
            <ChevronRight className="champ-chev" aria-hidden="true" />
          </Link>
        </nav>
      </div>
    </div>
  );
}

function TournamentCard({ t }: { t: PublicTournament }) {
  return (
    <Link href={`/champions/${t.id}`} className="champ-tcard">
      <span className="champ-tcard-art" aria-hidden="true" />
      <span className="champ-tcard-body">
        <span className={`champ-pill champ-pill-${t.status}`}>
          {STATUS_LABEL[t.status]}
        </span>
        <span className="champ-tcard-name">{t.competition ?? t.name}</span>
        <span className="champ-tcard-format">
          {FORMAT_SHORT[formatChoice(t)]}
        </span>
        {t.season && (
          <span className="champ-tcard-season">
            <CalendarDays aria-hidden="true" /> Season {t.season}
          </span>
        )}
      </span>
      <span className="champ-tcard-go">
        <span className="sr-only">Explore Tournament</span>
        <ChevronRight className="champ-chev" aria-hidden="true" />
      </span>
    </Link>
  );
}
