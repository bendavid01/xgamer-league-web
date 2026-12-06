/** F2: the database connection always verifies TLS, except for a disposable local database. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { databaseTls } from "../src/lib/db";

const NEON =
  "postgres://app:secret@ep-example-123456-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require";

test("production and preview databases: certificate and hostname verified", () => {
  for (const env of [{}, { DATABASE_SSL: "" }, { DATABASE_SSL: "require" }, { DATABASE_SSL: "true" }])
    assert.deepEqual(databaseTls(NEON, env), { rejectUnauthorized: true });
  // Even a local database is verified unless the test switch is set.
  assert.deepEqual(databaseTls("postgres://postgres@127.0.0.1:5432/x", {}), {
    rejectUnauthorized: true,
  });
});

test("TLS is off only for DATABASE_SSL=disable on a loopback host", () => {
  const off = { DATABASE_SSL: "disable" };
  for (const url of [
    "postgres://postgres@127.0.0.1:5432/xgamer_ci",
    "postgres://postgres@localhost:55432/postgres",
    "postgres://postgres@[::1]:5432/postgres",
  ])
    assert.equal(databaseTls(url, off), false, url);
  for (const url of [
    NEON,
    "postgres://postgres@db.internal:5432/x",
    "postgres://postgres@10.0.0.5:5432/x",
    "postgres://postgres@127.0.0.1.attacker.example:5432/x",
    "not a url",
  ])
    assert.throws(() => databaseTls(url, off), /only allowed for a database on localhost/, url);
});
