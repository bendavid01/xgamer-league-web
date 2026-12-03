"use client";
import { useState } from "react";
import { compress } from "../client";
import type { Act, Workspace } from "../types";
import { InlineError, ReasonField, reasonOk, useInlineAct } from "./inline";
import s from "../om.module.css";

/** Standings & Podium: the league table, final positions and the champion photo. */
export default function StandingsTab({
  data,
  act,
  reload,
}: {
  data: Workspace;
  act: Act;
  reload: () => Promise<void>;
}) {
  const t = data.tournament;
  const admin = data.user.role === "admin";
  return (
    <div className="space-y-6">
      {t.format === "league" && <Standings data={data} />}
      {admin && ["knockout", "completed"].includes(t.status) && (
        <Podium key={t.status} data={data} act={act} reload={reload} />
      )}
    </div>
  );
}

function Standings({ data }: { data: Workspace }) {
  const t = data.tournament;
  const qualified = new Set(data.qualified);
  return (
    <section
      className="panel p-4 md:p-7 overflow-x-auto"
      aria-label="Standings"
    >
      <table className={`control-table ${s.numTable}`}>
        <thead>
          <tr>
            <th>#</th>
            <th>Player</th>
            <th>P</th>
            <th>W</th>
            <th>D</th>
            <th>L</th>
            <th>GD</th>
            <th>Pts</th>
          </tr>
        </thead>
        <tbody>
          {data.standings.map((p, i) => (
            <tr
              key={p.id}
              className={
                t.knockout && i === t.qualifiers - 1 ? "om-cutoff" : ""
              }
            >
              <td>{i + 1}</td>
              <td>
                {p.name}
                {qualified.has(p.id) && (
                  <span className="qualified-badge">Qualified</span>
                )}
              </td>
              <td>{p.played}</td>
              <td>{p.won}</td>
              <td>{p.drawn}</td>
              <td>{p.lost}</td>
              <td>{p.gd > 0 ? `+${p.gd}` : p.gd}</td>
              <td>
                <strong>{p.pts}</strong>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!data.standings.length && (
        <p className="text-slate-400 py-6">
          Approve players to start the table.
        </p>
      )}
      {t.knockout && data.standings.length > 0 && (
        <p className="text-xs text-slate-500 mt-3">
          Dashed line: the Top {t.qualifiers} cutoff for the knockout.
        </p>
      )}
    </section>
  );
}

const PLACES = ["1st — Champion", "2nd — Runner-up", "3rd — 3rd Place"];

function Podium({
  data,
  act,
  reload,
}: {
  data: Workspace;
  act: Act;
  reload: () => Promise<void>;
}) {
  const t = data.tournament;
  const admin = data.user.role === "admin";
  const approved = data.applications.filter((a) => a.status === "approved");
  const leagueOnly = t.format === "league" && !t.knockout;
  const leagueKnockout = t.format === "league" && t.knockout;
  const finished = t.status === "completed";
  const { error, run } = useInlineAct(act);
  // The default rule per format: League + Knockout → the Top N qualifiers;
  // League only → the final table order; Knockout only → any approved player.
  const qualified = new Set(data.qualified);
  const table = [0, 1, 2].map((i) => data.standings[i]?.id ?? "");
  const saved = data.podium.map((p) => p ?? "");
  const outsideRule = (list: string[]) =>
    leagueKnockout
      ? list.some((p) => p && !qualified.has(p))
      : leagueOnly
        ? list.some((p, i) => p !== table[i])
        : false;
  const [places, setPlaces] = useState<string[]>(
    leagueOnly && !saved[0] ? table : saved,
  );
  // A saved override (e.g. a playoff decided the order) opens with it on.
  const [override, setOverride] = useState(outsideRule(saved));
  const [reason, setReason] = useState("");
  // Saved positions show as a summary card; Edit reopens the form.
  const [editing, setEditing] = useState(!saved[0]);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const label = (id: string) => {
    const a = approved.find((x) => x.player_id === id);
    return a ? `${a.gaming_name} (${a.code})` : "— Not set —";
  };
  const [consent, setConsent] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [state, setState] = useState("");
  const overriding = outsideRule(places);
  const required = Math.min(3, approved.length);
  const filled = places.slice(0, required).every(Boolean);
  const ready =
    (!finished || filled) && (!overriding || (override && reasonOk(reason)));
  const choices = approved.filter(
    (a) => !leagueKnockout || override || qualified.has(a.player_id),
  );
  const upload = async () => {
    if (!file) return;
    setState("Uploading…");
    try {
      const blob = await compress(file);
      const r = await fetch(
        `/api/admin/photo?t=${encodeURIComponent(t.id)}&consent=yes`,
        {
          method: "POST",
          headers: { "Content-Type": "image/jpeg" },
          body: blob,
        },
      );
      const v = await r.json();
      if (!r.ok) throw new Error(v.error);
      setFile(null);
      setConsent(false);
      await reload();
      setState("Photo saved.");
    } catch (e) {
      setState((e as Error).message);
    }
  };
  return (
    <>
      {!editing ? (
        <section
          className="panel p-4 md:p-7 space-y-4"
          aria-labelledby="final-positions-h"
        >
          <div className="flex flex-wrap items-center gap-3">
            <h3 id="final-positions-h" className="text-xl font-bold">
              Final positions
            </h3>
            <span className="om-saved-badge">Saved</span>
          </div>
          {justSaved && (
            <p role="status" className="notice om-saved-banner">
              Final positions saved.
            </p>
          )}
          <dl className="om-positions">
            {PLACES.map((place, i) => (
              <div key={place}>
                <dt>{place}</dt>
                <dd>{label(saved[i])}</dd>
              </div>
            ))}
          </dl>
          {t.status === "knockout" && (
            <p className="text-sm text-amber-200">
              Saved as private draft. Go to Fixtures → Mark completed to
              publish.
            </p>
          )}
          <div className="om-footer">
            <span />
            <button
              type="button"
              className="button-secondary"
              onClick={() => {
                setJustSaved(false);
                setPlaces(saved);
                setOverride(outsideRule(saved));
                setEditing(true);
              }}
            >
              Edit
            </button>
          </div>
        </section>
      ) : (
        <form
          className="panel p-4 md:p-7 space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (!ready || saving) return;
            // Ask only before a save that overrides the default rule or changes
            // a finished tournament's public result.
            if (
              (overriding || finished) &&
              !confirm(
                overriding
                  ? "Save these positions with a main-admin override? Your reason is logged."
                  : "Change the final positions of a completed tournament? The website and player profiles update now.",
              )
            )
              return;
            setSaving(true);
            void run({
              action: "podium",
              places: places.map((p) => p || null),
              ...(overriding ? { override: true, reason } : {}),
            }).then((ok) => {
              setSaving(false);
              if (!ok) return;
              setReason("");
              setEditing(false);
              setJustSaved(true);
            });
          }}
        >
          <h3 className="text-xl font-bold">Final positions</h3>
          <p className="text-slate-400 -mt-3">
            {leagueOnly
              ? "Filled in from the final league table. Change the order only with an override."
              : leagueKnockout
                ? `Who finished 1st, 2nd and 3rd in the knockout (eFootball app). Choose from the Top ${t.qualifiers} qualifiers.`
                : "Who finished 1st, 2nd and 3rd in the knockout (eFootball app)."}{" "}
            {finished
              ? "All three places are required while the tournament is completed."
              : "Saved positions stay private until you mark the tournament completed."}
          </p>
          {admin && (leagueOnly || leagueKnockout) && (
            <label className="om-check">
              <input
                type="checkbox"
                checked={override}
                onChange={(e) => {
                  setOverride(e.target.checked);
                  if (!e.target.checked) {
                    setReason("");
                    setPlaces(
                      leagueOnly
                        ? table
                        : places.map((p) => (qualified.has(p) ? p : "")),
                    );
                  }
                }}
              />{" "}
              {leagueOnly
                ? "Override standings order"
                : "Override with non-qualifier"}{" "}
              (main admin, needs a reason)
            </label>
          )}
          <div className="grid gap-5 md:grid-cols-3">
            {PLACES.map((label, i) => (
              <label className="block" key={label}>
                {label}
                <select
                  className="control-input"
                  value={places[i]}
                  disabled={leagueOnly && !override}
                  onChange={(e) => {
                    const next = [...places];
                    next[i] = e.target.value;
                    setPlaces(next);
                  }}
                >
                  <option value="">— Not set —</option>
                  {choices.map((a) => (
                    <option
                      key={a.player_id}
                      value={a.player_id}
                      disabled={
                        places.includes(a.player_id) &&
                        places[i] !== a.player_id
                      }
                    >
                      {a.gaming_name} ({a.code})
                      {leagueKnockout && !qualified.has(a.player_id)
                        ? " · not a qualifier"
                        : ""}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          {overriding && (
            <ReasonField
              value={reason}
              onChange={setReason}
              label="Reason for the override (recorded in the activity log)"
            />
          )}
          {finished && !filled && (
            <p className="text-sm text-amber-200">
              Set all {required === 3 ? "three places" : `${required} places`}:
              a completed tournament needs them.
            </p>
          )}
          <InlineError message={error} />
          <div className="om-footer">
            {saved[0] ? (
              <button
                type="button"
                className="button-secondary"
                onClick={() => {
                  setEditing(false);
                  setPlaces(saved);
                  setOverride(outsideRule(saved));
                  setReason("");
                }}
              >
                Cancel
              </button>
            ) : (
              <span />
            )}
            <button className="button-primary" disabled={!ready || saving}>
              {saving ? "Saving…" : saved[0] ? "Save" : "Save final positions"}
            </button>
          </div>
        </form>
      )}
      <section className="panel p-4 md:p-7 space-y-4">
        <h3 className="text-xl font-bold">Champion photo</h3>
        <p className="text-slate-400">
          Shown on the Champions shelf. Upload only after the player agrees.
          Photos are resized automatically.
        </p>
        {data.photo && (
          <div className="flex flex-wrap items-end gap-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/api/admin/photo?t=${encodeURIComponent(t.id)}&v=${data.photo}`}
              alt="Current champion photo"
              className="om-photo"
            />
            <button
              className="button-secondary"
              onClick={() =>
                confirm("Remove the champion photo?") &&
                void act({ action: "remove_photo" }, "Photo removed.")
              }
            >
              Remove photo
            </button>
          </div>
        )}
        <input
          key={data.photo ?? 0}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          className="control-input"
          aria-label="Choose champion photo"
        />
        <label className="om-check">
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
          />{" "}
          The player agreed to this photo being shown on the website
        </label>
        <div className="om-footer">
          <span role="status" className="text-sm text-slate-400">
            {state}
          </span>
          <button
            type="button"
            className="button-primary"
            disabled={!file || !consent}
            onClick={() => void upload()}
          >
            Apply
          </button>
        </div>
      </section>
    </>
  );
}
