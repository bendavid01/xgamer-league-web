import { randomBytes, randomInt } from "node:crypto";
import type { TransactionSql } from "postgres";
import { z } from "zod";
import { db } from "./db";
import { actor, allowedOrigin, HttpError } from "./api";
import { decrypt } from "./private-data";
import {
  buildLeague,
  lateEntryFixtures,
  qualifyTopN,
  standings,
  type Entrant,
} from "./tournament";
import { allowed, adminIds, type Actor } from "./access";
import { codeNumber, playerCode } from "./codes";
import { FORMAT_LABEL, storedFormat, tournamentLabel } from "./labels";
import { maskPhone } from "./phone";
import {
  AUDIT_TEXT_ERROR,
  PLAYOFF_TEXT_ERROR,
  auditNote,
  auditText,
  playoffNote,
  playoffText,
} from "./audit-text";
import { tournamentParticipants } from "./tournament-participants";
import { pendingReturningRegistrations } from "./returning-registration";
import {
  nextXgIdPreview,
  pendingNewPlayerRegistrations,
} from "./new-player-registration";
import {
  canReviewRegistration,
  registrationReviewReason,
  recheckRegistrationReviewer,
  requireEntrantRoom,
  requireRegistrationReviewer,
} from "./registration-review";
import { MAX_OPPONENTS, MAX_REVIEW_BATCH } from "./limits";
import { invalidatePublicData } from "./public-cache";
import { boundTransaction } from "./tx-limits";

/* ─────────────────────────── Commands ─────────────────────────── */

const uuid = z.string().uuid();
const tid = z.string().regex(/^[a-z0-9-]{3,80}$/);
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => v || null)
    .nullable();
const tname = auditNote(2, 80);
const formatInput = z.enum(["league", "knockout", "league_knockout"]);
/** null = one-off cup; a number = that season of the competition named `name`. */
const seasonInput = z.number().int().min(1).max(999).nullable();
/** Plain-English reason for a main-admin lifecycle decision (phone numbers refused). */
const lifecycleReason = auditNote(10, 300);
/** A player joining mid-league: one of this tournament's entries, or any XG ID. */
const incomingPlayer = {
  playerId: uuid.optional(),
  code: z.string().trim().max(20).optional(),
};
const command = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create"),
    name: tname,
    format: formatInput,
    season: seasonInput,
    published: z.boolean(),
  }),
  z.object({
    action: z.literal("configure"),
    tournament: tid,
    revision: z.number().int(),
    name: tname,
    season: seasonInput,
    published: z.boolean(),
    format: formatInput,
    qualifiers: z.union([
      z.literal(2),
      z.literal(4),
      z.literal(8),
      z.literal(16),
      z.literal(32),
    ]),
    legs: z.union([z.literal(1), z.literal(2)]),
    // The database allows 1–63 (tournament_opponents_check, migration 002).
    perPlayer: z.number().int().min(1).max(MAX_OPPONENTS).nullable(),
    startsOn: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable(),
    registrationCloses: z.string().datetime({ offset: true }).nullable(),
    entryFee: z.number().int().min(0).max(1_000_000).nullable(),
    prize: text(80),
    description: text(400),
  }),
  z.object({
    action: z.literal("registration"),
    tournament: tid,
    open: z.boolean(),
  }),
  z.object({
    action: z.literal("review"),
    tournament: tid,
    // Small enough that the request always fits the API's body limit.
    items: z
      .array(z.object({ id: uuid, revision: z.number().int() }))
      .min(1)
      .max(MAX_REVIEW_BATCH),
    status: z.enum(["approved", "rejected", "pending"]),
    verified: z.boolean(),
    // Every registration decision is a main-admin decision with an audited reason (M1).
    reason: registrationReviewReason,
  }),
  z.object({
    action: z.literal("remove"),
    tournament: tid,
    id: uuid,
    revision: z.number().int(),
  }),
  z.object({
    action: z.literal("generate"),
    tournament: tid,
    shuffle: z.boolean(),
  }),
  z.object({ action: z.literal("reset"), tournament: tid }),
  z.object({
    action: z.literal("score"),
    tournament: tid,
    id: uuid,
    revision: z.number().int(),
    homeScore: z.number().int().min(0).max(99),
    awayScore: z.number().int().min(0).max(99),
  }),
  z.object({
    action: z.literal("qualify"),
    tournament: tid,
    playoffWinners: z.array(uuid).max(32).optional(),
    // Scorelines and dates are allowed in this one note; phone numbers are not.
    evidence: playoffNote(10, 2000).optional(),
  }),
  z.object({ action: z.literal("start"), tournament: tid }),
  z.object({
    action: z.literal("rerun"),
    tournament: tid,
    name: tname,
    season: z.number().int().min(1).max(999),
    published: z.boolean(),
  }),
  z.object({
    action: z.literal("podium"),
    tournament: tid,
    places: z.array(uuid.nullable()).length(3),
    /** Main admin: allow places outside the default rule (qualifiers / table order). */
    override: z.boolean().optional(),
    reason: lifecycleReason.optional(),
  }),
  z.object({
    action: z.literal("delete_tournament"),
    tournament: tid,
    confirm: z.string().trim().max(120),
  }),
  z.object({ action: z.literal("restore_tournament"), tournament: tid }),
  z.object({ action: z.literal("remove_photo"), tournament: tid }),
  z.object({
    action: z.literal("complete"),
    tournament: tid,
    /** League-only: the organizer-confirmed 1st, 2nd, 3rd (required to finish). */
    podium: z.array(uuid.nullable()).length(3).optional(),
    /** League-only: a main admin overrides the table order, with a reason. */
    override: z.boolean().optional(),
    reason: lifecycleReason.optional(),
  }),
  z.object({
    action: z.literal("step_back"),
    tournament: tid,
    /** The stage the admin saw; a stale page cannot step back twice. */
    from: z.enum(["completed", "knockout"]),
    reason: lifecycleReason,
  }),
  z.object({
    action: z.literal("roster_add"),
    tournament: tid,
    ...incomingPlayer,
    verified: z.literal(true),
    reason: lifecycleReason,
  }),
  z.object({
    action: z.literal("roster_remove"),
    tournament: tid,
    playerId: uuid,
    reason: lifecycleReason,
  }),
  z.object({
    action: z.literal("roster_swap"),
    tournament: tid,
    out: uuid,
    ...incomingPlayer,
    verified: z.literal(true),
    reason: lifecycleReason,
  }),
  z.object({
    /** Add (no id) or edit a knockout matchup: stage label and two players only. */
    action: z.literal("matchup_save"),
    tournament: tid,
    id: uuid.optional(),
    stageLabel: auditNote(1, 40),
    player1: uuid,
    player2: uuid,
    sortOrder: z.number().int().min(0).max(99).optional(),
    /** Main admin, completed tournament: the season's record changes. */
    reason: lifecycleReason.optional(),
  }),
  z.object({
    /** Main admin: delete. Coordinator: drop an own proposal, or ask to remove a published one. */
    action: z.literal("matchup_delete"),
    tournament: tid,
    id: uuid,
    reason: lifecycleReason.optional(),
  }),
  z.object({
    /** Main admin decision on a coordinator's proposal or removal request. */
    action: z.literal("matchup_review"),
    tournament: tid,
    id: uuid,
    decision: z.enum(["approve", "reject"]),
  }),
  z.object({
    action: z.literal("announce"),
    tournament: tid,
    title: z.string().trim().min(1).max(120),
    message: z.string().trim().min(1).max(2000),
  }),
  z.object({
    action: z.literal("coordinator"),
    discordId: z.string().regex(/^\d{17,20}$/),
    operations: z.array(z.enum(["registrations", "results", "announcements"])),
    active: z.boolean(),
  }),
]);
export type Command = z.infer<typeof command>;
export const parseCommand = (raw: unknown) => command.parse(raw);

const OPERATION: Record<Command["action"], Parameters<typeof actor>[0]> = {
  create: "tournaments",
  configure: "tournaments",
  registration: "tournaments",
  generate: "tournaments",
  reset: "tournaments",
  qualify: "tournaments",
  start: "tournaments",
  complete: "tournaments",
  rerun: "tournaments",
  podium: "tournaments",
  // Main admins only; run() checks that again (it is exported).
  step_back: "tournaments",
  roster_add: "tournaments",
  roster_remove: "tournaments",
  roster_swap: "tournaments",
  remove_photo: "tournaments",
  // Coordinators with results access may PROPOSE matchups; only main admins
  // publish, approve or reject (enforced again in run()).
  matchup_save: "results",
  matchup_delete: "results",
  matchup_review: "tournaments",
  delete_tournament: "delete",
  restore_tournament: "delete",
  // Approving, rejecting or re-pending entries is a main-admin decision (M1),
  // the same permission as the new-player and returning-player reviews.
  review: "players",
  remove: "delete",
  score: "results",
  announce: "announcements",
  coordinator: "roles",
};

export { playerCode };

/** Fisher–Yates with a cryptographic RNG, for a fair random draw. */
export function shuffled<T>(items: T[]) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function slugFor(name: string) {
  const base =
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "tournament";
  return `${base}-${randomBytes(2).toString("hex")}`;
}

/* ─────────────────────────── Reads ─────────────────────────── */

/** OM home: every tournament (no player counts) plus shared areas for admins. */
export async function home(resolve = actor) {
  const user = await resolve("workspace", "*");
  const sql = db();
  const tournaments =
    await sql`select id,name,competition,season,published,status,format,knockout,qualifiers,legs,created_at from tournament where deleted_at is null order by created_at desc`;
  const deleted =
    user.role === "admin"
      ? await sql`select id,name,competition,season,status,deleted_at from tournament where deleted_at is not null order by deleted_at desc limit 50`
      : [];
  const audit = user.role === "admin" ? await recentAudit() : [];
  const coordinators =
    user.role === "admin"
      ? await sql`select discord_id,operations,active from coordinator order by discord_id`
      : [];
  return {
    user: publicUser(user),
    tournaments,
    deleted,
    audit,
    coordinators,
    // Overview: the latest activity and what waits for a main admin's review.
    recentActivity: audit.slice(0, 5),
    playerApprovals: canReviewRegistration(user)
      ? await playerApprovalCounts()
      : null,
  };
}

/**
 * Pending registration reviews across live tournaments. Approval never
 * activates a login: registered players claim their account with an
 * organizer's one-time code afterwards.
 */
async function playerApprovalCounts() {
  const sql = db();
  const [fresh] = await sql<{ registered: number; guests: number }[]>`select
      count(*) filter (where r.registration_tier='registered')::int as registered,
      count(*) filter (where r.registration_tier='guest')::int as guests
    from new_player_registration_request r join tournament t on t.id=r.tournament_id
    where r.status='pending' and t.deleted_at is null`;
  const [returning] = await sql<{ n: number }[]>`select count(*)::int as n
    from returning_registration_request r join tournament t on t.id=r.tournament_id
    where r.status='pending' and t.deleted_at is null`;
  return { ...fresh, returning: returning.n };
}

/** `resolve` is the signed-in organizer check (injectable for integration tests). */
export async function snapshot(tournament: string, resolve = actor) {
  const user = await resolve("workspace", tournament),
    sql = db();
  const [t] =
    await sql`select * from tournament where id=${tournament} and deleted_at is null`;
  if (!t) throw new HttpError(404, "Tournament not found.");
  // The date input needs YYYY-MM-DD (the driver returns a Date at UTC midnight).
  if (t.starts_on instanceof Date)
    t.starts_on = t.starts_on.toISOString().slice(0, 10);
  const applications =
    await sql`select a.id,a.status,a.revision,a.created_at,p.id as player_id,p.public_no,p.gaming_name,a.team_name,a.team_name_source,p.team_name as current_team,p.contact_cipher,p.efootball_cipher
      from application a join player p on p.id=a.player_id
      where a.tournament_id=${tournament} and a.deleted_at is null and p.deleted_at is null order by a.created_at`;
  const fixtures =
    await sql`select id,stage,round,slot,home,away,home_score,away_score,revision from fixture where tournament_id=${tournament} and stage='league' order by round,slot`;
  const qualified =
    await sql`select player_id from qualification where tournament_id=${tournament} order by rank`;
  const results = fixtures
    .filter((f) => f.away && f.home_score !== null)
    .map((f) => ({
      home: f.home,
      away: f.away,
      homeScore: f.home_score,
      awayScore: f.away_score,
    }));
  const privateAccess = allowed(user, "registrations", tournament);
  const podium =
    await sql`select place,player_id from podium where tournament_id=${tournament} order by place`;
  // Every matchup, pending ones included: OM shows organizers the whole queue.
  const matchups =
    await sql`select id,stage_label,player1_id,player2_id,sort_order,approval_status,created_by
      from knockout_matchups where tournament_id=${tournament} order by sort_order,created_at`;
  const participants = (await tournamentParticipants(sql, [tournament])).map(
    ({ id, name }) => ({ id, name }),
  );
  const [photo] =
    await sql`select extract(epoch from updated_at)::bigint as v from tournament_photo where tournament_id=${tournament}`;
  const [returningRequests, newPlayerRequests] = await Promise.all([
    pendingReturningRegistrations(user, tournament),
    pendingNewPlayerRegistrations(user, tournament),
  ]);
  // Reviewers see which XG ID the next approval would take. A preview only:
  // the real number is assigned inside the approval transaction.
  const nextAvailableXgId = newPlayerRequests
    ? await nextXgIdPreview(sql)
    : undefined;
  return {
    user: publicUser(user),
    tournament: t,
    returningRequests,
    newPlayerRequests,
    nextAvailableXgId,
    applications: applications.map((a) => ({
      id: a.id,
      player_id: a.player_id,
      code: playerCode(a.public_no),
      gaming_name: a.gaming_name,
      team_name: a.team_name,
      team_name_source: a.team_name_source,
      current_team: a.current_team,
      status: a.status,
      revision: a.revision,
      ...(privateAccess
        ? {
            // Masked here, on the server. Full numbers only through contact.disclose.
            contact: maskPhone(decrypt(a.contact_cipher)),
            efootballId: a.efootball_cipher
              ? decrypt(a.efootball_cipher)
              : null,
          }
        : {}),
    })),
    fixtures,
    standings: standings(participants, results),
    qualified: qualified.map((q) => q.player_id as string),
    podium: [1, 2, 3].map(
      (place) =>
        (podium.find((p) => p.place === place)?.player_id as string) ?? null,
    ),
    photo: photo ? Number(photo.v) : null,
    matchups: matchups.map((m) => ({
      id: m.id as string,
      stage: m.stage_label as string,
      player1: m.player1_id as string,
      player2: m.player2_id as string,
      sort: m.sort_order as number,
      status: m.approval_status as
        | "published"
        | "pending_publish"
        | "pending_delete",
      /** Proposed by this organizer (a coordinator may edit or withdraw it). */
      mine: m.created_by === user.id,
    })),
    announcements:
      await sql`select id,title,message,created_at from announcement where tournament_id=${tournament} and deleted_at is null order by created_at desc`,
  };
}

const publicUser = (u: Actor) => ({
  role: u.role,
  operations: u.operations,
  name: u.name ?? null,
});

function recentAudit() {
  return db()`select e.id,e.created_at,e.actor,e.actor_name,e.actor_role,e.action,e.summary,e.affected,t.name as tournament_name,e.before_value,e.after_value
    from audit_event e left join tournament t on t.id=coalesce(e.tournament_id,e.entity) order by e.id desc limit 300`;
}

/* ─────────────────────────── Writes ─────────────────────────── */

export async function execute(raw: unknown, resolve = actor) {
  const parsed = command.safeParse(raw);
  if (!parsed.success)
    throw new HttpError(
      400,
      parsed.error.issues.find((issue) =>
        [AUDIT_TEXT_ERROR, PLAYOFF_TEXT_ERROR].includes(issue.message),
      )?.message ?? "Check the details and try again.",
    );
  const c = parsed.data;
  const scope = "tournament" in c ? c.tournament : "*";
  const user = await resolve(OPERATION[c.action], scope);
  return run(user, c);
}

type Who = Pick<Actor, "id" | "role"> & { name?: string };

/**
 * Applies an already-authorized command. Exported for integration tests.
 * Once it commits, the public site's cached data is expired at once, so the
 * new scores, standings, rosters and podiums show on the next request.
 */
export async function run(user: Who, c: Command) {
  const outcome = await apply(user, c);
  invalidatePublicData();
  return outcome;
}

async function apply(user: Who, c: Command) {
  return db().begin(async (tx) => {
    // Contended writes wait at most 5s for a lock and 15s per statement.
    await boundTransaction(tx);
    let summary = "",
      affected: string | null = null,
      before: Record<string, unknown> = {},
      after: Record<string, unknown> = {};
    const tournamentId = "tournament" in c ? c.tournament : null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let T: Record<string, any> = {};
    if (tournamentId) {
      const [row] =
        c.action === "restore_tournament"
          ? await tx`select * from tournament where id=${tournamentId} and deleted_at is not null for update`
          : await tx`select * from tournament where id=${tournamentId} and deleted_at is null for update`;
      if (!row) throw new HttpError(404, "Tournament not found.");
      T = row;
    }
    const fieldOpen = ["draft", "open", "locked"].includes(T.status);
    const names = async (playerIds: string[]) => {
      if (!playerIds.length) return "";
      const rows =
        await tx`select gaming_name from player where id = any(${playerIds}) order by gaming_name`;
      return rows.map((r) => r.gaming_name).join(", ");
    };
    /** A competition can only have one tournament per season number. */
    const seasonFree = async (
      competition: string | null,
      season: number | null,
      except: string | null,
    ) => {
      if (!competition || !season) return;
      const [taken] =
        await tx`select id from tournament where lower(competition)=lower(${competition}) and season=${season} and deleted_at is null and id is distinct from ${except}`;
      if (taken)
        throw new HttpError(
          409,
          `${competition} already has a Season ${season}. Pick another season number.`,
        );
    };
    let result: Record<string, unknown> = { ok: true };
    const approved = () =>
      tx<
        Entrant[]
      >`select p.id,p.gaming_name as name from application a join player p on p.id=a.player_id
        where a.tournament_id=${tournamentId} and a.status='approved' and a.deleted_at is null and p.deleted_at is null order by a.created_at,a.id`;
    /** Main-admin-only lifecycle decisions (also enforced here: run() is exported). */
    const requireMainAdmin = (what: string) => {
      if (!canReviewRegistration(user))
        throw new HttpError(403, `Only main admins can ${what}.`);
    };
    const leagueResults = async () =>
      (
        await tx`select home,away,home_score,away_score from fixture
          where tournament_id=${tournamentId} and stage='league' and away is not null and home_score is not null`
      ).map((f) => ({
        home: f.home as string,
        away: f.away as string,
        homeScore: f.home_score as number,
        awayScore: f.away_score as number,
      }));
    /**
     * One podium rule for every format (C3/C4):
     * - League + Knockout: places go to the confirmed Top N qualifiers.
     * - League only: places follow the final table (#1, #2, #3).
     * - Knockout only: any approved player.
     * A main admin may break the default rule with `override` and a reason.
     * `final`: the tournament is (or becomes) completed, so 1st, 2nd and 3rd
     * are all required (fewer only when fewer players took part).
     */
    const checkPodium = async (
      places: (string | null)[],
      override: boolean | undefined,
      reason: string | undefined,
      final: boolean,
    ) => {
      const ids = places.filter((p): p is string => !!p);
      if (new Set(ids).size !== ids.length)
        throw new HttpError(400, "A player can only take one place.");
      if (ids.length && !places[0])
        throw new HttpError(400, "Choose the champion first.");
      const field = await approved();
      const pool = field.map((p) => p.id);
      if (ids.some((id) => !pool.includes(id)))
        throw new HttpError(400, "Only approved players can be placed.");
      const required = Math.min(3, pool.length);
      if (final && places.slice(0, required).some((p) => !p))
        throw new HttpError(
          400,
          required === 3
            ? "Set 1st, 2nd and 3rd: a finished tournament needs all three places."
            : `Set the first ${required} places: a finished tournament needs every place its players can fill.`,
        );
      if (override) {
        requireMainAdmin("override final positions");
        if (!reason)
          throw new HttpError(400, "Give a reason for the override.");
      }
      let proposed: (string | null)[] | null = null;
      let outsideRule = false;
      if (T.format === "league" && T.knockout) {
        const qualified = (
          await tx`select player_id from qualification where tournament_id=${tournamentId}`
        ).map((r) => r.player_id as string);
        outsideRule = ids.some((id) => !qualified.includes(id));
        if (outsideRule && !override)
          throw new HttpError(
            400,
            `Only the Top ${T.qualifiers} qualifiers can take a place. A main admin can turn on "Override with non-qualifier" and give a reason.`,
          );
      } else if (T.format === "league") {
        const table = standings(field, await leagueResults());
        proposed = [0, 1, 2].map((i) => table[i]?.id ?? null);
        outsideRule = places.some((p, i) => (p ?? null) !== proposed![i]);
        if (outsideRule && !override)
          throw new HttpError(
            400,
            'These places differ from the final league table. A main admin can turn on "Override standings order" and give a reason.',
          );
      }
      return { proposed, overridden: !!override && outsideRule };
    };
    /** Scored league matches for one player in this tournament. */
    const scoredFor = async (playerId: string) =>
      (
        await tx<{ n: number }[]>`select count(*)::int as n from fixture
          where tournament_id=${tournamentId} and (home=${playerId} or away=${playerId}) and home_score is not null`
      )[0].n;
    /** The approved entry of a player who is in this league right now. */
    const activeEntry = async (playerId: string) => {
      const [a] =
        await tx`select a.*,p.gaming_name from application a join player p on p.id=a.player_id
          where a.tournament_id=${tournamentId} and a.player_id=${playerId}
            and a.status='approved' and a.deleted_at is null and p.deleted_at is null for update of a`;
      if (!a)
        throw new HttpError(
          404,
          "That player isn't an approved player in this tournament. Refresh and try again.",
        );
      const [held] =
        await tx`select 1 from qualification where tournament_id=${tournamentId} and player_id=${playerId}
          union all select 1 from podium where tournament_id=${tournamentId} and player_id=${playerId}`;
      if (held)
        throw new HttpError(409, "Clear this player's final position first.");
      return a;
    };
    /** A player joining mid-league: not already in it, not a removed record. */
    /**
     * `adds` is how many approved players the change adds in the end: 1 for
     * an addition, 0 for a swap (the player leaving is withdrawn afterwards).
     */
    const incoming = async (playerId?: string, code?: string, adds = 1) => {
      if (!!playerId === !!code)
        throw new HttpError(400, "Choose one player: an entry or an XG ID.");
      let p;
      if (playerId)
        [p] =
          await tx`select id,gaming_name,deleted_at from player where id=${playerId}`;
      else {
        const no = codeNumber(code!);
        if (no === null)
          throw new HttpError(400, "Enter an XG ID like XG-0042.");
        [p] =
          await tx`select id,gaming_name,deleted_at from player where public_no=${no}`;
      }
      if (!p) throw new HttpError(404, "No player with that XG ID.");
      if (p.deleted_at)
        throw new HttpError(409, "A removed player record can't be added.");
      const [a] =
        await tx`select * from application where tournament_id=${tournamentId} and player_id=${p.id} for update`;
      if (a && a.status === "approved" && !a.deleted_at)
        throw new HttpError(
          409,
          `${p.gaming_name} is already playing in this tournament.`,
        );
      const [busy] =
        await tx`select 1 from fixture where tournament_id=${tournamentId} and (home=${p.id} or away=${p.id}) limit 1`;
      if (busy)
        throw new HttpError(
          409,
          `${p.gaming_name} already has fixtures in this tournament.`,
        );
      // The fixture generator's ceiling applies mid-league too.
      await requireEntrantRoom(tx, tournamentId!, adds);
      // Approve their entry (re-using an earlier one: one entry per player).
      if (a)
        await tx`update application set status='approved',deleted_at=null,verified_at=now(),revision=revision+1 where id=${a.id}`;
      else
        await tx`insert into application(tournament_id,player_id,status,verified_at) values(${tournamentId},${p.id},'approved',now())`;
      return { id: p.id as string, name: p.gaming_name as string };
    };
    const midLeague = () => {
      requireMainAdmin("change players after fixtures exist");
      if (T.status !== "league")
        throw new HttpError(
          409,
          "Players can only change mid-league while the league is running.",
        );
    };
    /** Withdraws an entry: kept for the record, no longer in the tournament. */
    const withdraw = (applicationId: string) =>
      tx`update application set deleted_at=now(),status='withdrawn',revision=revision+1 where id=${applicationId}`;

    if (c.action === "create") {
      const { format, knockout } = storedFormat(c.format);
      const competition = c.season ? c.name : null;
      await seasonFree(competition, c.season, null);
      const id = slugFor(c.season ? `${c.name} s${c.season}` : c.name);
      await tx`insert into tournament(id,name,competition,season,published,format,knockout,qualifiers,legs,status)
        values(${id},${c.name},${competition},${c.season},${c.published},${format},${knockout},${knockout ? 4 : 8},1,'draft')`;
      const label = tournamentLabel({
        name: c.name,
        competition,
        season: c.season,
      });
      summary = `Created tournament (${FORMAT_LABEL[c.format]})`;
      await log(
        tx,
        user,
        c.action,
        id,
        id,
        summary,
        label,
        {},
        {
          id,
          name: auditText(c.name),
          season: c.season,
          format: c.format,
          published: c.published,
        },
      );
      return { ok: true, id };
    } else if (c.action === "rerun") {
      if (T.status !== "completed")
        throw new HttpError(
          409,
          "Finish this tournament before running it again.",
        );
      if (!T.competition && c.season < 2)
        throw new HttpError(
          400,
          "This cup becomes Season 1, so the next one starts at Season 2.",
        );
      if (!T.competition) {
        await seasonFree(c.name, c.season - 1, T.id);
        await tx`update tournament set competition=${c.name},season=${c.season - 1},name=${c.name},revision=revision+1 where id=${tournamentId}`;
      } else if (T.competition !== c.name) {
        await seasonFree(c.name, T.season, T.id);
        await tx`update tournament set competition=${c.name},name=${c.name},revision=revision+1 where id=${tournamentId}`;
      }
      await seasonFree(c.name, c.season, null);
      const id = slugFor(`${c.name} s${c.season}`);
      await tx`insert into tournament(id,name,competition,season,published,format,knockout,qualifiers,legs,opponents,entry_fee,prize,description,status)
        values(${id},${c.name},${c.name},${c.season},${c.published},${T.format},${T.knockout},${T.qualifiers},${T.legs},${T.opponents},${T.entry_fee},${T.prize},${T.description},'draft')`;
      const label = tournamentLabel({
        name: c.name,
        competition: c.name,
        season: c.season,
      });
      summary = "Set up next season";
      affected = label;
      after = { id, season: c.season };
      await log(
        tx,
        user,
        "create",
        id,
        id,
        `Created as the next season of ${tournamentLabel(T as never)}`,
        label,
        {},
        after,
      );
      result = { ok: true, id };
    } else if (c.action === "podium") {
      if (!["knockout", "completed"].includes(T.status))
        throw new HttpError(
          409,
          "Final positions are recorded once the league or knockout is over.",
        );
      // Saved during the knockout, a podium is a draft: nothing public shows it
      // until the tournament is completed. A finished one must stay complete.
      const { overridden } = await checkPodium(
        c.places,
        c.override,
        c.reason,
        T.status === "completed",
      );
      before = {
        places: (
          await tx`select place,player_id from podium where tournament_id=${tournamentId} order by place`
        ).map((r) => r.player_id),
      };
      await tx`delete from podium where tournament_id=${tournamentId}`;
      for (let i = 0; i < 3; i++)
        if (c.places[i])
          await tx`insert into podium(tournament_id,place,player_id) values(${tournamentId},${i + 1},${c.places[i]})`;
      const n = await Promise.all(c.places.map((p) => (p ? names([p]) : "—")));
      affected = `1st ${n[0]} · 2nd ${n[1]} · 3rd ${n[2]}`;
      after = {
        places: c.places,
        ...(overridden ? { override: true, reason: c.reason } : {}),
      };
      summary = overridden
        ? "Saved final positions (main-admin override)"
        : "Saved final positions";
    } else if (c.action === "delete_tournament") {
      if (user.role !== "admin")
        throw new HttpError(403, "Only admins can delete a tournament.");
      const label = tournamentLabel(T as never);
      if (
        ![T.name, label].some(
          (n: string) => n.toLowerCase() === c.confirm.toLowerCase(),
        )
      )
        throw new HttpError(
          400,
          "Type the tournament name exactly to confirm.",
        );
      await tx`update tournament set deleted_at=now(),revision=revision+1 where id=${tournamentId}`;
      summary = "Deleted tournament";
      affected = label;
      before = { status: T.status };
      after = { deleted: true };
    } else if (c.action === "restore_tournament") {
      if (user.role !== "admin")
        throw new HttpError(403, "Only admins can restore a tournament.");
      await seasonFree(T.competition, T.season, T.id);
      await tx`update tournament set deleted_at=null,revision=revision+1 where id=${tournamentId}`;
      summary = "Restored tournament";
      affected = tournamentLabel(T as never);
      after = { deleted: false };
    } else if (c.action === "remove_photo") {
      await tx`delete from tournament_photo where tournament_id=${tournamentId}`;
      summary = "Removed champion photo";
    } else if (c.action === "configure") {
      if (T.revision !== c.revision)
        throw new HttpError(
          409,
          "Someone else changed this tournament. Refresh and try again.",
        );
      const { format, knockout } = storedFormat(c.format);
      const competition = c.season ? c.name : null;
      await seasonFree(competition, c.season, T.id);
      const structural =
        format !== T.format ||
        knockout !== T.knockout ||
        c.legs !== T.legs ||
        (c.perPlayer ?? null) !== (T.opponents ?? null) ||
        c.qualifiers !== T.qualifiers;
      // Name, season, publishing, dates, fee, prize and description stay
      // editable in every status. The format only before any fixture exists.
      const [{ n: fixtureCount }] = await tx<
        { n: number }[]
      >`select count(*)::int as n from fixture where tournament_id=${tournamentId}`;
      if (structural && (!fieldOpen || fixtureCount > 0))
        throw new HttpError(
          409,
          "Format settings are locked once fixtures exist. Reset fixtures to change them.",
        );
      // The registration deadline is a registration setting: fixed once live.
      const minute = (v: unknown) =>
        v ? Math.floor(new Date(v as string).getTime() / 60_000) : null;
      if (
        !fieldOpen &&
        minute(c.registrationCloses) !== minute(T.registration_closes)
      )
        throw new HttpError(
          409,
          "Registration settings are locked once the tournament is live.",
        );
      before = {
        name: auditText(tournamentLabel(T as never)),
        published: T.published,
        format: T.format,
        knockout: T.knockout,
        qualifiers: T.qualifiers,
        legs: T.legs,
        perPlayer: T.opponents,
      };
      [after] =
        await tx`update tournament set name=${c.name},competition=${competition},season=${c.season},published=${c.published},format=${format},knockout=${knockout},qualifiers=${c.qualifiers},legs=${c.legs},opponents=${c.perPlayer},
          starts_on=${c.startsOn},registration_closes=${c.registrationCloses},entry_fee=${c.entryFee},prize=${c.prize},description=${c.description},revision=revision+1
          where id=${tournamentId} returning name,published,format,knockout,qualifiers,legs,opponents as "perPlayer"`;
      after.name = auditText(
        tournamentLabel({ name: c.name, competition, season: c.season }),
      );
      summary =
        T.published !== c.published
          ? c.published
            ? "Published on website"
            : "Hidden from website"
          : "Updated tournament settings";
    } else if (c.action === "registration") {
      if (!fieldOpen)
        throw new HttpError(
          409,
          "Registration can't change after fixtures exist.",
        );
      const status = c.open ? "open" : "locked";
      // Players can only register on the website, so opening registration publishes it.
      await tx`update tournament set status=${status},published=published or ${c.open},revision=revision+1 where id=${tournamentId}`;
      before = { status: T.status };
      after = { status };
      summary = c.open ? "Opened registration" : "Closed registration";
    } else if (c.action === "review") {
      // Also enforced here, because run() is exported and called directly.
      requireRegistrationReviewer(user);
      if (!fieldOpen)
        throw new HttpError(
          409,
          "Players are locked once fixtures exist. Reset fixtures first.",
        );
      if (c.status === "approved" && !c.verified)
        throw new HttpError(
          400,
          "Confirm you verified these players on WhatsApp first.",
        );
      // Lock and check every entry first, then confirm the reviewer, then write.
      // One locking read for the whole batch, always in id order (so two
      // overlapping batches can't deadlock), and one write.
      const ids = c.items.map((item) => item.id);
      const rows = await tx<
        { id: string; player_id: string; status: string; revision: number }[]
      >`select id,player_id,status,revision from application
        where id = any(${ids}) and tournament_id=${tournamentId} and deleted_at is null
        order by id for update`;
      const byId = new Map(rows.map((a) => [a.id, a]));
      const retired = new Set(
        c.status === "approved" && rows.length
          ? (
              await tx<{ id: string }[]>`select id from player
                where id = any(${rows.map((a) => a.player_id)}) and deleted_at is not null`
            ).map((p) => p.id)
          : [],
      );
      const changed: string[] = [];
      const seen = new Set<string>();
      let newlyApproved = 0;
      for (const item of c.items) {
        const a = byId.get(item.id);
        // A repeated entry fails like a changed one, as it always has.
        if (!a || a.revision !== item.revision || seen.has(a.id))
          throw new HttpError(
            409,
            "A player changed meanwhile. Refresh and try again.",
          );
        if (c.status === "approved") {
          if (retired.has(a.player_id))
            throw new HttpError(409, "A removed player record can't be approved.");
          if (a.status !== "approved") newlyApproved++;
        }
        seen.add(a.id);
        changed.push(a.player_id);
      }
      // The fixture generator's ceiling, checked before anything is written.
      await requireEntrantRoom(tx, tournamentId!, newlyApproved);
      recheckRegistrationReviewer(user);
      await tx`update application set status=${c.status},verified_at=${c.status === "approved" ? new Date() : null},revision=revision+1
        where id = any(${ids})`;
      affected = await names(changed);
      summary = {
        approved: "Approved",
        rejected: "Rejected",
        pending: "Moved back to pending",
      }[c.status];
      after = {
        status: c.status,
        players: changed,
        verified: c.status === "approved" ? c.verified : undefined,
        reason: c.reason,
      };
    } else if (c.action === "remove") {
      if (!fieldOpen)
        throw new HttpError(
          409,
          "Players can't be removed once fixtures exist. Reset fixtures first.",
        );
      const [a] =
        await tx`select * from application where id=${c.id} and tournament_id=${tournamentId} and deleted_at is null for update`;
      if (!a || a.revision !== c.revision)
        throw new HttpError(409, "This player changed. Refresh and try again.");
      await tx`update application set deleted_at=now(),status='withdrawn',revision=revision+1 where id=${c.id}`;
      affected = await names([a.player_id]);
      before = { status: a.status };
      after = { status: "removed" };
      summary = "Removed player from tournament";
    } else if (c.action === "generate") {
      if (T.format !== "league")
        throw new HttpError(
          409,
          "Knockout-only tournaments are played in the eFootball app; there are no league fixtures.",
        );
      if (T.status !== "locked")
        throw new HttpError(
          409,
          "Close registration before generating fixtures.",
        );
      const players = await approved();
      if (players.length < 2)
        throw new HttpError(409, "Approve at least two players first.");
      if (T.knockout && T.qualifiers >= players.length)
        throw new HttpError(
          409,
          `Top ${T.qualifiers} needs more than ${T.qualifiers} approved players.`,
        );
      const order = c.shuffle ? shuffled(players) : players;
      let fixtures;
      try {
        fixtures = buildLeague(order, T.legs, T.opponents);
      } catch (error) {
        throw new HttpError(409, (error as Error).message);
      }
      await insertFixtures(
        tx,
        tournamentId!,
        fixtures.map((f) => ({
          round: f.round,
          slot: Number(f.id.split("-").at(-1)),
          home: f.home,
          away: f.away,
        })),
      );
      await tx`update tournament set status='league',revision=revision+1 where id=${tournamentId}`;
      summary = `Generated ${fixtures.length} league fixtures${c.shuffle ? " (random draw)" : ""}`;
      after = {
        fixtures: fixtures.length,
        legs: T.legs,
        perPlayer: T.opponents,
      };
    } else if (c.action === "reset") {
      if (T.status !== "league")
        throw new HttpError(409, "There are no fixtures to reset.");
      const [scored] =
        await tx`select count(*)::int as n from fixture where tournament_id=${tournamentId} and home_score is not null`;
      if (scored.n > 0)
        throw new HttpError(
          409,
          "Scores are already recorded, so fixtures can no longer be reset.",
        );
      await tx`delete from fixture where tournament_id=${tournamentId}`;
      await tx`update tournament set status='locked',revision=revision+1 where id=${tournamentId}`;
      summary = "Reset fixtures";
    } else if (c.action === "score") {
      const [f] =
        await tx`select * from fixture where id=${c.id} and tournament_id=${tournamentId} for update`;
      if (!f || f.revision !== c.revision)
        throw new HttpError(409, "This match changed. Refresh and try again.");
      if (T.status !== "league")
        throw new HttpError(
          409,
          "League scores are frozen after the league ends.",
        );
      before = { home: f.home_score, away: f.away_score };
      await tx`update fixture set home_score=${c.homeScore},away_score=${c.awayScore},revision=revision+1 where id=${c.id}`;
      after = { home: c.homeScore, away: c.awayScore };
      const [h, a] = await Promise.all([names([f.home]), names([f.away])]);
      affected = `${h} ${c.homeScore}–${c.awayScore} ${a}`;
      summary = f.home_score === null ? "Entered score" : "Corrected score";
    } else if (c.action === "qualify") {
      if (T.format !== "league" || !T.knockout || T.status !== "league")
        throw new HttpError(
          409,
          "Qualifiers are confirmed after the league, when knockout is switched on.",
        );
      const league =
        await tx`select * from fixture where tournament_id=${tournamentId} and stage='league'`;
      if (league.some((f) => f.home_score === null))
        throw new HttpError(409, "Enter every league score first.");
      if (c.playoffWinners?.length && !c.evidence)
        throw new HttpError(400, "Note how the playoff was decided.");
      let top;
      try {
        top = qualifyTopN(
          await approved(),
          league.map((f) => ({
            home: f.home,
            away: f.away,
            homeScore: f.home_score,
            awayScore: f.away_score,
          })),
          T.qualifiers,
          c.playoffWinners,
        );
      } catch (error) {
        throw new HttpError(409, (error as Error).message);
      }
      for (let i = 0; i < top.length; i++)
        await tx`insert into qualification(tournament_id,player_id,rank) values(${tournamentId},${top[i].id},${i + 1})`;
      await tx`update tournament set status='knockout',revision=revision+1 where id=${tournamentId}`;
      affected = top.map((p) => p.name).join(", ");
      summary = `Confirmed Top ${T.qualifiers} for the knockout (eFootball app)`;
      after = {
        qualified: top.map((p) => p.id),
        ...(c.playoffWinners?.length
          ? { playoffWinners: c.playoffWinners }
          : {}),
        evidence: playoffText(c.evidence ?? null),
      };
    } else if (c.action === "start") {
      if (T.format !== "knockout" || T.status !== "locked")
        throw new HttpError(
          409,
          "Close registration first. This is for knockout-only tournaments.",
        );
      await tx`update tournament set status='knockout',revision=revision+1 where id=${tournamentId}`;
      summary = "Started knockout (eFootball app)";
    } else if (c.action === "complete") {
      if (T.status === "league") {
        if (T.knockout)
          throw new HttpError(409, "Confirm the qualifiers first.");
        const [open] =
          await tx`select count(*)::int as n from fixture where tournament_id=${tournamentId} and home_score is null`;
        if (open.n > 0)
          throw new HttpError(
            409,
            "Enter every score before finishing the league.",
          );
      } else if (T.status !== "knockout")
        throw new HttpError(409, "Nothing to finish yet.");
      if (!(T.format === "league" && !T.knockout)) {
        // Knockout formats: 1st, 2nd and 3rd are recorded first (C3). Fewer
        // only when fewer players took part.
        const required = Math.min(3, (await approved()).length);
        const saved = (
          await tx`select place from podium where tournament_id=${tournamentId}`
        ).map((r) => r.place as number);
        if ([1, 2, 3].slice(0, required).some((p) => !saved.includes(p)))
          throw new HttpError(
            409,
            "Record 1st, 2nd and 3rd in Standings & Podium before marking the tournament completed.",
          );
      }
      await tx`update tournament set status='completed',revision=revision+1 where id=${tournamentId}`;
      summary = "Marked tournament completed";
      // League only: the final table is only a PROPOSAL. Official placements
      // need the organizer's explicit confirmation (XG-009).
      if (T.format === "league" && !T.knockout) {
        const confirmed = c.podium;
        if (!confirmed || !confirmed[0])
          throw new HttpError(
            400,
            "Confirm the final positions (1st, 2nd, 3rd) to finish the league.",
          );
        const { proposed, overridden } = await checkPodium(
          confirmed,
          c.override,
          c.reason,
          true,
        );
        await tx`delete from podium where tournament_id=${tournamentId}`;
        for (let i = 0; i < 3; i++)
          if (confirmed[i])
            await tx`insert into podium(tournament_id,place,player_id) values(${tournamentId},${i + 1},${confirmed[i]})`;
        const n = await Promise.all(
          confirmed.map((p) => (p ? names([p]) : "—")),
        );
        summary = "Finished league and confirmed final positions";
        affected = n.map((x, i) => `${i + 1}. ${x}`).join(" · ");
        after = {
          confirmed,
          proposed,
          sameAsTable: proposed!.every((p, i) => p === (confirmed[i] ?? null)),
          ...(overridden ? { override: true, reason: c.reason } : {}),
        };
        if (overridden)
          summary =
            "Finished league and confirmed final positions (main-admin override of the table order)";
      }
    } else if (c.action === "step_back") {
      requireMainAdmin("step a tournament back a stage");
      if (T.status !== c.from)
        throw new HttpError(
          409,
          "This tournament moved on meanwhile. Refresh and try again.",
        );
      const leagueOnly = T.format === "league" && !T.knockout;
      const podiumNow = (
        await tx`select place,player_id from podium where tournament_id=${tournamentId} order by place`
      ).map((r) => ({ place: r.place, player: r.player_id }));
      let to: "knockout" | "league";
      if (c.from === "completed") {
        // Public trophies hide again at once: every public reader needs 'completed'.
        to = leagueOnly ? "league" : "knockout";
        if (leagueOnly) {
          // League only: positions are confirmed again when the league is
          // finished again. The old ones stay in this audit row.
          before = { status: T.status, podium: podiumNow };
          await tx`delete from podium where tournament_id=${tournamentId}`;
        } else before = { status: T.status };
      } else {
        if (!(T.format === "league" && T.knockout))
          throw new HttpError(
            409,
            "Only a League + Knockout tournament can step back from the knockout to the league.",
          );
        to = "league";
        // The Top N and any draft podium were built on the old table: both are
        // cleared (kept in this audit row) and confirmed again later.
        const qualifiedNow = (
          await tx`select player_id from qualification where tournament_id=${tournamentId} order by rank`
        ).map((r) => r.player_id);
        // Matchups were drawn from that Top N: cleared too (kept in this row).
        const matchupsNow =
          await tx`select stage_label,player1_id,player2_id,approval_status from knockout_matchups
            where tournament_id=${tournamentId} order by sort_order,created_at`;
        before = {
          status: T.status,
          qualified: qualifiedNow,
          podium: podiumNow,
          matchups: matchupsNow,
        };
        await tx`delete from knockout_matchups where tournament_id=${tournamentId}`;
        await tx`delete from qualification where tournament_id=${tournamentId}`;
        await tx`delete from podium where tournament_id=${tournamentId}`;
      }
      await tx`update tournament set status=${to},revision=revision+1 where id=${tournamentId}`;
      const label = { completed: "Completed", knockout: "Knockout", league: "League" };
      summary = `Stepped back: ${label[c.from]} → ${label[to]}`;
      after = { status: to, reason: c.reason };
    } else if (c.action === "roster_add") {
      midLeague();
      if (T.opponents !== null)
        throw new HttpError(
          409,
          "This league uses a fixed number of matches per player, so a late entry can't get a fair schedule. Use Swap / Replace player instead.",
        );
      const field = (await approved()).map((p) => p.id);
      const existing =
        await tx`select round,slot,home,away from fixture where tournament_id=${tournamentId} and stage='league'`;
      const p = await incoming(c.playerId, c.code);
      const added = lateEntryFixtures(
        p.id,
        field,
        existing.map((f) => ({
          round: f.round,
          slot: f.slot,
          home: f.home,
          away: f.away,
        })),
        T.legs,
      );
      await insertFixtures(tx, tournamentId!, added);
      affected = p.name;
      summary = `Added player mid-league (${added.length} new fixtures)`;
      after = { player: p.id, fixtures: added.length, reason: c.reason };
    } else if (c.action === "roster_remove") {
      midLeague();
      const a = await activeEntry(c.playerId);
      const scored = await scoredFor(c.playerId);
      if (scored > 0)
        throw new HttpError(
          409,
          `${a.gaming_name} already has ${scored} scored ${scored === 1 ? "match" : "matches"}. Removing them would rewrite results, so use Swap / Replace player instead.`,
        );
      const left = (await approved()).length - 1;
      if (left < 2)
        throw new HttpError(409, "A league needs at least two players.");
      if (T.knockout && T.qualifiers >= left)
        throw new HttpError(
          409,
          `Top ${T.qualifiers} needs more than ${T.qualifiers} players, so nobody else can leave. Use Swap / Replace player instead.`,
        );
      // Same transaction: the entry and every one of their (unplayed) fixtures
      // go together, so no fixture ever points at a non-player.
      const gone =
        await tx`delete from fixture where tournament_id=${tournamentId} and (home=${c.playerId} or away=${c.playerId}) returning id`;
      await withdraw(a.id);
      affected = a.gaming_name;
      summary = `Removed player mid-league (${gone.length} unplayed fixtures deleted)`;
      before = { status: "approved", fixtures: gone.length };
      after = { status: "removed", reason: c.reason };
    } else if (c.action === "roster_swap") {
      midLeague();
      const a = await activeEntry(c.out);
      const scored = await scoredFor(c.out);
      // Never the player leaving: they are still approved here, so refused.
      // Net zero: the player leaving is withdrawn below, so a full field can swap.
      const p = await incoming(c.playerId, c.code, 0);
      // The newcomer takes over the whole slot: every fixture of the player
      // leaving, played or not. Results stay attached to the slot, so the
      // table, the Top N and every fixture keep pointing at approved players.
      const home =
        await tx`update fixture set home=${p.id},revision=revision+1 where tournament_id=${tournamentId} and home=${c.out} returning id`;
      const away =
        await tx`update fixture set away=${p.id},revision=revision+1 where tournament_id=${tournamentId} and away=${c.out} returning id`;
      await withdraw(a.id);
      affected = `${a.gaming_name} → ${p.name}`;
      summary = "Replaced player mid-league (slot transferred)";
      before = { player: c.out };
      after = {
        player: p.id,
        fixtures: home.length + away.length,
        scoredTransferred: scored,
        reason: c.reason,
      };
    } else if (
      c.action === "matchup_save" ||
      c.action === "matchup_delete" ||
      c.action === "matchup_review"
    ) {
      // Who meets whom in the eFootball-app knockout. The public sees only
      // 'published' and 'pending_delete' rows, and only a main admin ever
      // creates or keeps one of those: a coordinator's change waits for approval.
      const main = canReviewRegistration(user);
      if (!(T.format === "knockout" || T.knockout))
        throw new HttpError(
          409,
          "Knockout matchups are only for tournaments with a knockout.",
        );
      if (T.status === "completed") {
        if (!main)
          throw new HttpError(
            403,
            "Only main admins can change the matchups of a finished tournament.",
          );
        if (c.action !== "matchup_review" && !c.reason)
          throw new HttpError(
            400,
            "Give a reason: this changes a finished tournament's record.",
          );
      } else if (T.status !== "knockout")
        throw new HttpError(
          409,
          "Knockout matchups are set once the knockout has started.",
        );
      const lockRow = async (id: string) => {
        const [m] =
          await tx`select * from knockout_matchups where id=${id} and tournament_id=${tournamentId} for update`;
        if (!m)
          throw new HttpError(
            404,
            "This matchup changed or was removed. Refresh and try again.",
          );
        return m;
      };
      const nameOf = async (id: string) =>
        ((await tx`select gaming_name from player where id=${id}`)[0]
          ?.gaming_name as string) ?? "Player";
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const describe = async (m: Record<string, any>) =>
        `${m.stage_label}: ${await nameOf(m.player1_id)} vs ${await nameOf(m.player2_id)}`;
      const shape = (m: Record<string, unknown>) => ({
        stage: m.stage_label,
        player1: m.player1_id,
        player2: m.player2_id,
        status: m.approval_status,
      });

      if (c.action === "matchup_save") {
        if (c.player1 === c.player2)
          throw new HttpError(400, "Choose two different players.");
        const leagueKnockout = T.format === "league" && T.knockout;
        const pool = leagueKnockout
          ? (
              await tx`select player_id from qualification where tournament_id=${tournamentId}`
            ).map((r) => r.player_id as string)
          : (await approved()).map((p) => p.id);
        if (![c.player1, c.player2].every((p) => pool.includes(p)))
          throw new HttpError(
            400,
            leagueKnockout
              ? `Choose players from the Top ${T.qualifiers} qualifiers.`
              : "Choose approved players in this tournament.",
          );
        let row;
        if (c.id) {
          const m = await lockRow(c.id);
          if (
            !main &&
            (m.approval_status !== "pending_publish" || m.created_by !== user.id)
          )
            throw new HttpError(
              403,
              "Coordinators can only change their own pending proposals. To change a published matchup, request its removal and propose a new one.",
            );
          before = shape(m);
          [row] = main
            ? await tx`update knockout_matchups set stage_label=${c.stageLabel},player1_id=${c.player1},player2_id=${c.player2},
                sort_order=${c.sortOrder ?? m.sort_order},approval_status='published',approved_by=${user.id},updated_at=now()
                where id=${m.id} returning *`
            : await tx`update knockout_matchups set stage_label=${c.stageLabel},player1_id=${c.player1},player2_id=${c.player2},
                sort_order=${c.sortOrder ?? m.sort_order},updated_at=now() where id=${m.id} returning *`;
          summary = !main
            ? "Edited proposed knockout matchup (awaiting main-admin approval)"
            : m.approval_status === "pending_publish"
              ? "Edited and published knockout matchup"
              : "Edited knockout matchup";
        } else {
          const [{ n }] = await tx<
            { n: number }[]
          >`select count(*)::int as n from knockout_matchups where tournament_id=${tournamentId}`;
          [row] =
            await tx`insert into knockout_matchups(tournament_id,stage_label,player1_id,player2_id,sort_order,approval_status,created_by,approved_by)
              values(${tournamentId},${c.stageLabel},${c.player1},${c.player2},${c.sortOrder ?? n},
                ${main ? "published" : "pending_publish"},${user.id},${main ? user.id : null}) returning *`;
          summary = main
            ? "Published knockout matchup"
            : "Proposed knockout matchup (awaiting main-admin approval)";
        }
        affected = await describe(row);
        after = { ...shape(row), ...(c.reason ? { reason: c.reason } : {}) };
        result = { ok: true, id: row.id, status: row.approval_status };
      } else if (c.action === "matchup_delete") {
        const m = await lockRow(c.id);
        before = shape(m);
        affected = await describe(m);
        if (main) {
          await tx`delete from knockout_matchups where id=${m.id}`;
          summary = "Deleted knockout matchup";
          after = { deleted: true, ...(c.reason ? { reason: c.reason } : {}) };
        } else if (m.approval_status === "pending_publish") {
          if (m.created_by !== user.id)
            throw new HttpError(
              403,
              "Coordinators can only withdraw their own pending proposals.",
            );
          await tx`delete from knockout_matchups where id=${m.id}`;
          summary = "Withdrew proposed knockout matchup";
          after = { deleted: true };
        } else if (m.approval_status === "published") {
          // Stays on the website until a main admin approves the removal.
          await tx`update knockout_matchups set approval_status='pending_delete',updated_at=now() where id=${m.id}`;
          summary =
            "Requested removal of knockout matchup (stays public until a main admin approves)";
          after = { status: "pending_delete" };
        } else
          throw new HttpError(
            409,
            "Removal of this matchup is already waiting for a main admin.",
          );
      } else {
        requireMainAdmin("approve or reject knockout matchups");
        const m = await lockRow(c.id);
        before = shape(m);
        affected = await describe(m);
        const approve = c.decision === "approve";
        if (m.approval_status === "pending_publish") {
          if (approve)
            await tx`update knockout_matchups set approval_status='published',approved_by=${user.id},updated_at=now() where id=${m.id}`;
          else await tx`delete from knockout_matchups where id=${m.id}`;
          summary = approve
            ? "Approved and published proposed knockout matchup"
            : "Rejected proposed knockout matchup";
        } else if (m.approval_status === "pending_delete") {
          if (approve)
            await tx`delete from knockout_matchups where id=${m.id}`;
          else
            await tx`update knockout_matchups set approval_status='published',updated_at=now() where id=${m.id}`;
          summary = approve
            ? "Approved removal of knockout matchup"
            : "Rejected removal request; knockout matchup stays published";
        } else
          throw new HttpError(
            409,
            "Nothing is waiting for approval on this matchup. Refresh and try again.",
          );
        after = { decision: c.decision };
      }
    } else if (c.action === "announce") {
      const [row] =
        await tx`insert into announcement(tournament_id,title,message,published) values(${tournamentId},${c.title},${c.message},true) returning id`;
      summary = "Published announcement";
      affected = c.title;
      after = { id: row.id };
    } else if (c.action === "coordinator") {
      if (adminIds().includes(c.discordId))
        throw new HttpError(400, "Main admins always keep full access.");
      const [old] =
        await tx`select operations,active from coordinator where discord_id=${c.discordId}`;
      before = old ?? {};
      await tx`insert into coordinator(discord_id,operations,tournaments,active) values(${c.discordId},${c.operations},${["*"]},${c.active})
        on conflict(discord_id) do update set operations=excluded.operations,tournaments=excluded.tournaments,active=excluded.active`;
      after = { operations: c.operations, active: c.active };
      summary = c.active
        ? "Saved coordinator access"
        : "Removed coordinator access";
      affected = c.discordId;
    }
    await log(
      tx,
      user,
      c.action,
      tournamentId ?? "*",
      tournamentId,
      summary,
      affected,
      before,
      after,
    );
    return result;
  });
}

/**
 * Rows per INSERT when writing fixtures: 6 parameters each, so 500 rows use
 * 3,000 of PostgreSQL's 65,535 bind parameters. A 128-player double round
 * robin (16,256 fixtures) is 33 statements instead of 16,256.
 */
export const FIXTURE_INSERT_CHUNK = 500;

/** League fixtures in the given order, as multi-row inserts inside the caller's transaction. */
export async function insertFixtures(
  tx: TransactionSql,
  tournamentId: string,
  rows: { round: number; slot: number; home: string | null; away: string | null }[],
) {
  for (let i = 0; i < rows.length; i += FIXTURE_INSERT_CHUNK) {
    const chunk = rows.slice(i, i + FIXTURE_INSERT_CHUNK).map((f) => ({
      tournament_id: tournamentId,
      stage: "league",
      round: f.round,
      slot: f.slot,
      home: f.home,
      away: f.away,
    }));
    await tx`insert into fixture ${tx(chunk, "tournament_id", "stage", "round", "slot", "home", "away")}`;
  }
}

async function log(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tx: any,
  user: Who,
  action: string,
  entity: string,
  tournament: string | null,
  summary: string,
  affected: string | null,
  before: unknown,
  after: unknown,
) {
  await tx`insert into audit_event(actor,actor_name,actor_role,action,entity,tournament_id,summary,affected,before_value,after_value)
    values(${user.id},${auditText(user.name ?? null)},${user.role},${action},${entity},${tournament},
      ${auditText(summary)},${action === "coordinator" ? affected : auditText(affected)},${tx.json(before)},${tx.json(after)})`;
}

/* ─────────────────────────── Champion photo ─────────────────────────── */

const MAX_PHOTO = 716_800;
/** Detects the real image type from its first bytes (never trusts the header). */
export function imageType(b: Uint8Array) {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47)
    return "image/png";
  if (
    String.fromCharCode(...b.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...b.slice(8, 12)) === "WEBP"
  )
    return "image/webp";
  return null;
}

/** Saves the champion photo (uploaded only with the player's consent). */
export async function savePhoto(request: Request) {
  if (!allowedOrigin(request.headers.get("origin")))
    throw new HttpError(403, "Invalid request origin.");
  const url = new URL(request.url);
  const t = tid.safeParse(url.searchParams.get("t"));
  if (!t.success) throw new HttpError(400, "Choose a tournament.");
  if (url.searchParams.get("consent") !== "yes")
    throw new HttpError(400, "Confirm the player agreed to the photo.");
  const user = await actor("tournaments", t.data);
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError(400, "Choose a photo.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_PHOTO) {
      await reader.cancel();
      throw new HttpError(413, "Photo is too large (700 KB max).");
    }
    chunks.push(value);
  }
  const data = Buffer.concat(chunks);
  const type = imageType(data);
  if (!type) throw new HttpError(415, "Use a JPEG, PNG or WebP photo.");
  const saved = await db().begin(async (tx) => {
    await boundTransaction(tx);
    const [row] =
      await tx`select status from tournament where id=${t.data} and deleted_at is null`;
    if (!row) throw new HttpError(404, "Tournament not found.");
    await tx`insert into tournament_photo(tournament_id,content_type,data) values(${t.data},${type},${data})
      on conflict(tournament_id) do update set content_type=excluded.content_type,data=excluded.data,updated_at=now()`;
    await log(
      tx,
      user,
      "photo",
      t.data,
      t.data,
      "Uploaded champion photo (player consent confirmed)",
      null,
      {},
      { bytes: data.length, type },
    );
    return { ok: true };
  });
  // The new photo's version reaches the Champions pages at once.
  invalidatePublicData();
  return saved;
}

export async function readPhoto(tournament: string) {
  if (!tid.safeParse(tournament).success) return null;
  await actor("workspace", tournament);
  const [row] = await db()<
    { content_type: string; data: Buffer }[]
  >`select content_type,data from tournament_photo where tournament_id=${tournament}`;
  return row ?? null;
}
