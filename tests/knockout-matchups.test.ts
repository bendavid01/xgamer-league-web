/**
 * 015_knockout_matchups on an embedded PostgreSQL (PGlite), and the League
 * Winner rules of the all-time records. No external database.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { normalizeMigrationSource } from "../src/lib/migrations";
import { compute } from "../src/lib/records";

const dir = new URL("../migrations/", import.meta.url);
const source = async (file: string) =>
  normalizeMigrationSource(await readFile(new URL(file, dir), "utf8"));
const ADMIN = "759756138437804042";

test("015: the knockout_matchups table keeps the public view admin-approved", async () => {
  const files = (await readdir(dir))
    .filter((f) => /^\d{3}_.*\.sql$/.test(f))
    .sort();
  assert.equal(files.at(-1), "015_knockout_matchups.sql");
  const sql = await source("015_knockout_matchups.sql");
  assert.doesNotMatch(
    sql.replace(/--.*$/gm, ""),
    /score|note/i,
    "stage label and two players only: no score or note column",
  );
  const pg = new PGlite();
  try {
    for (const f of files) await pg.exec(await source(f));
    // Safe to run twice, like every migration.
    await pg.exec(sql);
    await pg.exec(`insert into tournament(id,name,starts_on,status,format,knockout,qualifiers)
      values('cup','Cup','2026-12-01','knockout','league',true,4)`);
    const players: string[] = [];
    for (const n of ["A", "B", "C"]) {
      const { rows } = await pg.query<{ id: string }>(
        `insert into player(gaming_name,team_name,contact_hash,contact_cipher,consent_version)
         values($1,'T',$2,'c','v') returning id`,
        [n, `h-${n}`],
      );
      players.push(rows[0].id);
    }
    const [a, b] = players;
    const insert = (
      values: Partial<{
        stage: string;
        p1: string;
        p2: string;
        status: string;
        by: string;
        approved: string | null;
      }>,
    ) =>
      pg.query(
        `insert into knockout_matchups(tournament_id,stage_label,player1_id,player2_id,approval_status,created_by,approved_by)
         values('cup',$1,$2,$3,$4,$5,$6)`,
        [
          values.stage ?? "Final",
          values.p1 ?? a,
          values.p2 ?? b,
          values.status ?? "pending_publish",
          values.by ?? ADMIN,
          values.approved === undefined ? null : values.approved,
        ],
      );
    // A coordinator's proposal: no approver yet.
    await insert({});
    // Published and pending_delete rows (what the public sees) need an approver.
    await assert.rejects(insert({ status: "published" }), /public_approved/);
    await assert.rejects(insert({ status: "pending_delete" }), /public_approved/);
    await insert({ status: "published", approved: ADMIN, stage: "Semi-Final 1" });
    await assert.rejects(insert({ status: "live", approved: ADMIN }), /approval_status/);
    await assert.rejects(insert({ p2: a }), /distinct_players/);
    await assert.rejects(insert({ stage: "" }), /stage_label_length/);
    await assert.rejects(insert({ stage: "x".repeat(41) }), /stage_label_length/);
    await insert({ stage: "x".repeat(40) });
    await assert.rejects(insert({ by: "not-a-discord-id" }), /created_by_discord/);
    await assert.rejects(
      insert({ status: "published", approved: "nope" }),
      /approved_by_discord/,
    );
    const { rows: defaults } = await pg.query<{ sort_order: number; status: string }>(
      `insert into knockout_matchups(tournament_id,stage_label,player1_id,player2_id,created_by)
       values('cup','3rd Place',$1,$2,$3) returning sort_order, approval_status as status`,
      [a, b, ADMIN],
    );
    assert.deepEqual(defaults[0], { sort_order: 0, status: "pending_publish" });
    // A hard-deleted tournament takes its matchups with it.
    const { rows: before } = await pg.query<{ n: number }>(
      `select count(*)::int n from knockout_matchups`,
    );
    assert.ok(before[0].n > 0);
    await pg.exec(`delete from tournament where id='cup'`);
    const { rows: after } = await pg.query<{ n: number }>(
      `select count(*)::int n from knockout_matchups`,
    );
    assert.equal(after[0].n, 0);
  } finally {
    await pg.close();
  }
});

const T = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: id,
  competition: null,
  season: null,
  status: "completed",
  photo: null,
  ...extra,
});
const E = (t: string, id: string, no: number) => ({
  tournament_id: t,
  id,
  no,
  name: id.toUpperCase(),
  team: null,
});

test("records: League Winner is its own honour, never a cup title, and only once completed", () => {
  const tournaments = [
    // League + Knockout, finished: "a" wins the league AND the cup.
    T("s1", { format: "league", knockout: true }),
    // League + Knockout still in its knockout: nothing counts yet.
    T("s2", { format: "league", knockout: true, status: "knockout" }),
    // League only: the champion is the only honour (no separate League Winner).
    T("lg", { format: "league", knockout: false }),
  ];
  const entries = ["s1", "s2", "lg"].flatMap((t) =>
    ["a", "b", "c", "d"].map((id, i) => E(t, id, i + 1)),
  );
  const podium = [
    { tournament_id: "s1", place: 1, player_id: "a" },
    { tournament_id: "s1", place: 2, player_id: "b" },
    { tournament_id: "s1", place: 3, player_id: "c" },
    { tournament_id: "lg", place: 1, player_id: "b" },
  ];
  const qualified = [
    { tournament_id: "s1", player_id: "a", rank: 1 },
    { tournament_id: "s1", player_id: "b", rank: 2 },
    { tournament_id: "s2", player_id: "b", rank: 1 },
    { tournament_id: "s2", player_id: "c", rank: 2 },
  ];
  const r = compute(tournaments, entries, [], podium, qualified);
  const by = (id: string) => r.players.find((p) => p.id === id)!;
  // Winning both is 1 Champion + 1 League Winner, never 2 titles.
  assert.equal(by("a").titles, 1);
  assert.equal(by("a").leagueWins, 1);
  // "b": League-only champion (1 title) and the live s2 league leader (not yet).
  assert.equal(by("b").titles, 1);
  assert.equal(by("b").leagueWins, 0);
  // Knockouts reached count completed tournaments only.
  assert.equal(by("b").knockouts, 1);
  assert.equal(by("c").knockouts, 0);
  const s1 = r.hall.find((h) => h.id === "s1")!;
  assert.equal(s1.places[0]!.name, "A");
  assert.equal(s1.leagueWinner!.name, "A");
  assert.equal(r.hall.find((h) => h.id === "lg")!.leagueWinner, null);
  assert(!r.hall.some((h) => h.id === "s2"));
});
