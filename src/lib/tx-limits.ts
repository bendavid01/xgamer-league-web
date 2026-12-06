import type { TransactionSql } from "postgres";

/** How long a contended write waits for a row lock before giving up. */
export const LOCK_TIMEOUT = "5s";
/** The longest any single statement of a bounded write may run. */
export const STATEMENT_TIMEOUT = "15s";

/**
 * Bounds the current transaction's waits: one statement, transaction-local
 * (set_config(..., true) is SET LOCAL), so both reset at commit or rollback.
 * Safe with Neon's PgBouncer in transaction mode, unlike session settings or
 * startup options. A lock timeout surfaces as 55P03 (a 409 "try again"); a
 * statement timeout as 57014 (503, nothing saved).
 */
export async function boundTransaction(tx: TransactionSql) {
  await tx`select set_config('lock_timeout', ${LOCK_TIMEOUT}, true),
    set_config('statement_timeout', ${STATEMENT_TIMEOUT}, true)`;
}
