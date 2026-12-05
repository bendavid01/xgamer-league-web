"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ArrowUpRight,
  CalendarDays,
  ChevronRight,
  Link2,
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
  Search,
  ShieldCheck,
  Trophy,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { PlayerName } from "@/components/PlayerName";
import { FORMAT_SHORT, LEAGUE_WINNER, PLACE_LABEL } from "@/lib/labels";
import { communityLinks } from "@/lib/community";
import {
  hubHistory,
  hubOverview,
  hubStanding,
  hubTournaments,
  seasonLine,
  type HistoryFilters,
  type HubSeason,
} from "@/lib/hub-overview";
// Types only: these modules reach the database on the server.
import type { PlayerHubData } from "@/lib/player-account";
import type { Analytics } from "@/lib/player-analytics";
import s from "./player.module.css";

export type HubView =
  "overview" | "profile" | "tournaments" | "history" | "announcements";
export type OpenToJoin = { id: string; label: string; detail: string };
/** The Overview dossier, computed on the server with the public profile's helpers. */
export type HubDossier = {
  analytics: Analytics;
  best: { rank: number; label: string } | null;
  overall: { rank: number; of: number; points: number } | null;
  /** Already formatted ("March 2026"). */
  since: string | null;
  /** Tournaments the player took part in, newest first, with their finish. */
  seasons: HubSeason[];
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
  // The address is the source of truth (?view=): coming back to the hub
  // (browser Back) restores the tab the player left. On the first load it
  // equals the server's initialView, so hydration always matches.
  const [view, setView] = useState<HubView>(() => {
    if (typeof window === "undefined") return initialView;
    const v = new URL(window.location.href).searchParams.get("view") ?? "overview";
    return VIEWS.some(([k]) => k === v) ? (v as HubView) : initialView;
  });
  const [signingOut, setSigningOut] = useState(false);

  const go = (v: HubView) => {
    setView(v);
    // Keep the view on reload without a navigation.
    const url = new URL(window.location.href);
    if (v === "overview") url.searchParams.delete("view");
    else url.searchParams.set("view", v);
    window.history.replaceState(window.history.state, "", url);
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
          <span className={s.brandCrest} aria-hidden="true" />
          <span>
            <strong className={s.brandWord}>
              XGAMER<span className={s.brandDot}>.</span>
            </strong>
            <span className={s.brandEyebrow}>Player Hub</span>
          </span>
        </div>
        <nav aria-label="Hub sections">
          <ul className={s.nav}>
            {VIEWS.map((v) => (
              <li key={v[0]}>{navButton(v)}</li>
            ))}
          </ul>
        </nav>
        <div className={s.sideFoot} role="group" aria-label="Account">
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
          {/* Phones and tablets: the sidebar is hidden, so the brand sits here. */}
          <span className={s.topBrand} aria-label="XGamer Player Hub">
            <span className={s.brandCrest} aria-hidden="true" />
            <span className={s.topBrandWord} aria-hidden="true">
              XGAMER<span className={s.brandDot}>.</span>
            </span>
          </span>
          <span className={s.topTitle}>{title}</span>
          <span className={s.topActions}>
            {/* The account identity bar: on every view, so the ID lives here. */}
            <IdentityChip
              name={data.player.gamingName}
              xgId={data.player.xgId}
              onOpen={() => go("profile")}
            />
            <Link
              href={`/players/${data.player.xgId}`}
              className={`${s.publicLink} ${s.desktopOnly}`}
            >
              Public Profile <ArrowUpRight size={15} aria-hidden="true" />
            </Link>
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
          {view === "profile" && <Profile data={data} dossier={dossier} />}
          {view === "tournaments" && (
            <Tournaments data={data} dossier={dossier} open={open} />
          )}
          {view === "history" && <HistoryView data={data} dossier={dossier} />}
          {view === "announcements" && <Announcements data={data} />}
        </div>
      </div>
    </div>
  );
}

/** Copy to the clipboard with brief "Copied" / "Copy failed" feedback. */
function useCopy() {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("failed");
    }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), 1600);
  };
  const note = state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : "";
  return { state, copy, note };
}

/** The XG ID as a prominent click-to-copy pill (My Profile's player card). */
function XgIdPill({ xgId }: { xgId: string }) {
  const { state, copy, note } = useCopy();
  return (
    <button
      type="button"
      className={s.xgPill}
      onClick={() => copy(xgId)}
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
        {note}
      </span>
      <span className="sr-only">{state === "idle" ? " (copy)" : ""}</span>
    </button>
  );
}

/**
 * The top bar's account identity: avatar, name, XG ID and an active dot
 * (opens My Profile), plus a separate copy button for the XG ID.
 */
function IdentityChip({
  name,
  xgId,
  onOpen,
}: {
  name: string;
  xgId: string;
  onOpen: () => void;
}) {
  const { state, copy, note } = useCopy();
  return (
    <span className={s.idChip} data-state={state}>
      <button
        type="button"
        className={s.idChipMain}
        onClick={onOpen}
        title="Open My Profile"
      >
        <span className={s.idChipAvatar} aria-hidden="true">
          {name.slice(0, 2).toUpperCase()}
        </span>
        <span className={s.idChipName}>{name}</span>
        <span className={`${s.idChipId} ${s.mono}`}>{xgId}</span>
        <span className={s.idChipDot} aria-hidden="true" />
        <span className="sr-only">, signed in. Open My Profile</span>
      </button>
      <button
        type="button"
        className={s.idChipCopy}
        onClick={() => copy(xgId)}
        aria-label={`Copy XG ID ${xgId}`}
        title="Copy your XG ID"
      >
        {state === "copied" ? (
          <Check size={15} aria-hidden="true" />
        ) : (
          <Copy size={15} aria-hidden="true" />
        )}
      </button>
      <span className={s.idChipNote} aria-live="polite">
        {note}
      </span>
    </span>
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
              <span className={`${s.mono} ${s.heroId}`}>{p.xgId}</span>
              {p.club && <span className="pp-team">{p.club}</span>}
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
          {/* Desktop has Public Profile in the top bar; phones get it here. */}
          <Link
            href={`/players/${p.xgId}`}
            className={`${s.publicLink} ${s.phoneOnlyLink}`}
          >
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

/** The league's WhatsApp group (organizer updates), as published on /community. */
const ORGANIZER_CHANNEL = communityLinks.find((c) => c.name === "WhatsApp");

function Crest() {
  return <span className={s.crest} aria-hidden="true" />;
}

/** Official finish (Champion / Runner-up / 3rd Place, or the final place) and, separately, League Winner. */
function FinishBadges({ c }: { c: HubSeason }) {
  return (
    <span className={s.badges}>
      {c.finished && c.podium ? (
        <span className={s.finishBadge} data-place={c.podium}>
          {c.podium === 1 ? (
            <Trophy size={13} aria-hidden="true" />
          ) : (
            <Medal size={13} aria-hidden="true" />
          )}
          {PLACE_LABEL[c.podium]}
        </span>
      ) : (
        <span className={s.finishBadge}>{c.finish.label}</span>
      )}
      {c.leagueWinner && (
        <span className={s.finishBadge} data-place="league">
          <Crown size={13} aria-hidden="true" />
          {LEAGUE_WINNER}
        </span>
      )}
    </span>
  );
}

function Profile({
  data,
  dossier,
}: {
  data: PlayerHubData;
  dossier: HubDossier | null;
}) {
  const p = data.player;
  const profileCopy = useCopy();
  // Every identity field is read-only here: the display nickname is set only
  // when claiming or resetting with an organizer code, then locked.
  const fields: [string, string | null, string, boolean?][] = [
    ["XG ID", p.xgId, "", true],
    ["Gaming name", p.gamingName, ""],
    ["Display nickname", p.displayNickname, "Not set"],
    ["Club", p.club, "Not set"],
    ["eFootball ID", p.efootballId, "Not linked", true],
    ["Account status", "Active · Sign-in enabled", ""],
  ];
  return (
    <div className={s.passport}>
      <section className={s.playerCard} aria-labelledby="card-h">
        <span className="pp-monogram" aria-hidden="true">
          {p.gamingName.slice(0, 2).toUpperCase()}
        </span>
        <p className="pp-eyebrow">Official XGamer player card</p>
        <h1 id="card-h" className={s.cardName}>
          {p.gamingName}
        </h1>
        {p.displayNickname && (
          <span className="pp-handle">@{p.displayNickname}</span>
        )}
        <span className={s.cardClub}>{p.club ?? "No club recorded"}</span>
        <XgIdPill xgId={p.xgId} />
        <span className={s.cardMeta}>
          {dossier?.since && <span>Member since {dossier.since}</span>}
          <span className={s.activeBadge}>
            <span className={s.idChipDot} aria-hidden="true" /> Active ·
            Sign-in enabled
          </span>
        </span>
        <span className={s.cardActions}>
          <Link href={`/players/${p.xgId}`} className={s.publicLink}>
            View Public Profile <ArrowUpRight size={15} aria-hidden="true" />
          </Link>
          <button
            type="button"
            className={s.ghostPill}
            onClick={() =>
              profileCopy.copy(`${window.location.origin}/players/${p.xgId}`)
            }
            data-state={profileCopy.state}
          >
            {profileCopy.state === "copied" ? (
              <Check size={15} aria-hidden="true" />
            ) : (
              <Link2 size={15} aria-hidden="true" />
            )}
            {profileCopy.note || "Copy Profile Link"}
          </button>
          <span className="sr-only" aria-live="polite">
            {profileCopy.note}
          </span>
        </span>
      </section>

      <section className={s.panel} aria-labelledby="identity-h">
        <div className={s.panelHead}>
          <h2 id="identity-h">Verified identity</h2>
          <span className={s.pill} data-tone="violet">
            <Lock size={12} aria-hidden="true" /> Locked for fair play
          </span>
        </div>
        <dl className={`${s.fields} ${s.panelBody}`}>
          {fields.map(([label, value, unset, mono]) => (
            <div key={label} className={s.idField}>
              <dt>
                {label}
                <Lock size={11} aria-label="Locked" />
              </dt>
              <dd
                className={[
                  value ? undefined : s.unset,
                  value && mono ? s.mono : undefined,
                ]
                  .filter(Boolean)
                  .join(" ") || undefined}
              >
                {value ?? unset}
              </dd>
            </div>
          ))}
        </dl>
        <p className={s.fairPlay}>
          <ShieldCheck size={16} aria-hidden="true" />
          <span>
            Identity fields are verified by XGamer organizers and stay locked
            for fair play. Need a correction?{" "}
            {ORGANIZER_CHANNEL ? (
              <a
                href={ORGANIZER_CHANNEL.href}
                target="_blank"
                rel="noopener noreferrer"
                className={s.link}
              >
                Ask in the XGamer WhatsApp group ↗
              </a>
            ) : (
              "Contact an organizer."
            )}
          </span>
        </p>
      </section>
    </div>
  );
}

function Tournaments({
  data,
  dossier,
  open,
}: {
  data: PlayerHubData;
  dossier: HubDossier | null;
  open: OpenToJoin[];
}) {
  const t = hubTournaments(
    data.entries,
    open.length,
    dossier?.seasons ?? [],
    data.upcomingMatches,
  );
  return (
    <div className={s.section}>
      <dl className={s.summary} aria-label="Tournament summary">
        {(
          [
            ["Open", t.counts.open],
            ["Active", t.counts.active],
            ["Completed", t.counts.completed],
          ] as const
        ).map(([label, n]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{n}</dd>
          </div>
        ))}
      </dl>

      {t.offseason ? (
        <section className={`${s.panel} ${s.offseasonCard}`} aria-label="Off-season">
          <Moon size={20} aria-hidden="true" />
          <span className="min-w-0">
            <span className={s.offseasonTitle}>Off-season</span>
            <span className={s.rowSub}>
              No tournaments are open for entry right now. New seasons appear
              here as soon as registration opens.
            </span>
            <span className={s.quickLinks}>
              <Link href="/champions" className={s.link}>
                Hall of Fame →
              </Link>
              <Link href="/tournaments" className={s.link}>
                All tournaments →
              </Link>
            </span>
          </span>
        </section>
      ) : (
        <>
          <section aria-labelledby="open-h" className={s.zone}>
            <div className={s.zoneHead}>
              <h2 id="open-h">Open for entries</h2>
              {open.length > 0 && (
                <span className={s.hint}>
                  Entries wait for an organizer&apos;s approval.
                </span>
              )}
            </div>
            {open.length ? (
              <ul className={s.cardGrid}>
                {open.map((o) => (
                  <JoinRow key={o.id} t={o} />
                ))}
              </ul>
            ) : (
              <p className={s.slimNotice}>{t.noneOpen}</p>
            )}
          </section>

          <section aria-labelledby="active-h" className={s.zone}>
            <div className={s.zoneHead}>
              <h2 id="active-h">Your active entries</h2>
            </div>
            {t.active.length ? (
              <ul className={s.cardGrid}>
                {t.active.map(({ entry: e, season, next }) => (
                  <li key={e.tournamentId}>
                    <Link
                      href={`/tournaments?t=${encodeURIComponent(e.tournamentId)}`}
                      className={`${s.tCard} ${s.tCardLink}`}
                    >
                      <Crest />
                      <span className={s.tCardBody}>
                        <span className={s.tCardTitle}>{e.tournament}</span>
                        <span className={s.rowSub}>
                          {TOURNAMENT_STATUS[e.tournamentStatus] ??
                            e.tournamentStatus}
                          {/* "League in progress" already says League. */}
                          {season && season.format !== "league"
                            ? ` · ${FORMAT_SHORT[season.format]}`
                            : ""}
                          {e.team ? ` · Team: ${e.team}` : ""}
                        </span>
                        <span className={s.badges}>
                          <EntryStatus status={e.status} />
                          {season && !season.finished && season.position ? (
                            <span className={s.finishBadge}>
                              {season.finish.label}
                            </span>
                          ) : null}
                        </span>
                        {next && (
                          <span className={s.tCardNext}>
                            <CalendarDays size={14} aria-hidden="true" />
                            Next: {next.home ? "vs" : "@"} {next.opponent.name} ·
                            Round {next.round}
                          </span>
                        )}
                      </span>
                      <ChevronRight className={s.chev} aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={s.slimNotice}>You have no active entries.</p>
            )}
          </section>
        </>
      )}

      {t.closed.length > 0 && (
        <section className={s.panel} aria-labelledby="closed-h">
          <div className={s.panelHead}>
            <h2 id="closed-h">Other entries</h2>
          </div>
          <ul className={s.rows}>
            {t.closed.map((e) => (
              <EntryRow key={e.tournamentId} e={e} />
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="done-h" className={s.zone}>
        <div className={s.zoneHead}>
          <h2 id="done-h">Completed</h2>
        </div>
        {t.completed.length ? (
          <ul
            className={`${s.cardGrid} ${t.completed.length > 1 ? s.cardGridTwo : ""}`}
          >
            {t.completed.map((c) => (
              <li key={c.id} className={`${s.tCard} ${s.tCardStretch}`}>
                <Crest />
                <span className={s.tCardBody}>
                  {/* The whole card opens the season's Champions page. */}
                  <Link
                    href={`/champions/${encodeURIComponent(c.id)}`}
                    className={`${s.tCardTitle} ${s.stretched}`}
                  >
                    {c.label}
                  </Link>
                  <span className={s.rowSub}>
                    {FORMAT_SHORT[c.format]} · Completed
                    {c.team ? ` · ${c.team}` : ""}
                  </span>
                  <FinishBadges c={c} />
                  <span className={`${s.tCardLine} ${s.mono}`}>
                    {seasonLine(c)}
                  </span>
                  <Link
                    href={`/players/${data.player.xgId}?t=${encodeURIComponent(c.id)}`}
                    className={`${s.link} ${s.aboveStretch}`}
                  >
                    Your stats →
                  </Link>
                </span>
                <ChevronRight className={s.chev} aria-hidden="true" />
              </li>
            ))}
          </ul>
        ) : (
          <p className={s.slimNotice}>Finished tournaments appear here.</p>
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
    <li className={`${s.tCard} ${s.openCard}`}>
      <Crest />
      <span className={s.tCardBody}>
        <Link
          href={`/tournaments?t=${encodeURIComponent(t.id)}`}
          className={s.tCardTitle}
        >
          {t.label}
        </Link>
        <span className={s.rowSub}>{t.detail}</span>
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
            {busy ? "Sending…" : "Request entry"}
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
      </span>
    </li>
  );
}

const RESULT_FILTERS = [
  ["all", "All"],
  ["W", "Wins"],
  ["D", "Draws"],
  ["L", "Losses"],
] as const;
const EMPTY_FILTERS: HistoryFilters = { season: "all", result: "all", query: "" };

function HistoryView({
  data,
  dossier,
}: {
  data: PlayerHubData;
  dossier: HubDossier | null;
}) {
  const [filters, setFilters] = useState<HistoryFilters>(EMPTY_FILTERS);
  const v = hubHistory(data.pastMatches, filters, dossier?.seasons ?? []);
  const set = (patch: Partial<HistoryFilters>) =>
    setFilters((f) => ({ ...f, ...patch }));
  const a = v.summary;
  if (!v.total)
    return (
      <section className={`${s.panel} ${s.offseasonCard}`} aria-label="Match history">
        <CalendarDays size={20} aria-hidden="true" />
        <span className="min-w-0">
          <span className={s.offseasonTitle}>No matches played yet</span>
          <span className={s.rowSub}>
            Your match log starts with your debut. Every result appears here,
            grouped by season.
          </span>
        </span>
      </section>
    );
  return (
    <div className={s.section}>
      <section className={`${s.panel} ${s.filterBar}`} aria-label="Filters">
        <div className={s.filterRow}>
          {/* One season: "All Seasons" and that season are the same filter. */}
          {v.seasonOptions.length > 1 ? (
            <div className={s.pills} role="group" aria-label="Season">
              {[{ id: "all", label: "All Seasons" }, ...v.seasonOptions].map((o) => (
                <button
                  key={o.id}
                  type="button"
                  className={s.filterPill}
                  aria-pressed={v.season === o.id}
                  onClick={() => set({ season: o.id })}
                >
                  {o.label}
                </button>
              ))}
            </div>
          ) : (
            <span className={s.zoneHead}>
              <h2>{v.seasonOptions[0]?.label ?? "Match log"}</h2>
            </span>
          )}
          <label className={s.search}>
            <Search size={15} aria-hidden="true" />
            <span className="sr-only">Search opponents</span>
            <input
              type="search"
              value={filters.query}
              onChange={(e) => set({ query: e.target.value })}
              placeholder="Search opponent"
              className={s.searchInput}
              autoComplete="off"
            />
          </label>
        </div>
        <div className={s.pills} role="group" aria-label="Result">
          {RESULT_FILTERS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={s.filterPill}
              aria-pressed={filters.result === key}
              onClick={() => set({ result: key })}
            >
              {label} <span className={s.filterCount}>{v.counts[key]}</span>
            </button>
          ))}
        </div>
        <dl className={s.histSummary}>
          <div>
            <dt>Matches</dt>
            <dd>{a.played}</dd>
          </div>
          <div>
            <dt>W-D-L</dt>
            <dd>
              {a.won}-{a.drawn}-{a.lost}
            </dd>
          </div>
          <div>
            <dt>Win %</dt>
            <dd>{a.played ? `${a.winRate}%` : "—"}</dd>
          </div>
          <div>
            <dt>GF–GA</dt>
            <dd>
              {a.gf}–{a.ga}
            </dd>
          </div>
          <div>
            <dt>GD</dt>
            <dd className={tone(a.gd)}>{signed(a.gd)}</dd>
          </div>
        </dl>
        {a.played > 0 && (
          <span className="pp-wdl" aria-hidden="true">
            <i className="w" style={{ flexGrow: a.won }} />
            <i className="d" style={{ flexGrow: a.drawn }} />
            <i className="l" style={{ flexGrow: a.lost }} />
          </span>
        )}
      </section>

      {v.groups.length ? (
        v.groups.map((g) => (
          <section key={g.id} className={s.panel} aria-labelledby={`g-${g.id}`}>
            <div className={s.panelHead}>
              <span className="min-w-0">
                <h2 id={`g-${g.id}`}>{g.label}</h2>
                <span className={s.rowSub}>
                  {g.record.won}W {g.record.drawn}D {g.record.lost}L ·{" "}
                  {g.record.gf}–{g.record.ga}
                </span>
              </span>
              <span className={s.badges}>
                {g.podium ? (
                  <span className={s.finishBadge} data-place={g.podium}>
                    {PLACE_LABEL[g.podium]}
                  </span>
                ) : g.finish ? (
                  <span className={s.finishBadge}>
                    {g.finish.replace(" (not final)", "")}
                  </span>
                ) : null}
                {g.leagueWinner && (
                  <span className={s.finishBadge} data-place="league">
                    {LEAGUE_WINNER}
                  </span>
                )}
              </span>
            </div>
            <ul className={`pp-rows ${s.logRows}`}>
              {g.matches.map((m) => (
                <li key={m.id} className="pp-row">
                  <span className={`pp-chip pp-chip-${m.outcome}`}>{m.outcome}</span>
                  <span className="pp-row-main">
                    <PlayerName
                      code={m.opponent.code}
                      name={m.opponent.name}
                      className="pp-opp"
                    />
                    <span className={s.logMeta}>
                      <span className={s.venue} data-home={m.home}>
                        {m.home ? "Home" : "Away"}
                      </span>
                      Round {m.round}
                    </span>
                  </span>
                  <span className="pp-score">
                    {m.gf} – {m.ga}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))
      ) : (
        <section className={`${s.panel} ${s.noMatch}`} aria-live="polite">
          <p>No matches match your filters.</p>
          <button
            type="button"
            className={s.ghostPill}
            onClick={() => setFilters(EMPTY_FILTERS)}
          >
            Reset filters
          </button>
        </section>
      )}
    </div>
  );
}

function Announcements({ data }: { data: PlayerHubData }) {
  return (
    <div className={s.section}>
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
    </div>
  );
}
