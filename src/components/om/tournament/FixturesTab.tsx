"use client";
import { useState } from "react";
import { cutoffTie, levelOnTable } from "@/lib/tournament";
import { fieldOpenFor } from "../labels";
import type { Act, Match, Workspace } from "../types";
import { InlineError, ReasonField, reasonOk, useInlineAct } from "./inline";
import MatchupsPanel from "./MatchupsPanel";
import s from "../om.module.css";

type Row = Workspace["standings"][number];

/** Fixtures & Scores: league fixtures by round, or the knockout status controls. */
export default function FixturesTab({
  data,
  act,
  names,
}: {
  data: Workspace;
  act: Act;
  names: Map<string, string>;
}) {
  const t = data.tournament;
  const admin = data.user.role === "admin";
  const fieldOpen = fieldOpenFor(t.status);
  const missingIds = data.applications
    .filter((a) => a.status === "approved" && !a.efootballId)
    .map((a) => a.gaming_name);
  const [reviewing, setReviewing] = useState(false);
  // null = follow the default (Unplayed while anything is left to score).
  const [picked, setPicked] = useState<View | null>(null);
  // Refusals for the stage buttons, shown right under them.
  const stage = useInlineAct(act);
  // Knockout matchups: main admins, and coordinators with results access
  // (who propose; a main admin approves).
  const matchups =
    (admin || data.user.operations.includes("results")) &&
    (t.format === "knockout" || t.knockout) &&
    ["knockout", "completed"].includes(t.status) ? (
      <MatchupsPanel data={data} act={act} names={names} />
    ) : null;
  const anyScore = data.fixtures.some((f) => f.home_score !== null);
  const allScored =
    data.fixtures.length > 0 &&
    data.fixtures.every((f) => f.home_score !== null);
  // "Mark completed" needs 1st, 2nd and 3rd (fewer only with fewer players).
  const approvedCount = data.applications.filter(
    (a) => a.status === "approved",
  ).length;
  const podiumReady = data.podium
    .slice(0, Math.min(3, approvedCount))
    .every(Boolean);
  const complete = (
    <>
      <button
        className="button-primary"
        disabled={!podiumReady}
        onClick={() =>
          confirm(
            "Mark this tournament completed?\n\nThe final positions go public on the website, player profiles and rankings.",
          ) && void stage.run({ action: "complete" }, "Tournament completed.")
        }
      >
        Mark completed
      </button>
      {!podiumReady && (
        <span className="text-sm text-slate-400 self-center">
          Record 1st, 2nd and 3rd in Standings &amp; Podium first.
        </span>
      )}
    </>
  );

  if (t.format === "knockout")
    return (
      <div className="space-y-6">
        <section className="panel p-4 md:p-7 space-y-4">
          <h3 className="text-xl font-bold">
            Knockout (played in the eFootball app)
          </h3>
          <p className="text-slate-400">
            Approved players play the knockout in the app. Use these to keep the
            website status right.
          </p>
          {missingIds.length > 0 && (
            <p className="notice text-amber-200">
              Reminder — no eFootball ID yet for: {missingIds.join(", ")}.
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            {t.status === "locked" && (
              <button
                className="button-primary"
                onClick={() =>
                  void stage.run({ action: "start" }, "Knockout started.")
                }
              >
                Start knockout
              </button>
            )}
            {t.status === "knockout" && complete}
            {["draft", "open"].includes(t.status) && (
              <p className="text-sm text-slate-400">
                Close registration first (Setup & Announcements).
              </p>
            )}
          </div>
          <InlineError message={stage.error} />
          {admin && <StepBack t={t} act={act} />}
        </section>
        {matchups}
      </div>
    );

  const rounds = new Map<number, Match[]>();
  for (const f of data.fixtures)
    rounds.set(f.round, [...(rounds.get(f.round) ?? []), f]);
  const scored = data.fixtures.filter((f) => f.home_score !== null).length;
  const remaining = data.fixtures.length - scored;
  // An empty side can't be shown: all scored → Finished, nothing scored → Unplayed.
  const view: View = !remaining
    ? "finished"
    : !scored
      ? "unplayed"
      : (picked ?? "unplayed");
  const showRound = (all: Match[]) =>
    all.filter((f) => (f.home_score === null) === (view === "unplayed"));
  // The same cutoff rule as the server: level on points, goal difference AND
  // goals scored across places N and N+1. Only then is a playoff needed.
  const tie =
    t.status === "league" && t.knockout && allScored
      ? cutoffTie(data.standings, t.qualifiers)
      : null;

  return (
    <div className="space-y-6">
      {admin && (
        <section className="panel p-4 md:p-7 space-y-4">
          {missingIds.length > 0 && (
            <p className="notice text-amber-200">
              Reminder — no eFootball ID yet for: {missingIds.join(", ")}. You
              can add them any time.
            </p>
          )}
          {fieldOpen ? (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                const shuffle =
                  new FormData(e.currentTarget).get("shuffle") === "on";
                if (
                  confirm(
                    "Generate the league fixtures for all approved players? Player changes lock until you reset.",
                  )
                )
                  void stage.run(
                    { action: "generate", shuffle },
                    "Fixtures generated. They're live on the website.",
                  );
              }}
            >
              <h3 className="text-xl font-bold">Generate league fixtures</h3>
              <p className="text-slate-400">
                {t.legs === 2 ? "Home & away" : "Single matches"}
                {t.opponents
                  ? `, ${t.opponents} matches per player`
                  : ", everyone plays everyone"}
                {t.knockout ? `, then Top ${t.qualifiers} to the knockout` : ""}
                . Change this in Setup & Announcements.
              </p>
              <label className="om-check">
                <input type="checkbox" name="shuffle" defaultChecked /> Random
                draw
              </label>
              <div className="om-footer">
                <span className="text-sm text-slate-400">
                  {t.status !== "locked" ? "Close registration first." : ""}
                </span>
                <button
                  className="button-primary"
                  disabled={t.status !== "locked"}
                >
                  Generate fixtures
                </button>
              </div>
            </form>
          ) : (
            <div className="flex flex-wrap gap-3">
              {t.status === "league" && !anyScore && (
                <button
                  className="button-secondary"
                  onClick={() =>
                    confirm(
                      "Remove all fixtures? Possible only before any score.",
                    ) &&
                    void stage.run({ action: "reset" }, "Fixtures removed.")
                  }
                >
                  Reset fixtures
                </button>
              )}
              {t.status === "league" && t.knockout && (
                <button
                  className="button-primary"
                  disabled={!allScored || !!tie}
                  onClick={() =>
                    confirmTopN(
                      t.qualifiers,
                      data.standings.slice(0, t.qualifiers),
                    ) &&
                    void stage.run(
                      { action: "qualify" },
                      `Top ${t.qualifiers} confirmed for the knockout.`,
                    )
                  }
                >
                  Confirm Top {t.qualifiers}
                </button>
              )}
              {t.status === "league" && !t.knockout && (
                <button
                  className="button-primary"
                  disabled={!allScored}
                  onClick={() => setReviewing(true)}
                >
                  Finish league
                </button>
              )}
              {t.status === "knockout" && complete}
              {t.status === "league" && !allScored && (
                <span className="text-sm text-slate-400 self-center">
                  Enter every score to finish the league.
                </span>
              )}
              {tie && (
                <span className="text-sm text-amber-200 self-center">
                  Players are tied at the Top {t.qualifiers} cutoff. Settle the
                  playoff below.
                </span>
              )}
            </div>
          )}
          <InlineError message={stage.error} />
          {reviewing && t.status === "league" && !t.knockout && (
            <FinishLeague
              data={data}
              act={act}
              cancel={() => setReviewing(false)}
            />
          )}
          {tie && <TieBox key={t.revision} data={data} tie={tie} act={act} />}
          <StepBack t={t} act={act} />
        </section>
      )}
      {matchups}
      {data.fixtures.length === 0 ? (
        <p className="notice">Fixtures appear here after they are generated.</p>
      ) : (
        <>
          <div className={s.toolbar}>
            <span className={s.panelHint}>
              <span className={s.num}>{scored}</span> of{" "}
              <span className={s.num}>{data.fixtures.length}</span> scored
            </span>
            <ViewSwitch
              name={`fixtures-view-${t.id}`}
              view={view}
              remaining={remaining}
              scored={scored}
              onChange={setPicked}
            />
          </div>
          {/* Keyed by view so the list fades in after the thumb slides. */}
          <div key={view} className={`${s.fixtureView} space-y-6`}>
            {[...rounds].map(([round, all]) => {
              const list = showRound(all);
              if (!list.length) return null;
              const left = all.filter((f) => f.home_score === null).length;
              return (
                <section key={round} className="panel p-4 md:p-6">
                  <div className={s.roundHead}>
                    <h3 className="text-lg font-semibold">Round {round}</h3>
                    <span
                      className={s.badge}
                      data-tone={left ? undefined : "ok"}
                    >
                      {left ? `${left} to play` : "Complete"}
                    </span>
                  </div>
                  <div className="space-y-3">
                    {list.map((f) => (
                      <ScoreRow
                        key={f.id}
                        f={f}
                        t={t}
                        act={act}
                        names={names}
                      />
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

/** The irreversible-looking step, spelled out: who goes through, what freezes. */
function confirmTopN(n: number, top: { name: string }[]) {
  return confirm(
    `Confirm these Top ${n} for the knockout?\n\n${top
      .map((p, i) => `${i + 1}. ${p.name}`)
      .join(
        "\n",
      )}\n\nLeague scores freeze after this. If a mistake turns up later, a main admin can step back to the league (with a reason).`,
  );
}

/**
 * Only when players N and N+1 are level on points, goal difference and goals
 * scored. Lists just the tied players and how many of them go through.
 */
function TieBox({
  data,
  tie,
  act,
}: {
  data: Workspace;
  tie: { tied: Row[]; start: number; needed: number };
  act: Act;
}) {
  const t = data.tournament;
  const { error, run } = useInlineAct(act);
  const [winners, setWinners] = useState<string[]>([]);
  const [evidence, setEvidence] = useState("");
  const through = data.standings.slice(0, tie.start);
  const ready = winners.length === tie.needed && evidence.trim().length >= 10;
  const toggle = (id: string, on: boolean) =>
    setWinners((now) => (on ? [...now, id] : now.filter((x) => x !== id)));
  // Table order among the winners, so their ranks follow the league table.
  const ordered = tie.tied.filter((p) => winners.includes(p.id));
  return (
    <form
      className="om-card space-y-4"
      aria-labelledby="tie-title"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready || !confirmTopN(t.qualifiers, [...through, ...ordered]))
          return;
        void run(
          {
            action: "qualify",
            playoffWinners: ordered.map((p) => p.id),
            evidence,
          },
          `Playoff settled. Top ${t.qualifiers} confirmed for the knockout.`,
        );
      }}
    >
      <h4 id="tie-title" className="text-lg font-bold">
        Tie at the Top {t.qualifiers} cutoff
      </h4>
      <p className="text-slate-400 text-sm">
        These {tie.tied.length} players are level on points, goal difference and
        goals scored. Play a playoff, then pick the{" "}
        {tie.needed === 1
          ? "winner who qualifies"
          : `${tie.needed} winners who qualify`}
        .
        {through.length > 0 &&
          ` Already through: ${through.map((p) => p.name).join(", ")}.`}
      </p>
      <fieldset className="space-y-2">
        <legend className="font-semibold">
          Pick {tie.needed} winner{tie.needed === 1 ? "" : "s"}
        </legend>
        <div className="om-checks">
          {tie.tied.map((p) => (
            <label className="om-check" key={p.id}>
              <input
                type="checkbox"
                checked={winners.includes(p.id)}
                onChange={(e) => toggle(p.id, e.target.checked)}
              />{" "}
              {p.name}
              <span className="text-xs text-slate-400">
                {" "}
                · {p.pts} pts · GD {p.gd > 0 ? `+${p.gd}` : p.gd} · {p.gf}{" "}
                scored
              </span>
            </label>
          ))}
        </div>
        <p
          className={`text-sm ${winners.length > tie.needed ? "text-amber-200" : "text-slate-400"}`}
          aria-live="polite"
        >
          Selected {winners.length} of {tie.needed}
          {winners.length > tie.needed && " (too many)"}
        </p>
      </fieldset>
      <label className="block">
        How the playoff was decided
        <textarea
          className="control-input"
          rows={2}
          maxLength={2000}
          value={evidence}
          onChange={(e) => setEvidence(e.target.value)}
        />
        <span className="block text-xs text-slate-400">
          Scorelines and dates are fine, e.g. Won 2-1, 3-2 on 28/11/2026. Leave
          phone numbers out.
        </span>
      </label>
      <InlineError message={error} />
      <div className="om-footer">
        <span />
        <button className="button-primary" disabled={!ready}>
          Confirm Top {t.qualifiers} with these winners
        </button>
      </div>
    </form>
  );
}

const STAGE: Record<string, string> = {
  completed: "Completed",
  knockout: "Knockout",
  league: "League in progress",
};

/**
 * Main admin: undo the last stage change when a mistake turns up. Needs a
 * reason and a confirmation; what is cleared is said before it happens.
 */
function StepBack({ t, act }: { t: Workspace["tournament"]; act: Act }) {
  const { error, run } = useInlineAct(act);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const leagueOnly = t.format === "league" && !t.knockout;
  const leagueKnockout = t.format === "league" && t.knockout;
  if (!(
    t.status === "completed" ||
    (t.status === "knockout" && leagueKnockout)
  ))
    return null;
  const from = t.status;
  const to = from === "completed" && !leagueOnly ? "knockout" : "league";
  const effect =
    from === "knockout"
      ? `League scores can be edited again. The confirmed Top ${t.qualifiers} is cleared and must be confirmed again after fixing scores. Any draft final positions and all knockout matchups are deleted too. All of it stays in the activity log.`
      : leagueOnly
        ? "League scores can be edited again. Public trophies and final positions hide at once. The confirmed 1st, 2nd and 3rd are cleared (they stay in the activity log); you confirm them again when you finish the league."
        : "Final positions can be corrected. Public trophies and final positions hide at once until you mark the tournament completed again. The saved positions stay as a draft.";
  return (
    <div className="om-card space-y-3">
      {!open ? (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm text-slate-400">
            Found a mistake? A main admin can step back to{" "}
            {STAGE[to].toLowerCase()}.
          </span>
          <button
            type="button"
            className="button-secondary om-small"
            onClick={() => setOpen(true)}
          >
            Step back a stage
          </button>
        </div>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (
              !confirm(
                `Step back from ${STAGE[from]} to ${STAGE[to]}?\n\n${effect}`,
              )
            )
              return;
            void run(
              { action: "step_back", from, reason },
              `Stepped back to ${STAGE[to]}.`,
            ).then((ok) => {
              if (ok) {
                setOpen(false);
                setReason("");
              }
            });
          }}
        >
          <h4 className="text-lg font-bold">
            Step back: {STAGE[from]} → {STAGE[to]}
          </h4>
          <p className="text-sm text-slate-400">{effect}</p>
          <ReasonField value={reason} onChange={setReason} />
          <InlineError message={error} />
          <div className="om-footer">
            <button
              type="button"
              className="button-secondary"
              onClick={() => setOpen(false)}
            >
              Cancel
            </button>
            <button className="button-primary" disabled={!reasonOk(reason)}>
              Step back to {STAGE[to]}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

type View = "unplayed" | "finished";

/**
 * Two-option segmented switch with a sliding thumb. Native radios underneath,
 * so arrow keys, focus and screen readers work as a normal radio group.
 */
function ViewSwitch({
  name,
  view,
  remaining,
  scored,
  onChange,
}: {
  name: string;
  view: View;
  remaining: number;
  scored: number;
  onChange: (view: View) => void;
}) {
  const options: [View, string, number][] = [
    ["unplayed", "Unplayed", remaining],
    ["finished", "Finished", scored],
  ];
  return (
    <div
      role="radiogroup"
      aria-label="Show fixtures"
      className={s.segment}
      data-active={view}
    >
      <span className={s.segThumb} aria-hidden="true" />
      {options.map(([value, label, n]) => (
        <label key={value} className={s.segOption}>
          <input
            type="radio"
            name={name}
            value={value}
            className="sr-only"
            checked={view === value}
            disabled={!n}
            onChange={() => onChange(value)}
          />
          <span>{label}</span>
          <span className={s.segCount}>({n})</span>
        </label>
      ))}
    </div>
  );
}

function ScoreRow({
  f,
  t,
  act,
  names,
}: {
  f: Match;
  t: Workspace["tournament"];
  act: Act;
  names: Map<string, string>;
}) {
  const away = names.get(f.away ?? "");
  const { error, run } = useInlineAct(act);
  return (
    <>
      <form
        className="om-score"
        onSubmit={(e) => {
          e.preventDefault();
          const v = new FormData(e.currentTarget);
          void run(
            {
              action: "score",
              id: f.id,
              revision: f.revision,
              homeScore: Number(v.get("home")),
              awayScore: Number(v.get("away")),
            },
            "Score saved.",
          );
        }}
      >
        <span className="om-score-name">{names.get(f.home)}</span>
        <input
          name="home"
          required
          type="number"
          min={0}
          max={99}
          defaultValue={f.home_score ?? ""}
          className="control-input !mt-0"
          aria-label={`${names.get(f.home)} goals`}
          disabled={t.status !== "league"}
          inputMode="numeric"
        />
        <span className="text-slate-500">–</span>
        <input
          name="away"
          required
          type="number"
          min={0}
          max={99}
          defaultValue={f.away_score ?? ""}
          className="control-input !mt-0"
          aria-label={`${away} goals`}
          disabled={t.status !== "league"}
          inputMode="numeric"
        />
        <span className="om-score-name text-right">{away}</span>
        {t.status === "league" && (
          <button className="button-secondary om-small">
            {f.home_score === null ? "Apply" : "Correct"}
          </button>
        )}
      </form>
      <InlineError message={error} />
    </>
  );
}

/**
 * League-only: the final table PROPOSES 1st–3rd; an organizer confirms. A
 * main admin may override the table order with a reason (logged).
 */
function FinishLeague({
  data,
  act,
  cancel,
}: {
  data: Workspace;
  act: Act;
  cancel: () => void;
}) {
  const table = data.standings;
  const { error, run } = useInlineAct(act);
  const proposed = [0, 1, 2].map((i) => table[i]?.id ?? "");
  const required = Math.min(3, table.length);
  const [override, setOverride] = useState(false);
  const [places, setPlaces] = useState<string[]>(proposed);
  const [reason, setReason] = useState("");
  // Level on points, goal difference AND goals scored near the podium: the
  // table then orders them by name, so it needs a human look (C7).
  const tie = table
    .slice(0, 4)
    .some((r, i, all) => i > 0 && levelOnTable(r, all[i - 1]));
  const changed = places.some((p, i) => p !== proposed[i]);
  const filled = places.slice(0, required).every(Boolean);
  const ready = filled && (!changed || reasonOk(reason));
  return (
    <form
      className="om-card space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        void run(
          {
            action: "complete",
            podium: places.map((p) => p || null),
            ...(changed ? { override: true, reason } : {}),
          },
          "League finished. Final positions confirmed and published.",
        ).then((ok) => ok && cancel());
      }}
    >
      <h3 className="text-xl font-bold">Confirm final positions</h3>
      <p className="text-slate-400 text-sm">
        Filled in from the final league table (#1, #2, #3). Nothing is published
        until you confirm, and confirming is logged.
      </p>
      {tie && (
        <p className="notice text-amber-200">
          Players near the top are level on points, goal difference and goals
          scored, so the table orders them by name. If a playoff decided it,
          override the order below.
        </p>
      )}
      <label className="om-check">
        <input
          type="checkbox"
          checked={override}
          onChange={(e) => {
            setOverride(e.target.checked);
            if (!e.target.checked) {
              setPlaces(proposed);
              setReason("");
            }
          }}
        />{" "}
        Override standings order (main admin, needs a reason)
      </label>
      <div className="grid gap-4 md:grid-cols-3">
        {["1st — Champion", "2nd — Runner-up", "3rd — 3rd Place"].map(
          (label, i) => (
            <label className="block" key={label}>
              {label}
              <select
                className="control-input"
                value={places[i]}
                disabled={!override}
                onChange={(e) => {
                  const next = [...places];
                  next[i] = e.target.value;
                  setPlaces(next);
                }}
              >
                <option value="">— Not set —</option>
                {table.map((r, j) => (
                  <option
                    key={r.id}
                    value={r.id}
                    disabled={places.includes(r.id) && places[i] !== r.id}
                  >
                    {j + 1}. {r.name} ({r.pts} pts)
                  </option>
                ))}
              </select>
            </label>
          ),
        )}
      </div>
      {changed && (
        <ReasonField
          value={reason}
          onChange={setReason}
          label="Reason for overriding the table order (recorded in the activity log)"
        />
      )}
      {!filled && (
        <p className="text-sm text-amber-200">
          Set all {required === 3 ? "three places" : `${required} places`} to
          finish.
        </p>
      )}
      <InlineError message={error} />
      <div className="om-footer">
        <button type="button" className="button-secondary" onClick={cancel}>
          Cancel
        </button>
        <button className="button-primary" disabled={!ready}>
          Confirm and finish league
        </button>
      </div>
    </form>
  );
}
