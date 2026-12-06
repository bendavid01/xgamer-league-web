/**
 * Fixture generation writes multi-row INSERTs in chunks (control.ts
 * insertFixtures) instead of one statement per fixture. The rows and their
 * order must be exactly what buildLeague produces.
 *
 * The first test needs no database. The second runs on a disposable local
 * PostgreSQL (TEST_DATABASE_URL), like the other integration suites.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import postgres, { type TransactionSql } from "postgres";
import { testDatabaseUrl } from "./helpers/test-database";
import { approveNewPlayer } from "./helpers/approve-new-player";

test("insertFixtures: chunks of 500 rows, in order, one statement per chunk", async () => {
  const { insertFixtures, FIXTURE_INSERT_CHUNK } = await import("../src/lib/control");
  assert.equal(FIXTURE_INSERT_CHUNK, 500);
  const statements: Record<string, unknown>[][] = [];
  // A stand-in for postgres.js: tx(rows, ...columns) builds the VALUES list,
  // tx`...` runs a statement.
  const tx = ((first: unknown, ...rest: unknown[]) => {
    if (Array.isArray(first) && !("raw" in first)) {
      assert.deepEqual(rest, ["tournament_id", "stage", "round", "slot", "home", "away"]);
      return { rows: first };
    }
    statements.push((rest[0] as { rows: Record<string, unknown>[] }).rows);
    return Promise.resolve([]);
  }) as unknown as TransactionSql;
  const rows = Array.from({ length: 1201 }, (_, i) => ({
    round: Math.floor(i / 10) + 1,
    slot: i % 10,
    home: `h${i}`,
    away: i % 7 ? `a${i}` : null,
  }));
  await insertFixtures(tx, "batch-cup", rows);
  assert.deepEqual(statements.map((s) => s.length), [500, 500, 201]);
  assert.deepEqual(
    statements.flat(),
    rows.map((r) => ({ tournament_id: "batch-cup", stage: "league", ...r })),
  );
  statements.length = 0;
  await insertFixtures(tx, "batch-cup", []);
  assert.equal(statements.length, 0, "nothing to write, no statement");
});

const base = testDatabaseUrl();
const skip = !base && "TEST_DATABASE_URL not set";
const CUP = "batch-league";
const PLAYERS = 64;
const admin = {
  id: "759756138437804042",
  name: "Batch Organizer",
  role: "admin" as const,
  tournaments: [],
  operations: [],
};
let sql: ReturnType<typeof import("../src/lib/db").db>;

before(async () => {
  if (!base) return;
  const dbUrl = new URL(base);
  const name = dbUrl.pathname.slice(1) + "_fixture_batch";
  if (!/^[a-z0-9_]{1,50}$/.test(name)) throw new Error("Unsafe test database name.");
  const setup = postgres(base, { ssl: false, max: 1, onnotice: () => {} });
  try {
    await setup`drop database if exists ${setup(name)} with (force)`;
    await setup`create database ${setup(name)}`;
  } finally {
    await setup.end();
  }
  dbUrl.pathname = "/" + name;
  process.env.DATABASE_URL = dbUrl.toString();
  process.env.PRIVATE_DATA_KEY = "cd".repeat(32);
  process.env.MAIN_ADMIN_DISCORD_IDS = `${admin.id},759756138437804043`;
  sql = (await import("../src/lib/db")).db();
  const { applyMigrations, migrationFiles } = await import("../src/lib/migrations");
  await applyMigrations(sql, await migrationFiles(), () => {});
  await sql`insert into tournament(id,name,status,published,format,legs) values(${CUP},'Batch League','open',true,'league',2)`;
});

after(async () => {
  if (sql) await sql.end();
});

test(
  `generating a ${PLAYERS}-player home & away league writes exactly buildLeague's fixtures`,
  { skip },
  async () => {
    const { register } = await import("../src/lib/registration");
    for (let i = 0; i < PLAYERS; i++) {
      const input = {
        playerName: `Batch P${String(i).padStart(2, "0")}`,
        teamName: `Batch FC ${i}`,
        phone: `+9198200${String(10000 + i)}`,
        consent: true as const,
        website: "",
        tournament: CUP,
      };
      const { reference } = await register(input, `10.9.${i}.1`);
      await approveNewPlayer(reference, input, async () => admin);
    }
    await sql`update tournament set status='locked' where id=${CUP}`;
    // The order generate() uses when shuffle is off (control.ts approved()).
    const field = await sql<{ id: string; name: string }[]>`
      select p.id,p.gaming_name as name from application a join player p on p.id=a.player_id
      where a.tournament_id=${CUP} and a.status='approved' and a.deleted_at is null and p.deleted_at is null
      order by a.created_at,a.id`;
    assert.equal(field.length, PLAYERS);

    const { run } = await import("../src/lib/control");
    const { buildLeague } = await import("../src/lib/tournament");
    const started = Date.now();
    await run(admin, { action: "generate", tournament: CUP, shuffle: false });
    const ms = Date.now() - started;

    const expected = buildLeague([...field], 2, null)
      .map((f) => ({
        round: f.round,
        slot: Number(f.id.split("-").at(-1)),
        home: f.home,
        away: f.away,
      }))
      .sort((a, b) => a.round - b.round || a.slot - b.slot);
    const written = await sql<{ round: number; slot: number; home: string; away: string }[]>`
      select round,slot,home,away from fixture where tournament_id=${CUP} and stage='league'
      order by round,slot`;
    assert.equal(expected.length, PLAYERS * (PLAYERS - 1), "every pairing twice");
    assert.deepEqual([...written], expected);
    const [{ status }] = await sql`select status from tournament where id=${CUP}`;
    assert.equal(status, "league");
    // 4,032 fixtures in 9 statements: well inside the 15s statement bound.
    assert.ok(ms < 15_000, `generate took ${ms}ms`);
    console.log(`Generated ${written.length} fixtures in ${ms}ms`);
  },
);
