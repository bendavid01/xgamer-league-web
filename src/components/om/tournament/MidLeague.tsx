"use client";
import { useState } from "react";
import type { Act, Workspace } from "../types";
import { InlineError, ReasonField, reasonOk, useInlineAct } from "./inline";

type Mode = "add" | "remove" | "swap";

const MODES: [Mode, string][] = [
  ["add", "Add player"],
  ["remove", "Remove player"],
  ["swap", "Swap / Replace player"],
];

/**
 * Main admin, league running: safe player changes after fixtures exist. Every
 * change keeps each fixture pointing at an approved player, so the table and
 * the Top N always add up. Reason and confirmation required; all logged.
 */
export default function MidLeague({
  data,
  act,
}: {
  data: Workspace;
  act: Act;
}) {
  const t = data.tournament;
  const { error, setError, run } = useInlineAct(act);
  const [mode, setMode] = useState<Mode>("add");
  const [out, setOut] = useState("");
  const [entry, setEntry] = useState("");
  const [code, setCode] = useState("");
  const [verified, setVerified] = useState(false);
  const [reason, setReason] = useState("");
  const approved = data.applications.filter((a) => a.status === "approved");
  // This tournament's other entries (pending, rejected, waitlisted…).
  const others = data.applications.filter((a) => a.status !== "approved");
  const fixturesOf = (id: string) =>
    data.fixtures.filter((f) => f.home === id || f.away === id);
  const scoredOf = (id: string) =>
    fixturesOf(id).filter((f) => f.home_score !== null).length;
  const leaving = approved.find((a) => a.player_id === out);
  const leavingScored = leaving ? scoredOf(leaving.player_id) : 0;
  const joining = others.find((a) => a.player_id === entry);
  const joiningLabel = joining?.gaming_name ?? code.trim().toUpperCase();
  const hasIncoming = !!entry || !!code.trim();
  const fixedSchedule = t.opponents !== null;
  const ready =
    reasonOk(reason) &&
    (mode === "add"
      ? hasIncoming && verified && !fixedSchedule
      : mode === "remove"
        ? !!leaving && leavingScored === 0
        : !!leaving && hasIncoming && verified);
  const reset = () => {
    setOut("");
    setEntry("");
    setCode("");
    setVerified(false);
    setReason("");
  };
  const incoming = entry ? { playerId: entry } : { code: code.trim() };
  const legs = t.legs === 2 ? " (home and away)" : "";

  const submit = () => {
    if (!ready) return;
    let message = "",
      value: Record<string, unknown>,
      done = "";
    if (mode === "add") {
      const n = approved.length * t.legs;
      message = `Add ${joiningLabel} to the running league?\n\nThey get one match${legs} against each of the ${approved.length} current players: ${n} new fixtures, placed in rounds where both are free (else in new rounds at the end). Existing fixtures and scores do not change.`;
      value = { action: "roster_add", ...incoming, verified, reason };
      done = `${joiningLabel} added. ${n} new fixtures created.`;
    } else if (mode === "remove") {
      const n = fixturesOf(out).length;
      message = `Remove ${leaving!.gaming_name} from the league?\n\nThey have no scored matches. Their entry is withdrawn and their ${n} unplayed fixtures are deleted in the same step, so the table stays valid.`;
      value = { action: "roster_remove", playerId: out, reason };
      done = `${leaving!.gaming_name} removed. ${n} unplayed fixtures deleted.`;
    } else {
      const n = fixturesOf(out).length;
      message = `Replace ${leaving!.gaming_name} with ${joiningLabel}?\n\n${joiningLabel} takes over the whole slot: all ${n} fixtures${leavingScored ? `, including ${leavingScored} already-played ${leavingScored === 1 ? "result" : "results"} and the points from ${leavingScored === 1 ? "it" : "them"}` : ""}. ${leaving!.gaming_name}'s entry is withdrawn. The table and Top N stay consistent.`;
      value = { action: "roster_swap", out, ...incoming, verified, reason };
      done = `${leaving!.gaming_name} replaced by ${joiningLabel}.`;
    }
    if (!confirm(`${message}\n\nLogged with your reason.`)) return;
    void run(value, done).then((ok) => ok && reset());
  };

  const incomingFields = (
    <div className="grid gap-4 md:grid-cols-2">
      <label className="block">
        From this tournament&apos;s entries
        <select
          className="control-input"
          value={entry}
          onChange={(e) => {
            setEntry(e.target.value);
            if (e.target.value) setCode("");
          }}
        >
          <option value="">— None —</option>
          {others.map((a) => (
            <option key={a.player_id} value={a.player_id}>
              {a.gaming_name} ({a.code}) · {a.status}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        Or any player by XG ID
        <input
          className="control-input"
          placeholder="XG-0042"
          value={code}
          maxLength={20}
          autoComplete="off"
          onChange={(e) => {
            setCode(e.target.value);
            if (e.target.value) setEntry("");
          }}
        />
      </label>
    </div>
  );
  const leavingField = (
    <label className="block">
      {mode === "remove" ? "Player to remove" : "Player leaving"}
      <select
        className="control-input"
        value={out}
        onChange={(e) => setOut(e.target.value)}
      >
        <option value="">— Choose —</option>
        {approved.map((a) => (
          <option key={a.player_id} value={a.player_id}>
            {a.gaming_name} ({a.code}) · {scoredOf(a.player_id)} scored
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <form
      className="om-card space-y-4"
      aria-labelledby="midleague-title"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <h3 id="midleague-title" className="text-lg font-bold">
        Mid-league player changes
      </h3>
      <p className="text-sm text-slate-400 -mt-2">
        Main admins only, while the league is running. Every fixture always
        belongs to an approved player, so the table and the Top{" "}
        {t.qualifiers} stay valid.
      </p>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Change">
        {MODES.map(([key, label]) => (
          <button
            type="button"
            key={key}
            className={`om-chip ${mode === key ? "om-chip-on" : ""}`}
            aria-pressed={mode === key}
            onClick={() => {
              setMode(key);
              setError("");
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {mode === "add" &&
        (fixedSchedule ? (
          <p className="notice text-amber-200">
            This league uses a fixed number of matches per player, so a late
            entry can&apos;t get a fair schedule. Use Swap / Replace player
            instead.
          </p>
        ) : (
          <>
            <p className="text-sm text-slate-400">
              Creates only the new player&apos;s fixtures: one match{legs}{" "}
              against each current player. Nothing existing is moved.
            </p>
            {incomingFields}
          </>
        ))}
      {mode === "remove" && (
        <>
          <p className="text-sm text-slate-400">
            Only for a player with no scored match. Their unplayed fixtures are
            deleted with the entry.
          </p>
          {leavingField}
          {leaving && leavingScored > 0 && (
            <p className="notice text-amber-200">
              {leaving.gaming_name} already has {leavingScored} scored{" "}
              {leavingScored === 1 ? "match" : "matches"}. Removing them would
              rewrite results, so use Swap / Replace player instead.
            </p>
          )}
        </>
      )}
      {mode === "swap" && (
        <>
          <p className="text-sm text-slate-400">
            The new player takes over the whole slot, played results included.
            Use it when someone drops out after playing.
          </p>
          {leavingField}
          {incomingFields}
        </>
      )}
      {mode !== "remove" && !(mode === "add" && fixedSchedule) && (
        <label className="om-check">
          <input
            type="checkbox"
            checked={verified}
            onChange={(e) => setVerified(e.target.checked)}
          />{" "}
          I verified this player on WhatsApp
        </label>
      )}
      <ReasonField value={reason} onChange={setReason} />
      <InlineError message={error} />
      <div className="om-footer">
        <span />
        <button className="button-primary" disabled={!ready}>
          {MODES.find(([key]) => key === mode)![1]}
        </button>
      </div>
    </form>
  );
}
