import { z } from "zod";

export const AUDIT_TEXT_ERROR =
  "Don't include phone numbers, verification codes, email addresses or credentials. Use dates like 13 Nov.";

// Six digits also catches bare verification codes. Normalize full-width input
// and ignore formatting characters so copied contact details are caught.
const PHONE_OR_CODE = /\+\s*\p{Nd}|\p{Nd}(?:[\s\p{P}\p{S}]*\p{Nd}){5,}/u;
const EMAIL = /[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+/u;
const LABELED_SECRET =
  /\b(?:password|passphrase|(?:api|private)[\s_-]*key|(?:access[\s_-]*)?token|secret|connection\s+string|efootball\s+id|otp|passcode|(?:verification|security|recovery)\s+code)\s*(?:[:=]|\bis\b)\s*\S/iu;
const LABELED_CODE =
  /\b(?:otp|passcode|(?:verification|security|recovery)\s+code)\s+\p{Nd}(?:[\s\p{P}]*\p{Nd}){3}/iu;
const SECRET_TOKEN =
  /\bbearer\s+[a-z0-9._~+/=-]{8,}|\b(?:gh[pousr]_|github_pat_|sk_(?:test|live)_)[a-z0-9_-]{10,}|\beyJ[a-z0-9_-]+\.[a-z0-9_-]+\.[a-z0-9_-]+/iu;
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----/u;
const URL_WITH_CREDENTIALS = /\b[a-z][a-z0-9+.-]*:\/\/[^\s/@]+:[^\s/@]+@/iu;

function containsSensitiveText(value: string) {
  const normalized = value.normalize("NFKC").replace(/\p{Cf}/gu, "");
  return (
    PHONE_OR_CODE.test(normalized) ||
    EMAIL.test(normalized) ||
    LABELED_SECRET.test(normalized) ||
    LABELED_CODE.test(normalized) ||
    SECRET_TOKEN.test(normalized) ||
    PRIVATE_KEY.test(normalized) ||
    URL_WITH_CREDENTIALS.test(normalized)
  );
}

/** Reject sensitive inputs in the reason and evidence fields of a new action. */
export const auditNote = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((value) => !containsSensitiveText(value), {
      message: AUDIT_TEXT_ERROR,
    });

/* ── Playoff evidence: scorelines and dates are normal there ──
 * "Won 2-1, 3-2 on 28/11/2026" is how a playoff is described, but the digit
 * rule above reads it as a phone number. For that ONE field, plain scorelines
 * and real calendar dates are blanked out first and every other check then
 * runs unchanged. A token is only blanked when it stands alone: not glued to
 * further digits by a separator, so "98-76-54-32-10" is still a phone number.
 * Blanking leaves a space, so digits around a scoreline still join up and are
 * still caught ("98765 4-3 21" fails).
 */
// A full stop only joins digits when nothing separates them ("98.76"); a
// sentence break ("Won 2-1. Then 3-2") does not.
const ALONE_BEFORE = String.raw`(?<!\p{Nd}\s*[-–:/]\s*)(?<!\p{Nd}\.)(?<!\p{Nd})`;
const ALONE_AFTER = String.raw`(?!\s*[-–:/]\s*\p{Nd})(?!\.\p{Nd})(?!\p{Nd})`;
const SCORELINE = new RegExp(
  `${ALONE_BEFORE}\\p{Nd}{1,2}\\s*[-–:]\\s*\\p{Nd}{1,2}${ALONE_AFTER}`,
  "gu",
);
const DAY_FIRST_DATE = new RegExp(
  `${ALONE_BEFORE}(\\p{Nd}{1,2})[/.-](\\p{Nd}{1,2})[/.-](\\p{Nd}{4}|\\p{Nd}{2})${ALONE_AFTER}`,
  "gu",
);
const ISO_DATE = new RegExp(
  `${ALONE_BEFORE}(\\p{Nd}{4})-(\\p{Nd}{2})-(\\p{Nd}{2})${ALONE_AFTER}`,
  "gu",
);
const realDay = (day: string, month: string) =>
  Number(day) >= 1 &&
  Number(day) <= 31 &&
  Number(month) >= 1 &&
  Number(month) <= 12;

function withoutScoresAndDates(value: string) {
  return value
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .replace(ISO_DATE, (all, _y, m, d) => (realDay(d, m) ? " " : all))
    .replace(DAY_FIRST_DATE, (all, d, m) => (realDay(d, m) ? " " : all))
    .replace(SCORELINE, " ");
}

export const PLAYOFF_TEXT_ERROR =
  "Scorelines and dates are fine here (e.g. Won 2-1, 3-2 on 28/11/2026), but leave out phone numbers, codes, email addresses and credentials.";

/** The playoff evidence note: scorelines and dates allowed, phone numbers still refused. */
export const playoffNote = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((value) => !containsSensitiveText(withoutScoresAndDates(value)), {
      message: PLAYOFF_TEXT_ERROR,
    });

/** Audit copy of a playoff note: kept when it passes `playoffNote`, else redacted. */
export function playoffText(value: string | null) {
  return value !== null && containsSensitiveText(withoutScoresAndDates(value))
    ? "[REDACTED]"
    : value;
}

/** Scrub human-readable text copied into a new audit record, including old values. */
export function auditText(value: string): string;
export function auditText(value: string | null): string | null;
export function auditText(value: string | null) {
  return value !== null && containsSensitiveText(value) ? "[REDACTED]" : value;
}

/** A redacted registration team must not become a historical team name. */
export const auditRegistrationTeam = (team: string) =>
  containsSensitiveText(team) ? null : team;
