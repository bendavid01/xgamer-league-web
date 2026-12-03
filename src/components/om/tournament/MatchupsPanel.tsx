"use client";
import { useState } from "react";
import type { Act, Workspace } from "../types";
import { InlineError, ReasonField, reasonOk, useInlineAct } from "./inline";

type Matchup = Workspace["matchups"][number];

const PRESETS = ["Semi-Final 1", "Semi-Final 2", "3rd Place", "Final"];

const STATUS: Record<Matchup["status"], { label: string; tone: string }> = {
  published: { label: "Published", tone: "ok" },
  pending_publish: { label: "Pending approval", tone: "pending" },
  pending_delete: { label: "Removal requested", tone: "pending" },
};

/**
 * Knockout Matchups (played in the eFootball app): stage label + two players,
 * no scores. A main admin's change goes live at once; a coordinator's change
 * waits in "Pending approval" until a main admin approves it. The server
 * enforces the same rules (a coordinator can never publish or approve).
 */
export default function MatchupsPanel({
  data,
  act,
  names,
}: {
  data: Workspace;
  act: Act;
  names: Map<string, string>;
}) {
  const t = data.tournament;
  const main = data.user.role === "admin";
  const finished = t.status === "completed";
  const canEdit = main || !finished;
  const leagueKnockout = t.format === "league" && t.knockout;
  // League + Knockout: the confirmed Top N. Knockout only: approved players.
  const pool = leagueKnockout
    ? data.qualified
    : data.applications
        .filter((a) => a.status === "approved")
        .map((a) => a.player_id);
  const name = (id: string) => names.get(id) ?? "Player";
  const pending = data.matchups.filter((m) => m.status !== "published");
  const [editing, setEditing] = useState<Matchup | null>(null);
  const [formKey, setFormKey] = useState(0);
  const review = useInlineAct(act);
  const row = useInlineAct(act);

  const remove = (m: Matchup) => {
    const text = `${m.stage}: ${name(m.player1)} vs ${name(m.player2)}`;
    if (main) {
      if (!confirm(`Delete "${text}"? It disappears from the website now.`))
        return;
      const reason = finished
        ? prompt(
            "Reason (recorded in the activity log, at least 10 characters):",
          )
        : null;
      if (finished && (!reason || !reasonOk(reason))) return;
      void row.run(
        {
          action: "matchup_delete",
          id: m.id,
          ...(reason ? { reason } : {}),
        },
        "Matchup deleted.",
      );
    } else if (m.status === "pending_publish") {
      if (confirm(`Withdraw your proposal "${text}"?`))
        void row.run(
          { action: "matchup_delete", id: m.id },
          "Proposal withdrawn.",
        );
    } else if (
      confirm(
        `Ask a main admin to remove "${text}"? It stays on the website until a main admin approves the removal.`,
      )
    )
      void row.run(
        { action: "matchup_delete", id: m.id },
        "Removal requested. A main admin will review it.",
      );
  };

  return (
    <section
      className="panel p-4 md:p-7 space-y-5"
      aria-labelledby="matchups-title"
    >
      <div className="flex flex-wrap items-center gap-3">
        <h3 id="matchups-title" className="text-xl font-bold">
          Knockout matchups
        </h3>
        {main && pending.length > 0 && (
          <span className="om-status om-matchup-waiting">
            Pending approval ({pending.length})
          </span>
        )}
      </div>
      <p className="text-slate-400 text-sm -mt-2">
        Who meets whom in the eFootball app: a stage label and two players, no
        scores. The website shows &quot;Knockout matchups to be declared&quot;
        until the first one is published.
      </p>
      {!main && (
        <p className="notice text-cyan-200" role="note">
          {finished
            ? "This tournament is finished. Only a main admin can change its matchups."
            : "Your additions and removal requests wait for a main admin's approval. Nothing changes on the website until then."}
        </p>
      )}

      {main && pending.length > 0 && (
        <div className="om-card space-y-3" aria-labelledby="pending-title">
          <h4 id="pending-title" className="font-bold">
            Pending approval
          </h4>
          <ul className="space-y-2">
            {pending.map((m) => (
              <li key={m.id} className="om-matchup">
                <span className="om-matchup-text">
                  <strong>{m.stage}</strong>: {name(m.player1)} vs{" "}
                  {name(m.player2)}
                  <span className="block text-xs text-slate-400">
                    {m.status === "pending_publish"
                      ? "A coordinator proposed this matchup."
                      : "A coordinator asked to remove this matchup. It is still on the website."}
                  </span>
                </span>
                <span className="om-matchup-actions">
                  <button
                    type="button"
                    className="button-primary om-small"
                    onClick={() =>
                      void review.run(
                        {
                          action: "matchup_review",
                          id: m.id,
                          decision: "approve",
                        },
                        m.status === "pending_publish"
                          ? "Approved and published."
                          : "Removal approved. The matchup is off the website.",
                      )
                    }
                  >
                    {m.status === "pending_publish"
                      ? "Approve & Publish"
                      : "Approve removal"}
                  </button>
                  <button
                    type="button"
                    className="button-secondary om-small"
                    onClick={() =>
                      confirm(
                        m.status === "pending_publish"
                          ? "Reject this proposal? It is deleted."
                          : "Reject this removal request? The matchup stays published.",
                      ) &&
                      void review.run(
                        {
                          action: "matchup_review",
                          id: m.id,
                          decision: "reject",
                        },
                        "Rejected.",
                      )
                    }
                  >
                    Reject
                  </button>
                </span>
              </li>
            ))}
          </ul>
          <InlineError message={review.error} />
        </div>
      )}

      {data.matchups.length ? (
        <ul className="space-y-2" aria-label="Matchups">
          {data.matchups.map((m) => {
            const st = STATUS[m.status];
            const editable =
              canEdit && (main || (m.mine && m.status === "pending_publish"));
            const removable =
              canEdit &&
              (main ||
                (m.status === "pending_publish" && m.mine) ||
                m.status === "published");
            return (
              <li key={m.id} className="om-matchup">
                <span className="om-matchup-text">
                  <strong>{m.stage}</strong>: {name(m.player1)} vs{" "}
                  {name(m.player2)}{" "}
                  <span className="om-matchup-pill" data-tone={st.tone}>
                    {st.label}
                  </span>
                </span>
                <span className="om-matchup-actions">
                  {editable && (
                    <button
                      type="button"
                      className="button-secondary om-small"
                      onClick={() => {
                        setEditing(m);
                        setFormKey((k) => k + 1);
                      }}
                    >
                      Edit
                    </button>
                  )}
                  {removable && (
                    <button
                      type="button"
                      className="om-danger"
                      onClick={() => remove(m)}
                    >
                      {main
                        ? "Delete"
                        : m.status === "pending_publish"
                          ? "Withdraw"
                          : "Request removal"}
                    </button>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-slate-400">No matchups yet.</p>
      )}
      <InlineError message={row.error} />

      {canEdit && (
        <MatchupForm
          key={formKey}
          editing={editing}
          pool={pool}
          name={name}
          main={main}
          finished={finished}
          leagueKnockout={leagueKnockout}
          qualifiers={t.qualifiers}
          act={act}
          done={() => {
            setEditing(null);
            setFormKey((k) => k + 1);
          }}
        />
      )}
    </section>
  );
}

function MatchupForm({
  editing,
  pool,
  name,
  main,
  finished,
  leagueKnockout,
  qualifiers,
  act,
  done,
}: {
  editing: Matchup | null;
  pool: string[];
  name: (id: string) => string;
  main: boolean;
  finished: boolean;
  leagueKnockout: boolean;
  qualifiers: number;
  act: Act;
  done: () => void;
}) {
  const { error, run } = useInlineAct(act);
  const [stage, setStage] = useState(editing?.stage ?? "");
  const [player1, setPlayer1] = useState(editing?.player1 ?? "");
  const [player2, setPlayer2] = useState(editing?.player2 ?? "");
  const [reason, setReason] = useState("");
  const ready =
    stage.trim().length > 0 &&
    !!player1 &&
    !!player2 &&
    player1 !== player2 &&
    (!finished || reasonOk(reason));
  const picker = (
    label: string,
    value: string,
    set: (v: string) => void,
    other: string,
  ) => (
    <label className="block">
      {label}
      <select
        className="control-input"
        value={value}
        onChange={(e) => set(e.target.value)}
      >
        <option value="">— Choose —</option>
        {pool.map((id, i) => (
          <option key={id} value={id} disabled={id === other}>
            {leagueKnockout ? `${i + 1}. ` : ""}
            {name(id)}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <form
      className="om-card space-y-4"
      aria-labelledby="matchup-form-title"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        const text = `${stage.trim()}: ${name(player1)} vs ${name(player2)}`;
        if (
          finished &&
          !confirm(`Change this finished tournament's record?\n\n${text}`)
        )
          return;
        void run(
          {
            action: "matchup_save",
            ...(editing ? { id: editing.id } : {}),
            stageLabel: stage.trim(),
            player1,
            player2,
            ...(finished ? { reason } : {}),
          },
          main
            ? `Published: ${text}.`
            : `Sent for approval: ${text}. A main admin will review it.`,
        ).then((ok) => ok && done());
      }}
    >
      <h4 id="matchup-form-title" className="font-bold">
        {editing ? "Edit matchup" : "Add a matchup"}
      </h4>
      <div>
        <p className="mb-2 text-sm text-slate-300">Stage</p>
        <div
          className="flex flex-wrap gap-2"
          role="group"
          aria-label="Stage presets"
        >
          {PRESETS.map((p) => (
            <button
              type="button"
              key={p}
              className={`om-chip ${stage === p ? "om-chip-on" : ""}`}
              aria-pressed={stage === p}
              onClick={() => setStage(p)}
            >
              {p}
            </button>
          ))}
        </div>
        <label className="block mt-3">
          Stage label
          <input
            className="control-input"
            value={stage}
            maxLength={40}
            placeholder="e.g. Quarter-Final 2"
            onChange={(e) => setStage(e.target.value)}
          />
        </label>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {picker("Player 1", player1, setPlayer1, player2)}
        {picker("Player 2", player2, setPlayer2, player1)}
      </div>
      {leagueKnockout && (
        <p className="text-xs text-slate-400 -mt-2">
          Choose from the Top {qualifiers} qualifiers, in league order.
        </p>
      )}
      {finished && (
        <ReasonField
          value={reason}
          onChange={setReason}
          label="Reason for changing a finished tournament (recorded in the activity log)"
        />
      )}
      <InlineError message={error} />
      <div className="om-footer">
        {editing ? (
          <button type="button" className="button-secondary" onClick={done}>
            Cancel
          </button>
        ) : (
          <span />
        )}
        <button className="button-primary" disabled={!ready}>
          {main
            ? editing
              ? "Save and publish"
              : "Publish matchup"
            : editing
              ? "Save proposal"
              : "Submit for approval"}
        </button>
      </div>
    </form>
  );
}
