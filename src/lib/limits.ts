/**
 * Organizer limits shared by the API schemas, the database checks and the OM
 * screens. Client-safe: no imports, constants only.
 */

/** The fixture generator's ceiling (buildLeague / knockout): approvals stop here. */
export const MAX_ENTRANTS = 128;

/**
 * "Matches per player": migration 002's tournament_opponents_check allows
 * 1–63, so the setup form and the API stop there instead of failing in the
 * database.
 */
export const MAX_OPPONENTS = 63;

/** Request bodies the organizer API reads (src/lib/api.ts body()). */
export const MAX_BODY_BYTES = 8192;

/**
 * Entries per bulk approve/reject. 100 items with the longest reason still fit
 * in MAX_BODY_BYTES (tests/limits.test.ts), so a bulk action never gets a 413.
 */
export const MAX_REVIEW_BATCH = 100;
