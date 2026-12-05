"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ArrowUpRight,
  CalendarDays,
  Check,
  Copy,
  Crown,
  History,
  LayoutDashboard,
  Lock,
  LogOut,
  Medal,
  Megaphone,
  Moon,
  Trophy,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { PlayerName } from "@/components/PlayerName";
import { LEAGUE_WINNER } from "@/lib/labels";
import { hubOverview, hubStanding } from "@/lib/hub-overview";
// Types only: these modules reach the database on the server.
import type { PlayerHubData } from "@/lib/player-account";
import type { Analytics } from "@/lib/profile";
import s from "./player.module.css";

export type HubView =
  "overview" | "profile" | "tournaments" | "history" | "announcements";
export type OpenToJoin = { id: string; label: string; detail: string };
/** The Overview dossier, computed on the server with the public profile's helpers. */
export type HubDossier = {
  analytics: Analytics;
  best: { rank: number; label: string } | null;
  overall: { rank: number; of: number; points: number } | null;
};

const VIEWS: [HubView, string, LucideIcon][] = [
  ["overview", "Overview", LayoutDashboard],
  ["profile", "My Profile", UserRound],
  ["tournaments", "Tournaments", Trophy],
  ["history", "History", History],
  ["announcements", "Announcements", Megaphone],
];

const ENTRY_LABEL: Record<string, [string, string]> = {
  approved: ["Confirmed", "green"],
  pending: ["Pending organizer approval", "amber"],
  waitlisted: ["Waitlisted", "amber"],
  rejected: ["Not accepted", "red"],
  withdrawn: ["Withdrawn", "red"],
};
const OUTCOME: Record<string, [string, string]> = {
  W: ["Win", "green"],
  D: ["Draw", "violet"],
  L: ["Loss", "red"],
};
const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });

/** The signed-in player's private hub. All data comes from the verified session. */
export default function PlayerHub({
  data,
  dossier,
  open,
  initialView,
}: {
  data: PlayerHubData;
  dossier: HubDossier | null;
  open: OpenToJoin[];
  initialView: HubView;
}) {
  const router = useRouter();
  const [view, setView] = useState<HubView>(initialView);
  const [signingOut, setSigningOut] = useState(false);

  const go = (v: HubView) => {
    setView(v);
    // Keep the view on reload without a navigation.
    const url = new URL(window.location.href);
    if (v === "overview") url.searchParams.delete("view");
    else url.searchParams.set("view", v);
    window.history.replaceState(null, "", url);
  };
  const signOut = async () => {
    setSigningOut(true);
    await fetch("/api/player/logout", { method: "POST" }).catch(() => null);
    router.replace("/login");
    router.refresh();
  };

  const navButton = ([key, label, Icon]: (typeof VIEWS)[number]) => (
    <button
      key={key}
      type="button"
      className={s.navItem}
      aria-current={view === key ? "page" : undefined}
      onClick={() => go(key)}
    >
      <Icon size={17} aria-hidden="true" />
      {label}
    </button>
  );
  const title = VIEWS.find(([k]) => k === view)![1];

  return (
    <div className={`${s.pw} ${s.hub}`}>
      <aside className={s.side} aria-label="Player hub">
        <div className={s.brand}>
          <span className={s.brandMark} aria-hidden="true">
            XG.
          </span>
          <span>
            <strong>Player Hub</strong>
            <span>XGamer Pro League</span>
          </span>
        </div>
        <nav aria-label="Hub sections">
          <ul className={s.nav}>
            {VIEWS.map((v) => (
              <li key={v[0]}>{navButton(v)}</li>
            ))}
          </ul>
        </nav>
        <div className={s.sideFoot}>
          <Link href="/" className={s.navItem}>
            <ArrowUpRight size={17} aria-hidden="true" /> Public site
          </Link>
          <button
            type="button"
            className={s.navItem}
            onClick={signOut}
            disabled={signingOut}
          >
            <LogOut size={17} aria-hidden="true" />
            {signingOut ? "Signing out…" : "Sign out"}
          </button>
        </div>
      </aside>

      <div className={s.main}>
        <header className={s.top}>
          <span className={s.topTitle}>{title}</span>
          <span className="flex items-center gap-2">
            {/* One XG ID pill per view: the Overview hero carries it there. */}
            {view !== "overview" && <XgIdPill xgId={data.player.xgId} />}
            <Link
              href="/"
              className={`${s.ghost} ${s.phoneOnly}`}
              aria-label="Public site"
            >
              <ArrowUpRight size={16} aria-hidden="true" />
            </Link>
            <button
              type="button"
              className={`${s.ghost} ${s.phoneOnly}`}
              onClick={signOut}
              disabled={signingOut}
              aria-label="Sign out"
            >
              <LogOut size={16} aria-hidden="true" />
            </button>
          </span>
        </header>
        <nav aria-label="Hub sections" className={s.mobileNav}>
          {VIEWS.map(navButton)}
        </nav>
        <div className={s.content}>
          {view === "overview" && (
            <Overview data={data} dossier={dossier} open={open} go={go} />
          )}
          {view === "profile" && <Profile data={data} />}
          {view === "tournaments" && <Tournaments data={data} open={open} />}
          {view === "history" && <HistoryView data={data} />}
          {view === "announcements" && <Announcements data={data} />}
        </div>
      </div>
    </div>
  );
}

/** The XG ID with click-to-copy (brief "Copied" feedback, announced politely). */
function XgIdPill({ xgId }: { xgId: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(xgId);
      setState("copied");
    } catch {
      setState("failed");
    }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), 1600);
  };
  return (
    <button
      type="button"
      className={s.xgPill}
      onClick={copy}
      title="Copy your XG ID"
      data-state={state}
    >
      <span className={s.mono}>{xgId}</span>
      {state === "copied" ? (
        <Check size={14} aria-hidden="true" />
      ) : (
        <Copy size={14} aria-hidden="true" />
      )}
      <span className={s.xgPillNote} aria-live="polite">
        {state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : ""}
      </span>
      <span className="sr-only">{state === "idle" ? " (copy)" : ""}</span>
    </button>
  );
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));
const tone = (n: number) => (n > 0 ? "is-pos" : n < 0 ? "is-neg" : "is-zero");

function Overview({
  data,
  dossier,
  open,
  go,
}: {
  data: PlayerHubData;
  dossier: HubDossier | null;
  open: OpenToJoin[];
  go: (v: HubView) => void;
}) {
  const p = data.player;
  const h = data.career?.trophies;
  const a = dossier?.analytics ?? null;
  const played = a?.played ?? 0;
  const o = hubOverview(data, open.length);
  const standing = hubStanding(played, dossier?.best ?? null, dossier?.overall ?? null);
  return (
    <div className={`${s.section} ${s.overview}`}>
      <header className={`pp-hero ${s.hero}`} aria-labelledby="welcome-h">
        <div className="pp-hero-main">
          <span className="pp-monogram" aria-hidden="true">
            {p.gamingName.slice(0, 2).toUpperCase()}
          </span>
          <div className="min-w-0">
            <p className="pp-eyebrow">Welcome back</p>
            <h1 id="welcome-h" className="pp-name">
              {p.gamingName}
            </h1>
            <p className="pp-ident">
              {p.displayNickname && (
                <span className="pp-handle">@{p.displayNickname}</span>
              )}
              <XgIdPill xgId={p.xgId} />
            </p>
          </div>
        </div>
        <div className={`pp-hero-side ${s.heroSide}`}>
          <div className="pp-form-block">
            <span className="pp-label">Last {a?.form.length || 5}</span>
            {a?.form.length ? (
              <>
                <span className="pp-form" aria-label="Recent form, oldest to newest">
                  {a.form.map((r, i) => (
                    <span key={i} className={`pp-chip pp-chip-${r}`}>
                      {r}
                    </span>
                  ))}
                </span>
                <span className="pp-hint">oldest → newest</span>
              </>
            ) : (
              <span className="pp-muted">No matches yet</span>
            )}
          </div>
          <Link href={`/players/${p.xgId}`} className={s.publicLink}>
            View Public Profile <ArrowUpRight size={15} aria-hidden="true" />
          </Link>
        </div>
        {/* Honours from completed tournaments. Champion counts cup titles only;
            League Winner is a separate honour, never added to them. */}
        <ul className="pp-trophies" aria-label="Honours">
          {(
            [
              ["gold", "Champion", h?.gold ?? 0, Trophy],
              ["silver", "Runner-up", h?.silver ?? 0, Medal],
              ["bronze", "3rd Place", h?.bronze ?? 0, Medal],
              ["league", LEAGUE_WINNER, h?.leagueWinner ?? 0, Crown],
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

      <section className={s.kpis} aria-label="Career numbers">
        <div className="pp-kpi">
          <span className="pp-label">Record</span>
          <strong className="pp-kpi-value">
            {a?.won ?? 0}W · {a?.drawn ?? 0}D · {a?.lost ?? 0}L
          </strong>
          <span className="pp-hint">{plural(played, "match", "matches")} played</span>
          {a && played > 0 && (
            <span className="pp-wdl" aria-hidden="true">
              <i className="w" style={{ flexGrow: a.won }} />
              <i className="d" style={{ flexGrow: a.drawn }} />
              <i className="l" style={{ flexGrow: a.lost }} />
            </span>
          )}
        </div>
        <div className="pp-kpi">
          <span className="pp-label">Win rate</span>
          <strong className="pp-kpi-value">{a && played ? `${a.winRate}%` : "—"}</strong>
          <span className="pp-hint">
            {a && played ? `${a.unbeatenRate}% unbeaten` : "No matches yet"}
          </span>
        </div>
        <div className="pp-kpi">
          <span className="pp-label">Goals</span>
          <strong className="pp-kpi-value">
            {a?.gf ?? 0} GF · {a?.ga ?? 0} GA
          </strong>
          <span className={`pp-gd ${tone(a?.gd ?? 0)}`}>{signed(a?.gd ?? 0)} GD</span>
        </div>
        <div className="pp-kpi">
          <span className="pp-label">Best finish</span>
          <strong className="pp-kpi-value">{standing.value}</strong>
          <span className="pp-hint">{standing.hint}</span>
        </div>
      </section>

      <div className={s.lower}>
        <div className={s.lowerCol}>
          <section className={s.panel} aria-labelledby="duty-h">
            <div className={s.panelHead}>
              <h2 id="duty-h">Your tournaments</h2>
              <button type="button" className={s.link} onClick={() => go("tournaments")}>
                All entries →
              </button>
            </div>
            {o.mode === "active" ? (
              <>
                <ul className={s.rows}>
                  {o.active.map((e) => (
                    <li key={e.tournamentId} className={s.row}>
                      <span className="min-w-0">
                        <Link
                          href={`/tournaments?t=${encodeURIComponent(e.tournamentId)}`}
                          className={s.rowTitle}
                        >
                          {e.tournament}
                        </Link>
                        <span className={s.rowSub}>
                          {TOURNAMENT_STATUS[e.tournamentStatus] ?? e.tournamentStatus}
                          {e.team ? ` · Team: ${e.team}` : ""}
                        </span>
                      </span>
                      <EntryStatus status={e.status} />
                    </li>
                  ))}
                </ul>
                {o.next && (
                  <div className={s.nextMatch}>
                    <CalendarDays size={16} aria-hidden="true" />
                    <span className="min-w-0">
                      <span className={s.rowSub}>Next match</span>
                      <span className={s.rowTitle}>
                        {o.next.home ? "vs" : "@"}{" "}
                        <PlayerName code={o.next.opponent.code} name={o.next.opponent.name} />
                      </span>
                      <span className={s.rowSub}>
                        {o.next.tournamentLabel} · Round {o.next.round}
                      </span>
                    </span>
                  </div>
                )}
              </>
            ) : o.mode === "open" ? (
              <div className={s.panelBody}>
                <p className="mb-3 text-sm">
                  <strong>{open[0].label}</strong> is open for entries.
                </p>
                <button type="button" className={s.primary} onClick={() => go("tournaments")}>
                  Join in one click
                </button>
              </div>
            ) : (
              <div className={`${s.panelBody} ${s.offseason}`}>
                <p className={s.offseasonTitle}>
                  <Moon size={16} aria-hidden="true" /> Off-season — No active tournament right now
                </p>
                <p className={s.rowSub}>
                  The next season is announced here and on our Discord.
                </p>
                <span className={s.quickLinks}>
                  <Link href="/champions" className={s.link}>
                    Hall of Fame →
                  </Link>
                  <Link href="/tournaments" className={s.link}>
                    All tournaments →
                  </Link>
                </span>
              </div>
            )}
          </section>

          <section className={s.panel} aria-labelledby="latest-h">
            <div className={s.panelHead}>
              <h2 id="latest-h">Latest announcements</h2>
              <button type="button" className={s.link} onClick={() => go("announcements")}>
                All announcements →
              </button>
            </div>
            {o.announcements.length ? (
              o.announcements.map((n) => {
                const where = data.entries.find((e) => e.tournamentId === n.tournamentId);
                return (
                  <article key={n.id} className={`${s.announcement} ${s.announcementShort}`}>
                    <span className={s.hint}>
                      {where?.tournament ?? "Tournament"} · {shortDate(n.createdAt)}
                    </span>
                    <h3>{n.title}</h3>
                    <p>{n.message}</p>
                  </article>
                );
              })
            ) : (
              <p className={s.emptyLine}>No announcements yet.</p>
            )}
          </section>
        </div>

        <section className={`${s.panel} ${s.recentPanel}`} aria-labelledby="recent-h">
          <div className={s.panelHead}>
            <h2 id="recent-h">Recent matches</h2>
            <button type="button" className={s.link} onClick={() => go("history")}>
              Full history →
            </button>
          </div>
          {o.recent.length ? (
            <ul className={`pp-rows ${s.recentRows}`}>
              {o.recent.map((m) => (
                <li key={m.id} className="pp-row">
                  <span className={`pp-chip pp-chip-${m.outcome}`}>{m.outcome}</span>
                  <span className="pp-row-main">
                    <PlayerName code={m.opponent.code} name={m.opponent.name} className="pp-opp" />
                    <span className="pp-row-sub">
                      {m.home ? "Home" : "Away"} · {m.tournamentLabel} · Round {m.round}
                    </span>
                  </span>
                  <span className="pp-score">
                    {m.gf} – {m.ga}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className={s.empty}>
              Your results appear here after your first match.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}

const TOURNAMENT_STATUS: Record<string, string> = {
  draft: "To be announced",
  open: "Registration open",
  locked: "Registration closed",
  league: "League in progress",
  knockout: "Knockout in eFootball app",
};

function EntryStatus({ status }: { status: string }) {
  const [label, tone] = ENTRY_LABEL[status] ?? [status, "violet"];
  return (
    <span className={s.pill} data-tone={tone}>
      {label}
    </span>
  );
}

function EntryRow({ e }: { e: PlayerHubData["entries"][number] }) {
  const [label, tone] = ENTRY_LABEL[e.status] ?? [e.status, "violet"];
  return (
    <li className={s.row}>
      <span>
        <span className={s.rowTitle}>{e.tournament}</span>
        <span className={s.rowSub}>
          {e.team ? `Team: ${e.team} · ` : ""}Entered {shortDate(e.enteredAt)}
        </span>
      </span>
      <span className={s.pill} data-tone={tone}>
        {label}
      </span>
    </li>
  );
}

function Outcome({ o }: { o: "W" | "D" | "L" | null }) {
  if (!o) return <span className={s.pill}>Not played</span>;
  const [label, tone] = OUTCOME[o];
  return (
    <span className={s.pill} data-tone={tone}>
      {label}
    </span>
  );
}

function Profile({ data }: { data: PlayerHubData }) {
  const p = data.player;
  const fields: [string, string, boolean][] = [
    ["Display nickname", p.displayNickname ?? "Not set yet", p.nicknameLocked],
    ["XG ID", p.xgId, true],
    ["Gaming name", p.gamingName, true],
    ["eFootball ID", p.efootballId ?? "Not added yet", true],
    ["Club", p.club ?? "Not recorded", true],
    ["Account status", "Active · sign-in enabled", true],
  ];
  return (
    <div className={s.section}>
      <section className={s.panel} aria-labelledby="identity-h">
        <div className={s.panelHead}>
          <h2 id="identity-h">Identity</h2>
          <span className={s.pill} data-tone="violet">
            <Lock size={12} aria-hidden="true" /> Read only
          </span>
        </div>
        <dl className={`${s.fields} ${s.panelBody}`}>
          {fields.map(([label, value, locked]) => (
            <div key={label} className={s.idField}>
              <dt>
                {label}
                {locked && <Lock size={11} aria-label="Locked" />}
              </dt>
              <dd
                className={
                  label === "XG ID" || label === "eFootball ID"
                    ? s.mono
                    : undefined
                }
              >
                {value}
              </dd>
            </div>
          ))}
        </dl>
      </section>
      <p className={s.note}>
        Identity fields are locked for fair play. Contact an organizer on
        WhatsApp for updates (in-app Change Requests coming next).
      </p>
    </div>
  );
}

function Tournaments({
  data,
  open,
}: {
  data: PlayerHubData;
  open: OpenToJoin[];
}) {
  const active = data.entries.filter((e) => e.tournamentStatus !== "completed");
  const done = data.entries.filter((e) => e.tournamentStatus === "completed");
  return (
    <div className={s.section}>
      <section className={s.panel} aria-labelledby="open-h">
        <div className={s.panelHead}>
          <h2 id="open-h">Open for entries</h2>
          <span className={s.hint}>
            Entries wait for an organizer&apos;s approval.
          </span>
        </div>
        {open.length ? (
          <ul className={s.rows}>
            {open.map((t) => (
              <JoinRow key={t.id} t={t} />
            ))}
          </ul>
        ) : (
          <p className={s.empty}>
            No other tournament is open right now. New ones appear here.
          </p>
        )}
      </section>
      <section className={s.panel} aria-labelledby="mine-h">
        <div className={s.panelHead}>
          <h2 id="mine-h">Active entries</h2>
        </div>
        {active.length ? (
          <ul className={s.rows}>
            {active.map((e) => (
              <EntryRow key={e.tournamentId} e={e} />
            ))}
          </ul>
        ) : (
          <p className={s.empty}>You have no active entries.</p>
        )}
      </section>
      <section className={s.panel} aria-labelledby="done-h">
        <div className={s.panelHead}>
          <h2 id="done-h">Completed</h2>
        </div>
        {done.length ? (
          <ul className={s.rows}>
            {done.map((e) => (
              <EntryRow key={e.tournamentId} e={e} />
            ))}
          </ul>
        ) : (
          <p className={s.empty}>Finished tournaments appear here.</p>
        )}
      </section>
    </div>
  );
}

function JoinRow({ t }: { t: OpenToJoin }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(
    null,
  );
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    const teamName = String(
      new FormData(e.currentTarget).get("teamName") ?? "",
    );
    const res = await fetch(
      `/api/player/tournaments/${encodeURIComponent(t.id)}/join`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ teamName }),
      },
    ).catch(() => null);
    const body = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (res?.ok) {
      setMessage({
        ok: true,
        text:
          body.status === "waitlisted"
            ? "You're on the waitlist. An organizer will confirm if a place opens."
            : "Entry sent. It's pending until an organizer approves it.",
      });
      router.refresh();
    } else
      setMessage({
        ok: false,
        text: body.error ?? "We couldn't send your entry. Please try again.",
      });
  };
  return (
    <li className={s.row}>
      <span>
        <span className={s.rowTitle}>{t.label}</span>
        <span className={s.rowSub}>{t.detail}</span>
      </span>
      <form className={s.joinForm} onSubmit={submit}>
        <label className={s.field}>
          Tournament team name
          <input
            name="teamName"
            required
            minLength={2}
            maxLength={40}
            className={s.input}
            placeholder="Your eFootball team"
            disabled={busy || message?.ok}
          />
        </label>
        <button className={s.primary} disabled={busy || message?.ok}>
          {busy ? "Sending…" : "Join"}
        </button>
      </form>
      {message && (
        <p
          role={message.ok ? "status" : "alert"}
          className={`${message.ok ? s.success : s.error} w-full`}
        >
          {message.text}
        </p>
      )}
    </li>
  );
}

function HistoryView({ data }: { data: PlayerHubData }) {
  const rows = data.pastMatches;
  return (
    <section className={s.panel} aria-labelledby="history-h">
      <div className={s.panelHead}>
        <h2 id="history-h">Match history</h2>
        <span className={s.hint}>{rows.length} played</span>
      </div>
      {rows.length ? (
        <div className={s.tableWrap}>
          <table className={s.table}>
            <thead>
              <tr>
                <th scope="col">Opponent</th>
                <th scope="col">Event</th>
                <th scope="col">Score</th>
                <th scope="col">Result</th>
                <th scope="col">Round</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.id}>
                  <td>
                    {m.home ? "vs " : "@ "}
                    <PlayerName code={m.opponent.code} name={m.opponent.name} />
                  </td>
                  <td>{m.tournamentLabel}</td>
                  <td className={s.mono}>
                    {m.gf}–{m.ga}
                  </td>
                  <td>
                    <Outcome o={m.outcome} />
                  </td>
                  <td>Round {m.round}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className={s.empty}>No results yet.</p>
      )}
    </section>
  );
}

function Announcements({ data }: { data: PlayerHubData }) {
  return (
    <section className={s.panel} aria-labelledby="news-h">
      <div className={s.panelHead}>
        <h2 id="news-h">Announcements</h2>
        <span className={s.hint}>From your tournaments</span>
      </div>
      {data.announcements.length ? (
        data.announcements.map((a) => {
          const where = data.entries.find(
            (e) => e.tournamentId === a.tournamentId,
          );
          return (
            <article key={a.id} className={s.announcement}>
              <span className={s.hint}>
                {where?.tournament ?? "Tournament"} · {shortDate(a.createdAt)}
              </span>
              <h3>{a.title}</h3>
              <p>{a.message}</p>
            </article>
          );
        })
      ) : (
        <p className={s.empty}>No announcements yet.</p>
      )}
    </section>
  );
}
