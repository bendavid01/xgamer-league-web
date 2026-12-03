import { Crown, Medal, Swords, Trophy } from "lucide-react";
import { PlayerName } from "@/components/PlayerName";
import { LEAGUE_WINNER, PLACE_LABEL } from "@/lib/labels";

export type BoardPlayer = { code: string; name: string };
type Matchup = { id: string; stage: string; player1: string; player2: string };

/**
 * The knockout stage of a tournament, for the public: the League Winner, the
 * Top N who qualified and the knockout matchups an organizer declared (played
 * in the eFootball app: pairings only, never scores). Server-rendered; the
 * homepage uses the compact form.
 */
export default function KnockoutBoard({
  qualified,
  leagueWinner,
  matchups,
  who,
  qualifiers,
  compact = false,
  finished = false,
  headingId,
}: {
  qualified: string[];
  leagueWinner: string | null;
  matchups: Matchup[];
  who: (id: string) => BoardPlayer;
  qualifiers: number;
  compact?: boolean;
  /** A finished season's record: no "to be declared" placeholder. */
  finished?: boolean;
  headingId: string;
}) {
  return (
    <section
      className={`ko-board${compact ? " ko-board-compact" : ""}`}
      aria-labelledby={headingId}
    >
      <h3 id={headingId} className="sr-only">
        Knockout stage
      </h3>
      {leagueWinner && (
        <p className="ko-league-winner">
          <Crown aria-hidden="true" className="ko-crown" />
          <span className="ko-label">{LEAGUE_WINNER}</span>
          <PlayerName
            code={who(leagueWinner).code}
            name={who(leagueWinner).name}
            className="ko-winner-name"
          />
        </p>
      )}
      {qualified.length > 0 && (
        <div className="ko-block">
          <h4 className="ko-label">Top {qualifiers} qualifiers</h4>
          <ol className="ko-qualified">
            {qualified.map((id, i) => (
              <li key={id}>
                <span className="ko-seed">{i + 1}</span>
                <PlayerName code={who(id).code} name={who(id).name} />
              </li>
            ))}
          </ol>
        </div>
      )}
      {!(finished && !matchups.length) && (
      <div className="ko-block">
        <h4 className="ko-label">
          <Swords aria-hidden="true" className="ko-label-icon" /> Knockout
          matchups
        </h4>
        {matchups.length ? (
          <ul className="ko-matchups">
            {matchups.map((m) => (
              <li key={m.id}>
                <span className="ko-stage">{m.stage}</span>
                <span className="ko-pair">
                  <PlayerName
                    code={who(m.player1).code}
                    name={who(m.player1).name}
                  />
                  <span className="ko-vs">vs</span>
                  <PlayerName
                    code={who(m.player2).code}
                    name={who(m.player2).name}
                  />
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="ko-empty">Knockout matchups to be declared.</p>
        )}
      </div>
      )}
    </section>
  );
}

/**
 * A finished League + Knockout season's two honours, side by side (stacked on
 * a phone): the Knockout Cup podium and the League Winner. Separate honours:
 * the League Winner is never counted as a cup title.
 */
export function CupAndLeague({
  podium,
  leagueWinner,
  who,
}: {
  podium: (string | null)[];
  leagueWinner: string | null;
  who: (id: string) => BoardPlayer;
}) {
  return (
    <div className="ko-honours">
      <section className="ko-honour" aria-labelledby="cup-podium-h">
        <h3 id="cup-podium-h" className="ko-honour-title">
          <Trophy aria-hidden="true" /> Knockout Cup podium
        </h3>
        <ol className="ko-cup">
          {podium.map((id, i) =>
            id ? (
              <li key={i} className={`ko-cup-place ko-cup-${i + 1}`}>
                {i === 0 ? (
                  <Trophy aria-hidden="true" className="ko-cup-icon" />
                ) : (
                  <Medal aria-hidden="true" className="ko-cup-icon" />
                )}
                <span className="ko-label">
                  {["1st", "2nd", "3rd"][i]} — {PLACE_LABEL[i + 1]}
                </span>
                <PlayerName
                  code={who(id).code}
                  name={who(id).name}
                  className="ko-cup-name"
                />
              </li>
            ) : null,
          )}
        </ol>
      </section>
      {leagueWinner && (
        <section
          className="ko-honour ko-honour-league"
          aria-labelledby="league-winner-h"
        >
          <h3 id="league-winner-h" className="ko-honour-title">
            <Crown aria-hidden="true" /> {LEAGUE_WINNER}
          </h3>
          <p className="ko-honour-note">#1 of the league stage</p>
          <PlayerName
            code={who(leagueWinner).code}
            name={who(leagueWinner).name}
            className="ko-cup-name"
          />
        </section>
      )}
    </div>
  );
}
