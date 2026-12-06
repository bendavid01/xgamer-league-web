import type { TransactionSql } from "postgres";
import { z } from "zod";
import type { Actor } from "./access";
import { actor, HttpError } from "./api";
import { auditRegistrationTeam, auditText } from "./audit-text";
import { codeNumber, playerCode } from "./codes";
import { lockNickname } from "./contact-lock";
import { db } from "./db";
import { tournamentLabel } from "./labels";
import {
  burnPasswordCheck,
  CODE_FAILURE_WINDOW_MINUTES,
  CODE_FAILURES_PER_ACCOUNT,
  CODE_FAILURES_PER_ADDRESS,
  CODE_HOURS,
  FAILURE_MEMORY_HOURS,
  generateOneTimeCode,
  hashPassword,
  LOCK_AFTER_FAILURES,
  LOCK_MINUTES,
  nicknameInput,
  oneTimeCodeHash,
  oneTimeCodeInput,
  passwordInput,
  playerSessionFrom,
  sessionSecret,
  sessionVersion,
  verifyPassword,
  verifySession,
  type CodePurpose,
  type PlayerSession,
} from "./player-auth";
import { nicknameTaken } from "./player-nickname";
import { decrypt } from "./private-data";
import {
  hitRateLimit,
  maybePruneRateLimits,
  peekRateLimit,
  rateKey,
} from "./rate-limit";
import { getProfile } from "./profile";
import { lockOpenRegistration, registrationInput } from "./registration";
import {
  recheckRegistrationReviewer,
  requireRegistrationReviewer,
} from "./registration-review";

/** Everything player sign-in needs. Without it the player endpoints answer 503. */
export function playerAuthConfigured(
  env: Record<string, string | undefined> = process.env,
) {
  try {
    sessionSecret(env);
  } catch {
    return false;
  }
  return (
    !!env.DATABASE_URL &&
    /^[a-f0-9]{64}$/i.test(env.PRIVATE_DATA_KEY ?? "") &&
    !!env.APP_ORIGIN
  );
}

export function requirePlayerAuthConfigured() {
  if (!playerAuthConfigured())
    throw new HttpError(503, "Player sign-in is not available yet.");
}

/**
 * Per-address limits, checked before anything about the XG ID is read, so
 * they answer the same whether or not the account exists. Sign-in and code
 * redemption count separately (F5): one can't use up the other's allowance.
 */
export const AUTH_ATTEMPTS_PER_WINDOW = 30;
/** Sign-in attempts from one address for one XG ID. */
export const LOGIN_ATTEMPTS_PER_ADDRESS_AND_ID = 15;
const AUTH_WINDOW_SECONDS = 15 * 60;
const TOO_MANY = "Too many attempts. Try again in 15 minutes.";

async function throttle(label: string, max: number) {
  const hits = await hitRateLimit(db(), rateKey(label), AUTH_WINDOW_SECONDS);
  await maybePruneRateLimits();
  if (hits > max) throw new HttpError(429, TOO_MANY);
}

/** Sign-in: per address, then per address and XG ID. */
async function checkLoginLimits(ip: string, xgNumber: number) {
  await throttle("player-auth-ip:" + ip, AUTH_ATTEMPTS_PER_WINDOW);
  await throttle(
    `player-login:${ip}:${xgNumber}`,
    LOGIN_ATTEMPTS_PER_ADDRESS_AND_ID,
  );
}

/** Code redemption: its own per-address bucket, never shared with sign-in. */
async function checkRedeemLimit(ip: string) {
  await throttle("player-redeem-ip:" + ip, AUTH_ATTEMPTS_PER_WINDOW);
}

const xgIdInput = z
  .string()
  .trim()
  .max(16)
  .transform(codeNumber)
  .pipe(z.number().int().positive());

export const loginInput = z.strictObject({
  xgId: xgIdInput,
  // Any length is checked (and fails); the policy applies when a password is set.
  password: z.string().min(1).max(256),
});

export const redeemInput = z.strictObject({
  xgId: xgIdInput,
  code: oneTimeCodeInput,
  newPassword: passwordInput,
  displayNickname: nicknameInput.optional(),
});

const WRONG_LOGIN = "That XG ID and password don't match.";
const WRONG_CODE = "That code is not valid for this XG ID, or it has expired.";
const LOCKED = `Too many attempts. Try again in ${LOCK_MINUTES} minutes.`;

type Attempt =
  | { ok: true; playerId: string; xgId: string; iat: number; sv: number }
  | { ok: false; locked: boolean };

/** A registered, active player by XG number, with their sign-in row locked (created if missing). */
async function lockAccount(tx: TransactionSql, publicNo: number) {
  const [player] = await tx<
    {
      id: string;
      public_no: number;
      gaming_name: string;
      display_nickname: string | null;
      nickname_locked: boolean;
    }[]
  >`select id,public_no,gaming_name,display_nickname,nickname_locked from player
    where public_no=${publicNo} and player_type='registered' and deleted_at is null for update`;
  if (!player) return null;
  await tx`insert into player_credential(player_id) values(${player.id}) on conflict(player_id) do nothing`;
  const [credential] = await tx<
    { password_hash: string | null; locked: boolean }[]
  >`select password_hash, coalesce(locked_until > now(), false) as locked
    from player_credential where player_id=${player.id} for update`;
  return { player, credential };
}

/**
 * One more wrong password; the fifth in a row locks the XG ID for LOCK_MINUTES
 * and restarts the count. Failures after FAILURE_MEMORY_HOURS without any
 * change to the row are forgotten, exactly like unknownLoginFailure's.
 */
async function recordFailure(tx: TransactionSql, playerId: string) {
  const [row] = await tx<{ locked: boolean }[]>`
    with next as (
      select player_id, case when updated_at < now() - make_interval(hours => ${FAILURE_MEMORY_HOURS})
        then 1 else failed_attempts + 1 end as n
      from player_credential where player_id=${playerId})
    update player_credential c set
      locked_until = case when next.n >= ${LOCK_AFTER_FAILURES}
        then now() + make_interval(mins => ${LOCK_MINUTES}) else c.locked_until end,
      failed_attempts = case when next.n >= ${LOCK_AFTER_FAILURES} then 0 else next.n end,
      updated_at = now()
    from next where c.player_id = next.player_id
    returning coalesce(c.locked_until > now(), false) as locked`;
  return { ok: false as const, locked: row.locked };
}

/**
 * Unknown XG IDs (never issued, guests, removed players) keep the same count
 * as real accounts, in rate_limit: five wrong passwords in a row lock the
 * number for LOCK_MINUTES and failures are forgotten after
 * FAILURE_MEMORY_HOURS. So sign-in answers 401 or 429 identically whether or
 * not an account exists (F5). Nothing is created in player tables.
 */
const unknownLoginKey = (xgNumber: number) =>
  rateKey("player-login-unknown:" + xgNumber);

async function unknownLoginLocked(xgNumber: number) {
  const [row] = await db()<{ locked: boolean }[]>`
    select hits >= ${LOCK_AFTER_FAILURES} as locked from rate_limit
    where key=${unknownLoginKey(xgNumber)} and expires_at >= now()`;
  return row?.locked ?? false;
}

async function unknownLoginFailure(xgNumber: number) {
  // LOCK_AFTER_FAILURES is above 1, so a first failure never locks.
  const [row] = await db()<{ locked: boolean }[]>`
    insert into rate_limit(key,hits,expires_at)
      values(${unknownLoginKey(xgNumber)},1,now() + make_interval(hours => ${FAILURE_MEMORY_HOURS}))
    on conflict(key) do update set
      hits = case when rate_limit.expires_at < now() then 1 else rate_limit.hits + 1 end,
      expires_at = case
        when (case when rate_limit.expires_at < now() then 1 else rate_limit.hits + 1 end)
          >= ${LOCK_AFTER_FAILURES} then now() + make_interval(mins => ${LOCK_MINUTES})
        else now() + make_interval(hours => ${FAILURE_MEMORY_HOURS}) end
    returning hits >= ${LOCK_AFTER_FAILURES} as locked`;
  return { ok: false as const, locked: row.locked };
}

/**
 * Sessions carry whole seconds (iat), and playerForSession accepts a session
 * only when floor(password_changed_at) <= iat. So that no session issued
 * before a password change can survive it, even one issued earlier in the
 * same second (F3), a change is stamped at the next whole second after both
 * now and the previous change, and the session it issues carries that second.
 * Sign-ins afterwards carry at least that second (signInSecond). Sessions
 * issued before this rule keep working: the check itself is unchanged.
 *
 * The same update raises session_version (016), which on its own ends every
 * earlier session, copies included. The timestamp rule stays as a second
 * guard. The new session carries the new version.
 */
async function setPassword(
  tx: TransactionSql,
  playerId: string,
  passwordHash: string,
) {
  const [row] = await tx<{ iat: number; sv: number }[]>`
    update player_credential set password_hash=${passwordHash},
      password_changed_at=to_timestamp(greatest(
        floor(extract(epoch from now())),
        coalesce(floor(extract(epoch from password_changed_at)), 0)) + 1),
      session_version=session_version + 1,
      failed_attempts=0,locked_until=null,last_login_at=now(),updated_at=now()
    where player_id=${playerId}
    returning floor(extract(epoch from password_changed_at))::bigint::int as iat,
      session_version as sv`;
  return row;
}

/**
 * A successful sign-in: the count resets, the session is never older than the
 * password, and it carries the current session version.
 */
async function signInSecond(tx: TransactionSql, playerId: string) {
  const [row] = await tx<{ iat: number; sv: number }[]>`
    update player_credential set failed_attempts=0,locked_until=null,
      last_login_at=now(),updated_at=now()
    where player_id=${playerId}
    returning greatest(floor(extract(epoch from now())),
      floor(extract(epoch from password_changed_at)))::bigint::int as iat,
      session_version as sv`;
  return row;
}

/** The player's unused, unrevoked, unexpired code matching what they typed, locked. */
async function liveCode(tx: TransactionSql, playerId: string, typed: string) {
  const hashes = (["claim", "reset"] as const).map((purpose) =>
    oneTimeCodeHash(playerId, purpose, typed),
  );
  const [code] = await tx<{ id: string; purpose: CodePurpose }[]>`
    select id,purpose from player_one_time_code
    where player_id=${playerId} and used_at is null and revoked_at is null
      and expires_at > now() and code_hash = any(${hashes})
    for update`;
  return code ?? null;
}

function attemptResult(result: Attempt, wrong: string) {
  if (result.ok) return result;
  throw new HttpError(
    result.locked ? 429 : 401,
    result.locked ? LOCKED : wrong,
  );
}

/**
 * XG ID + password. Failures are counted and committed even though the request
 * fails, which is why the transaction returns a result instead of throwing.
 *
 * scrypt (about 16 MiB and tens of milliseconds) never runs inside a
 * transaction or while a row is locked: the account is read first, the
 * password checked with no transaction open, and only then is the outcome
 * written in a short transaction that re-checks the account under its lock.
 */
export async function login(input: z.infer<typeof loginInput>, ip: string) {
  requirePlayerAuthConfigured();
  await checkLoginLimits(ip, input.xgId);
  const [account] = await db()<
    { id: string; password_hash: string | null; locked: boolean }[]
  >`select p.id,c.password_hash,coalesce(c.locked_until > now(), false) as locked
    from player p left join player_credential c on c.player_id=p.id
    where p.public_no=${input.xgId} and p.player_type='registered' and p.deleted_at is null`;
  // Unknown IDs and guests take as long as a real check, create nothing in
  // the player tables, and lock after the same number of failures.
  if (!account) {
    if (await unknownLoginLocked(input.xgId))
      return attemptResult({ ok: false, locked: true }, WRONG_LOGIN);
    await burnPasswordCheck(input.password);
    return attemptResult(await unknownLoginFailure(input.xgId), WRONG_LOGIN);
  }
  // A locked XG ID is refused before any hashing.
  if (account.locked)
    return attemptResult({ ok: false, locked: true }, WRONG_LOGIN);
  const matches = await verifyPassword(input.password, account.password_hash);
  const result = await db().begin(async (tx): Promise<Attempt> => {
    const current = await lockAccount(tx, input.xgId);
    if (!current || current.player.id !== account.id)
      return { ok: false, locked: false };
    const { player, credential } = current;
    if (credential.locked) return { ok: false, locked: true };
    if (!matches) return recordFailure(tx, player.id);
    // The password changed while it was being checked (a reset in between):
    // the old one proves nothing now.
    if (credential.password_hash !== account.password_hash)
      return { ok: false, locked: false };
    const { iat, sv } = await signInSecond(tx, player.id);
    return {
      ok: true,
      playerId: player.id,
      xgId: playerCode(player.public_no),
      iat,
      sv,
    };
  });
  return attemptResult(result, WRONG_LOGIN);
}

/**
 * Wrong codes, counted per address and XG ID and per XG ID from all
 * addresses, whether or not the XG ID exists. Separate from the sign-in lock
 * (F5): wrong passwords never block redemption, and wrong codes never lock
 * sign-in. The per-account ceiling caps guessing spread over many addresses.
 */
const codeFailureKeys = (ip: string, xgNumber: number) => [
  {
    key: rateKey(`player-redeem-code:${ip}:${xgNumber}`),
    max: CODE_FAILURES_PER_ADDRESS,
  },
  { key: rateKey(`player-redeem-code:${xgNumber}`), max: CODE_FAILURES_PER_ACCOUNT },
];

async function codeAttemptsBlocked(ip: string, xgNumber: number) {
  for (const { key, max } of codeFailureKeys(ip, xgNumber))
    if ((await peekRateLimit(db(), key)) >= max) return true;
  return false;
}

/** One more wrong code; locked once either counter reaches its limit. */
async function recordCodeFailure(ip: string, xgNumber: number) {
  let locked = false;
  for (const { key, max } of codeFailureKeys(ip, xgNumber))
    if (
      (await hitRateLimit(db(), key, CODE_FAILURE_WINDOW_MINUTES * 60)) >= max
    )
      locked = true;
  return { ok: false as const, locked };
}

/**
 * Redeems an organizer's claim or reset code: sets the password, and on a claim
 * the nickname (once). Wrong codes count toward the redemption limits only;
 * the sign-in lock is neither read nor raised here (F5), and success lifts it.
 *
 * The cheap checks come first (F3): the XG ID, the limits and the code are
 * checked, and a wrong code recorded, before the new password is hashed. The
 * hash is computed with no transaction open; the write then re-checks the same
 * code under the account lock.
 */
export async function redeemOneTimeCode(
  input: z.infer<typeof redeemInput>,
  ip: string,
) {
  requirePlayerAuthConfigured();
  await checkRedeemLimit(ip);
  if (await codeAttemptsBlocked(ip, input.xgId))
    return attemptResult({ ok: false, locked: true }, WRONG_CODE);
  const check = await db().begin(
    async (tx): Promise<{ wrong: true } | { playerId: string; codeId: string }> => {
      const account = await lockAccount(tx, input.xgId);
      if (!account) return { wrong: true };
      const code = await liveCode(tx, account.player.id, input.code);
      if (!code) return { wrong: true };
      return { playerId: account.player.id, codeId: code.id };
    },
  );
  if ("wrong" in check)
    return attemptResult(await recordCodeFailure(ip, input.xgId), WRONG_CODE);
  // The code is right: only now is the new password hashed.
  const passwordHash = await hashPassword(input.newPassword);
  const result = await db().begin(async (tx): Promise<Attempt> => {
    const account = await lockAccount(tx, input.xgId);
    if (!account || account.player.id !== check.playerId)
      return { ok: false, locked: false };
    const { player } = account;
    // Still the same live code: not used, revoked or expired meanwhile.
    const code = await liveCode(tx, player.id, input.code);
    if (!code || code.id !== check.codeId) return { ok: false, locked: false };

    // The code is right. Nickname problems below roll back without using it.
    let nickname: string | null = null;
    // Claiming without typing a nickname keeps the one reserved at approval
    // and locks it: the verified player has now seen and accepted it.
    const confirmNickname =
      input.displayNickname === undefined &&
      code.purpose === "claim" &&
      !player.nickname_locked &&
      !!player.display_nickname;
    if (input.displayNickname !== undefined) {
      const wanted = input.displayNickname;
      if (player.nickname_locked || code.purpose !== "claim") {
        if (wanted.toLowerCase() !== player.display_nickname?.toLowerCase())
          throw new HttpError(
            409,
            "Your nickname is set once, when you claim your account, and can't be changed here.",
          );
      } else {
        await lockNickname(tx, wanted);
        if (await nicknameTaken(tx, wanted, player.id))
          throw new HttpError(409, "That nickname is taken. Choose another.");
        nickname = wanted;
      }
    }

    const [used] = await tx`update player_one_time_code set used_at=now()
      where id=${code.id} and used_at is null and revoked_at is null returning id`;
    if (!used) return { ok: false, locked: false };
    // One redemption ends every other outstanding code for this player.
    await tx`update player_one_time_code set revoked_at=now()
      where player_id=${player.id} and used_at is null and revoked_at is null`;
    const { iat, sv } = await setPassword(tx, player.id, passwordHash);
    if (nickname)
      await tx`update player set display_nickname=${nickname},nickname_locked=true where id=${player.id}`;
    else if (confirmNickname)
      await tx`update player set nickname_locked=true where id=${player.id}`;
    const xgId = playerCode(player.public_no);
    await tx`insert into audit_event(actor,actor_name,actor_role,action,entity,summary,affected,after_value)
      values(${"player:" + player.id},${auditText(nickname ?? player.display_nickname ?? player.gaming_name)},'player',
        ${code.purpose === "claim" ? "player.account.claim" : "player.password.reset"},${player.id},
        ${code.purpose === "claim" ? "Claimed XG account with organizer code" : "Reset password with organizer code"},
        ${xgId},${tx.json({
          purpose: code.purpose,
          nickname_set: !!nickname,
          ...(confirmNickname ? { nickname_confirmed: true } : {}),
        })})`;
    return { ok: true, playerId: player.id, xgId, iat, sv };
  });
  return attemptResult(result, WRONG_CODE);
}

/**
 * The session's player, re-checked against the database on every request: still a
 * registered, active player with that XG ID, and the session is not older than
 * their current password (a reset signs out other devices).
 */
export type HubPlayer = {
  id: string;
  public_no: number;
  gaming_name: string;
  team_name: string | null;
  display_nickname: string | null;
  nickname_locked: boolean;
  efootball_cipher: string | null;
};

async function playerForSession(session: PlayerSession) {
  const no = codeNumber(session.xgId);
  // session_version (016): sessions from before it carry none and count as 1.
  const [player] = await db()<HubPlayer[]>`select p.id,p.public_no,p.gaming_name,p.team_name,p.display_nickname,p.nickname_locked,p.efootball_cipher
    from player p join player_credential c on c.player_id=p.id
    where p.id=${session.playerId} and p.public_no=${no} and p.player_type='registered'
      and p.deleted_at is null and c.password_hash is not null
      and c.session_version = ${sessionVersion(session)}
      and floor(extract(epoch from c.password_changed_at)) <= ${session.iat}`;
  return player ?? null;
}

/**
 * POST /api/player/logout: ends the presented session and every other session
 * of the same player on the server (F3), by raising session_version. Only a
 * session that is still valid can do this, so a stolen copy that has already
 * been revoked can't keep signing the player out. Returns whether a session
 * was ended. The caller clears the cookies either way.
 */
export async function revokePlayerSession(token: string | null | undefined) {
  if (!playerAuthConfigured()) return false;
  const session = verifySession(token);
  if (!session) return false;
  const ended = await db()`
    update player_credential c set session_version = c.session_version + 1, updated_at = now()
    from player p
    where c.player_id = ${session.playerId} and p.id = c.player_id
      and p.public_no = ${codeNumber(session.xgId)} and p.player_type = 'registered'
      and p.deleted_at is null and c.password_hash is not null
      and c.session_version = ${sessionVersion(session)}
      and floor(extract(epoch from c.password_changed_at)) <= ${session.iat}
    returning c.player_id`;
  return ended.length > 0;
}

export async function sessionPlayer(request: Request) {
  requirePlayerAuthConfigured();
  const session = playerSessionFrom(request);
  const player = await playerForSession(session);
  if (!player) throw new HttpError(401, "Sign in with your XG ID.");
  return { session, player };
}

/**
 * For server pages: the player a raw xg_player_session value belongs to, after
 * the same checks as the API, or null (signed out, invalid, or not configured).
 */
export async function playerFromCookie(token: string | undefined) {
  if (!playerAuthConfigured()) return null;
  const session = verifySession(token);
  return session ? playerForSession(session) : null;
}

/** GET /api/player/me: the signed-in player's own hub data. */
export async function playerHub(request: Request) {
  const { player } = await sessionPlayer(request);
  return hubData(player);
}

export type PlayerHubData = Awaited<ReturnType<typeof hubData>>;

/** The hub for an already verified player (sessionPlayer or playerFromCookie). */
export async function hubData(player: HubPlayer) {
  const sql = db();
  const code = playerCode(player.public_no);
  const entries = await sql<
    {
      tournament_id: string;
      name: string;
      competition: string | null;
      season: number | null;
      tournament_status: string;
      status: string;
      team_name: string | null;
      created_at: Date;
    }[]
  >`select a.tournament_id,t.name,t.competition,t.season,t.status as tournament_status,a.status,a.team_name,a.created_at
    from application a join tournament t on t.id=a.tournament_id
    where a.player_id=${player.id} and a.deleted_at is null and t.deleted_at is null
    order by a.created_at desc`;
  // Only what the public site already shows for these tournaments.
  const ids = entries.map((e) => e.tournament_id);
  const announcements = ids.length
    ? await sql<
        {
          id: string;
          tournament_id: string;
          title: string;
          message: string;
          created_at: Date;
        }[]
      >`select n.id,n.tournament_id,n.title,n.message,n.created_at from announcement n
        join tournament t on t.id=n.tournament_id
        where n.tournament_id=any(${ids}) and n.published and n.deleted_at is null
          and t.published and t.deleted_at is null
        order by n.created_at desc limit 20`
    : [];
  const profile = await getProfile(code);
  return {
    player: {
      xgId: code,
      gamingName: player.gaming_name,
      displayNickname: player.display_nickname,
      nicknameLocked: player.nickname_locked,
      club: player.team_name,
      // The player's own eFootball ID; never shown to anyone else.
      efootballId: player.efootball_cipher
        ? decrypt(player.efootball_cipher)
        : null,
    },
    entries: entries.map((e) => ({
      tournamentId: e.tournament_id,
      tournament: tournamentLabel(e),
      tournamentStatus: e.tournament_status,
      status: e.status,
      team: e.team_name,
      enteredAt: e.created_at.toISOString(),
    })),
    upcomingMatches: profile?.next ?? [],
    pastMatches: profile?.history ?? [],
    career: profile
      ? {
          totals: profile.totals,
          trophies: profile.trophies,
          form: profile.form,
        }
      : null,
    // Keyed by position: no database id reaches the client (F6).
    announcements: announcements.map((n, i) => ({
      id: `${n.tournament_id}-update-${String(i).padStart(4, "0")}`,
      tournamentId: n.tournament_id,
      title: n.title,
      message: n.message,
      createdAt: n.created_at.toISOString(),
    })),
  };
}

export const joinInput = z.strictObject({
  teamName: registrationInput.shape.teamName,
});

/**
 * One-click entry for a signed-in XG player. The entry waits for an organizer's
 * decision like any other pending entry. Same safeguards as returning players:
 * open, published tournament; one entry per player; a removed entry is restored
 * only by an organizer.
 */
export async function joinTournament(
  request: Request,
  tournamentId: string,
  input: z.infer<typeof joinInput>,
) {
  const { player } = await sessionPlayer(request);
  if (!/^[a-z0-9-]{3,80}$/.test(tournamentId))
    throw new HttpError(404, "Tournament not found.");
  return db().begin(async (tx) => {
    const t = await lockOpenRegistration(tx, tournamentId);
    const [current] =
      await tx`select 1 from player where id=${player.id} and player_type='registered' and deleted_at is null for update`;
    if (!current) throw new HttpError(401, "Sign in with your XG ID.");
    const [existing] = await tx<{ status: string; deleted_at: Date | null }[]>`
      select status,deleted_at from application where tournament_id=${t} and player_id=${player.id} for update`;
    if (existing && !existing.deleted_at)
      throw new HttpError(
        409,
        `You already have an entry for this tournament (${existing.status}).`,
      );
    if (existing)
      throw new HttpError(
        409,
        "Your earlier entry in this tournament was removed. Contact an organizer to restore it.",
      );
    const [entry] = await tx<{ id: string; status: string }[]>`
      insert into application(tournament_id,player_id,status,team_name,team_name_source)
      values(${t},${player.id},'pending',${input.teamName},'registration')
      on conflict (tournament_id,player_id) do nothing returning id,status`;
    if (!entry)
      throw new HttpError(
        409,
        "You already have an entry for this tournament.",
      );
    const code = playerCode(player.public_no);
    await tx`insert into audit_event(actor,actor_name,actor_role,action,entity,tournament_id,summary,affected,after_value)
      values(${"player:" + player.id},${auditText(player.display_nickname ?? player.gaming_name)},'player','application.create',
        ${entry.id},${t},'Entered from the XG player portal',${code},${tx.json({
          playerId: player.id,
          team: auditRegistrationTeam(input.teamName),
          status: entry.status,
          method: "player_portal",
        })})`;
    // The capacity trigger may have waitlisted it.
    return { ok: true as const, status: entry.status };
  });
}

/* ───────────────────────── Organizer side ───────────────────────── */

export const issueCodeInput = z.strictObject({
  purpose: z.enum(["claim", "reset"]),
});

/**
 * POST /api/admin/players/[id]/one-time-code. Main admins only. Replaces any open
 * code of the same purpose and returns the new code once; only its keyed hash is
 * stored, and the audit log records the purpose, never the code.
 */
export async function issueOneTimeCode(
  playerId: string,
  raw: unknown,
  resolve: (op: "players", t: string) => Promise<Actor> = actor,
) {
  const parsed = issueCodeInput.safeParse(raw);
  if (!parsed.success || !z.string().uuid().safeParse(playerId).success)
    throw new HttpError(400, "Choose a claim or reset code for a player.");
  const { purpose } = parsed.data;
  const organizer = await resolve("players", "*");
  requireRegistrationReviewer(organizer);
  // The hash needs PRIVATE_DATA_KEY; fail before writing anything without it.
  if (!/^[a-f0-9]{64}$/i.test(process.env.PRIVATE_DATA_KEY ?? ""))
    throw new HttpError(503, "Player sign-in is not available yet.");
  return db().begin(async (tx) => {
    const [player] = await tx<
      { id: string; public_no: number; player_type: string }[]
    >`select id,public_no,player_type from player where id=${playerId} and deleted_at is null for update`;
    if (!player) throw new HttpError(404, "Player not found.");
    if (player.player_type !== "registered")
      throw new HttpError(
        409,
        "Guests have no XG account. Only registered players can sign in.",
      );
    const [credential] = await tx<{ password_hash: string | null }[]>`
      select password_hash from player_credential where player_id=${player.id} for update`;
    const claimed = !!credential?.password_hash;
    if (purpose === "claim" && claimed)
      throw new HttpError(
        409,
        "This account is already claimed. Issue a reset code instead.",
      );
    if (purpose === "reset" && !claimed)
      throw new HttpError(
        409,
        "This account hasn't been claimed yet. Issue a claim code instead.",
      );

    recheckRegistrationReviewer(organizer);
    await tx`update player_one_time_code set revoked_at=now()
      where player_id=${player.id} and purpose=${purpose} and used_at is null and revoked_at is null`;
    const code = generateOneTimeCode();
    const [row] = await tx<{ expires_at: Date }[]>`
      insert into player_one_time_code(player_id,purpose,code_hash,expires_at,created_by_admin)
      values(${player.id},${purpose},${oneTimeCodeHash(player.id, purpose, code)},
        now() + make_interval(hours => ${CODE_HOURS}),${organizer.id})
      returning expires_at`;
    const xgId = playerCode(player.public_no);
    await tx`insert into audit_event(actor,actor_name,actor_role,action,entity,summary,affected,after_value)
      values(${organizer.id},${auditText(organizer.name ?? null)},'admin','player.code.issue',${player.id},
        ${purpose === "claim" ? "Issued account claim code" : "Issued password reset code"},${xgId},
        ${tx.json({ purpose, expires_at: row.expires_at.toISOString() })})`;
    return {
      ok: true as const,
      xgId,
      purpose,
      // Shown once, for the organizer to send on WhatsApp. Not stored.
      code,
      expiresAt: row.expires_at.toISOString(),
    };
  });
}
