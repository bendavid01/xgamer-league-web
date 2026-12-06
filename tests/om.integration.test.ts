/**
 * Full organizer flow against a real PostgreSQL server.
 * Runs only when TEST_DATABASE_URL points at a disposable LOCAL database, e.g.
 *   TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres DATABASE_SSL=disable npm test
 * CI sets REQUIRE_DATABASE_TESTS=1, so there a missing database fails instead of skipping.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { testDatabaseUrl } from "./helpers/test-database";
import { offlineArchive } from "./helpers/offline-archive";
import { UUID_PATTERN } from "../src/lib/public-view";
import { approveNewPlayer } from "./helpers/approve-new-player";

// WHY: this test wipes its database. Refuse anything that is not a local server.
const url = testDatabaseUrl();
const skip = !url && "TEST_DATABASE_URL not set";
if (url) {
  process.env.DATABASE_URL = url;
  process.env.PRIVATE_DATA_KEY = "ab".repeat(32);
  process.env.REGISTRATION_ENABLED = "true";
  process.env.APP_ORIGIN = "http://localhost:3000";
}

type Control = typeof import("../src/lib/control");
let run: Control["run"], sql: ReturnType<typeof import("../src/lib/db").db>;
let register: typeof import("../src/lib/registration").register;
let openTournaments: typeof import("../src/lib/registration").openTournaments;
let getTournament: typeof import("../src/lib/tournaments").getTournament;
let listTournaments: typeof import("../src/lib/tournaments").listTournaments;
let getChampions: typeof import("../src/lib/tournaments").getChampions;
let getProfile: typeof import("../src/lib/profile").getProfile;
const admin = {
  id: "759756138437804042",
  role: "admin" as const,
  name: "David",
};

before(async () => {
  if (!url) return;
  process.env.MAIN_ADMIN_DISCORD_IDS = `${admin.id},759756138437804043`;
  ({ run } = await import("../src/lib/control"));
  ({ register, openTournaments } = await import("../src/lib/registration"));
  ({ getTournament, listTournaments, getChampions } =
    await import("../src/lib/tournaments"));
  ({ getProfile } = await import("../src/lib/profile"));
  sql = (await import("../src/lib/db")).db();
  await sql.unsafe("drop schema public cascade; create schema public;");
  const dir = new URL("../migrations/", import.meta.url);
  for (const f of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort())
    await sql.unsafe(await readFile(new URL(f, dir), "utf8"));
});
after(async () => {
  if (url) await sql.end();
});

const cmd = (c: Record<string, unknown>) =>
  run(admin, c as Parameters<Control["run"]>[1]);
const asAdmin = async () => ({ ...admin, operations: [], tournaments: [] });
const newOpenCup = async (name: string) => {
  const { id } = (await cmd({
    action: "create",
    name,
    format: "league",
    season: null,
    published: true,
  })) as { id: string };
  await cmd({ action: "registration", tournament: id, open: true });
  return id;
};
const tour = async (id: string) =>
  (await sql`select * from tournament where id=${id}`)[0];
const apps = (t: string) =>
  sql`select a.id,a.revision,a.status,p.id as player_id,p.gaming_name from application a join player p on p.id=a.player_id where a.tournament_id=${t} and a.deleted_at is null order by p.gaming_name`;
const join = async (t: string, i: number, ip = `10.0.${i}.1`) => {
  const input = {
    playerName: `P${i}`,
    teamName: `Team ${i}`,
    phone: `98000000${String(i).padStart(2, "0")}`,
    consent: true as const,
    website: "",
    tournament: t,
  };
  const { reference } = await register(input, ip);
  return approveNewPlayer(reference, input, asAdmin);
};
async function configure(t: string, patch: Record<string, unknown>) {
  const row = await tour(t);
  return cmd({
    action: "configure",
    tournament: t,
    revision: row.revision,
    name: row.competition ?? row.name,
    season: row.season,
    published: row.published,
    format:
      row.format === "knockout"
        ? "knockout"
        : row.knockout
          ? "league_knockout"
          : "league",
    qualifiers: row.qualifiers,
    legs: row.legs,
    perPlayer: row.opponents,
    startsOn: null,
    // A registration setting: locked once live, so it is sent back unchanged.
    registrationCloses: row.registration_closes
      ? new Date(row.registration_closes).toISOString()
      : null,
    entryFee: null,
    prize: null,
    description: null,
    ...patch,
  });
}

test(
  "two tournaments side by side: create, register, approve, home & away league, Top 4, completed",
  { skip },
  async () => {
    const cup = (await cmd({
      action: "create",
      name: "November Cup",
      format: "league",
      season: null,
      published: false,
    })) as { id: string };
    const night = (await cmd({
      action: "create",
      name: "Knockout Night",
      format: "knockout",
      season: null,
      published: false,
    })) as { id: string };
    assert.match(cup.id, /^november-cup-[0-9a-f]{4}$/);
    assert.equal((await tour(cup.id)).status, "draft");

    await configure(cup.id, {
      legs: 2,
      format: "league_knockout",
      qualifiers: 4,
      entryFee: 0,
      prize: "₹5,000",
      startsOn: "2026-11-21",
      registrationCloses: "2026-11-18T21:00:00+05:30",
    });
    await assert.rejects(() => join(cup.id, 1), /closed/);
    await cmd({ action: "registration", tournament: cup.id, open: true });
    await cmd({ action: "registration", tournament: night.id, open: true });
    const open = await openTournaments();
    assert.deepEqual(open.map((t) => t.name).sort(), [
      "Knockout Night",
      "November Cup",
    ]);
    assert.equal(open.find((t) => t.id === cup.id)!.prize, "₹5,000");

    for (let i = 0; i < 7; i++) await join(cup.id, i);
    await assert.rejects(
      () => join(cup.id, 3, "10.9.9.9"),
      { status: 409, message: /WhatsApp number is already reserved/ },
    );
    await assert.rejects(
      () => join(night.id, 3, "10.9.9.8"),
      { status: 409, message: /WhatsApp number is already reserved/ },
    );
    for (let i = 10; i < 15; i++) await join(night.id, i);

    const all = await apps(cup.id);
    await assert.rejects(
      () =>
        cmd({
          action: "review",
          tournament: cup.id,
          status: "approved",
          verified: false,
          items: [{ id: all[0].id, revision: all[0].revision }],
        }),
      /verified/,
    );
    await cmd({
      action: "review",
      tournament: cup.id,
      status: "approved",
      verified: true,
      items: all.map(({ id, revision }) => ({ id, revision })),
    });
    // Remove one approved player.
    const p6 = (await apps(cup.id)).find((a) => a.gaming_name === "P6")!;
    await cmd({
      action: "remove",
      tournament: cup.id,
      id: p6.id,
      revision: p6.revision,
    });
    assert.equal((await apps(cup.id)).length, 6);

    // eFootball ID is optional: generate works without any.
    await cmd({ action: "registration", tournament: cup.id, open: false });
    await cmd({ action: "generate", tournament: cup.id, shuffle: true });
    const fixtures =
      await sql`select * from fixture where tournament_id=${cup.id}`;
    assert.equal(fixtures.length, 30, "6 players, home & away = 30 matches");
    assert.equal(
      (
        await sql`select count(*)::int as n from fixture where tournament_id=${night.id}`
      )[0].n,
      0,
      "other tournament untouched",
    );
    // Player changes are locked now; settings that shape fixtures too.
    const p0 = (await apps(cup.id))[0];
    await assert.rejects(
      () =>
        cmd({
          action: "remove",
          tournament: cup.id,
          id: p0.id,
          revision: p0.revision,
        }),
      /Reset fixtures/,
    );
    await assert.rejects(() => configure(cup.id, { legs: 1 }), /locked/);
    await configure(cup.id, {
      name: "XGamer November Cup",
      legs: 2,
      format: "league_knockout",
      qualifiers: 4,
    }); // rename is fine
    // eFootball IDs can be added after fixtures exist.
    const { executeEdit, playerDetails } =
      await import("../src/lib/player-details");
    const { player } = await playerDetails(cup.id, p0.player_id, asAdmin);
    assert.equal(player.code, "XG-0001");
    await executeEdit(
      {
        action: "player.edit_efootball",
        tournament: cup.id,
        playerId: p0.player_id,
        expectedVersion: player.efootballVersion,
        efootballId: "XG-1000",
        reason: "Added the verified game ID",
        requestId: randomUUID(),
      },
      asAdmin,
    );

    // Public data: no private fields, the other tournament's players are separate.
    const pub = await getTournament(cup.id);
    assert.equal(pub!.players.length, 6);
    const json = JSON.stringify(pub);
    assert(
      !json.includes("+91") && !json.includes("XG-1000"),
      "no phone numbers or eFootball IDs in public data",
    );
    assert.deepEqual(
      (await listTournaments())!.live.map((t) => t.name).sort(),
      ["Knockout Night", "XGamer November Cup"],
    );

    const players = (await apps(cup.id)).map((a) => a.player_id);
    const rank = (id: string) => players.indexOf(id);
    for (const f of fixtures)
      await cmd({
        action: "score",
        tournament: cup.id,
        id: f.id,
        revision: f.revision,
        homeScore: rank(f.home) < rank(f.away) ? 2 : 0,
        awayScore: rank(f.home) < rank(f.away) ? 0 : 2,
      });
    await assert.rejects(
      () => cmd({ action: "reset", tournament: cup.id }),
      /no longer be reset/,
    );
    await assert.rejects(
      () => cmd({ action: "complete", tournament: cup.id }),
      /qualifiers first/,
    );
    await cmd({ action: "qualify", tournament: cup.id });
    assert.equal((await tour(cup.id)).status, "knockout");
    const q =
      await sql`select player_id from qualification where tournament_id=${cup.id} order by rank`;
    assert.deepEqual(
      q.map((r) => r.player_id),
      players.slice(0, 4),
    );
    await assert.rejects(
      () =>
        cmd({
          action: "score",
          tournament: cup.id,
          id: fixtures[0].id,
          revision: 1,
          homeScore: 0,
          awayScore: 0,
        }),
      /frozen|changed/,
    );
    // C3: a knockout cannot be completed until 1st, 2nd AND 3rd are recorded.
    await assert.rejects(
      () => cmd({ action: "complete", tournament: cup.id }),
      { status: 409, message: /Record 1st, 2nd and 3rd/ },
    );
    await cmd({
      action: "podium",
      tournament: cup.id,
      places: [players[1], players[0], null],
    });
    await assert.rejects(
      () => cmd({ action: "complete", tournament: cup.id }),
      /Record 1st, 2nd and 3rd/,
    );
    assert.equal((await tour(cup.id)).status, "knockout", "nothing changed");
    await cmd({
      action: "podium",
      tournament: cup.id,
      places: [players[1], players[0], players[2]],
    });
    await cmd({ action: "complete", tournament: cup.id });
    assert.equal((await tour(cup.id)).status, "completed");
    assert.deepEqual(
      (await listTournaments())!.past.map((t) => t.name),
      ["XGamer November Cup"],
    );

    // Knockout-only: no fixtures, start then complete.
    const nightApps = await apps(night.id);
    await cmd({
      action: "review",
      tournament: night.id,
      status: "approved",
      verified: true,
      items: nightApps.map(({ id, revision }) => ({ id, revision })),
    });
    await assert.rejects(
      () => cmd({ action: "generate", tournament: night.id, shuffle: true }),
      /eFootball app/,
    );
    await cmd({ action: "registration", tournament: night.id, open: false });
    await cmd({ action: "start", tournament: night.id });
    await assert.rejects(
      () => cmd({ action: "complete", tournament: night.id }),
      /Record 1st, 2nd and 3rd/,
    );
    const nightIds = (await apps(night.id)).map((a) => a.player_id);
    await cmd({
      action: "podium",
      tournament: night.id,
      places: [nightIds[2], nightIds[0], nightIds[1]],
    });
    await cmd({ action: "complete", tournament: night.id });
    assert.equal((await tour(night.id)).status, "completed");

    // Activity log is readable: names, roles, plain summaries, affected players; no phone numbers.
    const log =
      await sql`select actor_name,actor_role,summary,affected,tournament_id from audit_event order by id`;
    const reg = log.find((l) => l.summary === "Approved new-player application")!;
    assert.equal(reg.actor_role, "admin");
    assert.equal(reg.actor_name, "David");
    assert.match(reg.affected, /^XG-\d{4}$/);
    const approve = log.find((l) => l.summary === "Approved")!;
    assert.equal(approve.actor_name, "David");
    assert.match(approve.affected, /P0, P1/);
    assert(
      log.some(
        (l) =>
          l.summary === "Removed player from tournament" && l.affected === "P6",
      ),
    );
    assert(
      log.some(
        (l) =>
          l.summary === "Entered score" && /P\d \d–\d P\d/.test(l.affected),
      ),
    );
    assert(
      log.some(
        (l) => l.summary === "Added eFootball ID" && l.affected === player.code,
      ),
    );
    assert(!JSON.stringify(log).includes("+91"));
    await assert.rejects(() => sql`delete from audit_event`, /immutable/);
  },
);

test("matches-per-player and odd fields", { skip }, async () => {
  const t = (await cmd({
    action: "create",
    name: "Odd League",
    format: "league",
    season: null,
    published: true,
  })) as { id: string };
  await configure(t.id, { perPlayer: 4 });
  await cmd({ action: "registration", tournament: t.id, open: true });
  for (let i = 20; i < 29; i++) await join(t.id, i, `10.1.${i}.1`);
  const all = await apps(t.id);
  await cmd({
    action: "review",
    tournament: t.id,
    status: "approved",
    verified: true,
    items: all.map(({ id, revision }) => ({ id, revision })),
  });
  await cmd({ action: "registration", tournament: t.id, open: false });
  await cmd({ action: "generate", tournament: t.id, shuffle: true });
  const f =
    await sql`select home,away,round from fixture where tournament_id=${t.id}`;
  assert.equal(f.length, 18, "9 players × 4 matches / 2");
  const games = new Map<string, number>();
  for (const m of f)
    for (const p of [m.home, m.away]) games.set(p, (games.get(p) ?? 0) + 1);
  assert([...games.values()].every((n) => n === 4));
});

test(
  "seasons, publish, run again, final positions, delete & restore, career profile",
  { skip },
  async () => {
    const s1 = (await cmd({
      action: "create",
      name: "Pro League",
      format: "league",
      season: 1,
      published: false,
    })) as { id: string };
    await assert.rejects(
      () =>
        cmd({
          action: "create",
          name: "pro league",
          format: "league",
          season: 1,
          published: false,
        }),
      /already has a Season 1/,
    );
    // Unpublished: not on the website, and nobody can register.
    assert(
      !JSON.stringify(await listTournaments()).includes(s1.id),
      "unpublished tournaments stay private",
    );
    await configure(s1.id, { published: true });
    assert.equal(
      (await listTournaments())!.upcoming.find((t) => t.id === s1.id)!.label,
      "Pro League · Season 1",
    );
    await cmd({ action: "registration", tournament: s1.id, open: true });
    for (let i = 40; i < 44; i++) await join(s1.id, i, `10.4.${i}.1`);
    const all = await apps(s1.id);
    await cmd({
      action: "review",
      tournament: s1.id,
      status: "approved",
      verified: true,
      items: all.map(({ id, revision }) => ({ id, revision })),
    });
    await cmd({ action: "registration", tournament: s1.id, open: false });
    await cmd({ action: "generate", tournament: s1.id, shuffle: false });
    const order = (await apps(s1.id)).map((a) => a.player_id); // P40..P43 by name
    const f = await sql`select * from fixture where tournament_id=${s1.id}`;
    for (const m of f)
      await cmd({
        action: "score",
        tournament: s1.id,
        id: m.id,
        revision: m.revision,
        homeScore: order.indexOf(m.home) < order.indexOf(m.away) ? 3 : 1,
        awayScore: order.indexOf(m.home) < order.indexOf(m.away) ? 1 : 3,
      });
    // League only: the table only PROPOSES the podium; an organizer must confirm it.
    await assert.rejects(
      () => cmd({ action: "complete", tournament: s1.id }),
      /Confirm the final positions/,
    );
    await assert.rejects(
      () =>
        cmd({
          action: "complete",
          tournament: s1.id,
          podium: [order[0], order[0], null],
        }),
      /one place/,
    );
    assert.equal((await tour(s1.id)).status, "league", "nothing changed");
    await cmd({
      action: "complete",
      tournament: s1.id,
      podium: order.slice(0, 3),
    });
    const confirmLog =
      await sql`select summary, after_value from audit_event where tournament_id=${s1.id} and action='complete'`;
    assert.equal(
      confirmLog[0].summary,
      "Finished league and confirmed final positions",
    );
    assert.equal(confirmLog[0].after_value.sameAsTable, true);
    const podium =
      await sql`select place,player_id from podium where tournament_id=${s1.id} order by place`;
    assert.deepEqual(
      podium.map((p) => p.player_id),
      order.slice(0, 3),
    );
    const champs = (await getChampions())!;
    const c = champs.find((x) => x.id === s1.id)!;
    assert.equal(c.places[0].name, "P40");
    assert.equal(c.label, "Pro League · Season 1");

    // Run again as Season 2: same settings, season number editable.
    await assert.rejects(
      () =>
        cmd({
          action: "rerun",
          tournament: s1.id,
          name: "Pro League",
          season: 1,
          published: false,
        }),
      /already has a Season 1/,
    );
    const s2 = (await cmd({
      action: "rerun",
      tournament: s1.id,
      name: "Pro League",
      season: 2,
      published: true,
    })) as { id: string };
    const row = await tour(s2.id);
    assert.equal(row.season, 2);
    assert.equal(row.status, "draft");
    assert.equal(row.legs, (await tour(s1.id)).legs);

    // A one-off cup run again becomes Season 1, the new one Season 2.
    const night = (
      await sql`select id from tournament where name='Knockout Night'`
    )[0].id;
    const k2 = (await cmd({
      action: "rerun",
      tournament: night,
      name: "Knockout Night",
      season: 2,
      published: false,
    })) as { id: string };
    assert.equal((await tour(night)).season, 1);
    assert.equal((await tour(k2.id)).format, "knockout");

    // Updates appear on the website, newest first.
    await cmd({
      action: "announce",
      tournament: night,
      title: "Draw is out",
      message: "Check the app.",
    });
    await cmd({
      action: "announce",
      tournament: night,
      title: "Final tonight",
      message: "9 pm IST.",
    });
    const pubNight = await getTournament(night);
    assert.deepEqual(
      pubNight!.updates.map((u) => u.title),
      ["Final tonight", "Draw is out"],
    );

    // Knockout: final positions entered by an admin.
    const nightApps = await apps(night);
    // Completed: all three places stay required.
    await assert.rejects(
      () =>
        cmd({
          action: "podium",
          tournament: night,
          places: [nightApps[2].player_id, nightApps[0].player_id, null],
        }),
      /Set 1st, 2nd and 3rd/,
    );
    await cmd({
      action: "podium",
      tournament: night,
      places: [
        nightApps[2].player_id,
        nightApps[0].player_id,
        nightApps[1].player_id,
      ],
    });
    await assert.rejects(
      () =>
        cmd({
          action: "podium",
          tournament: night,
          places: [nightApps[0].player_id, nightApps[0].player_id, null],
        }),
      /one place/,
    );

    // Career profile by permanent ID; no private data.
    const winner = (
      await sql`select public_no from player where gaming_name='P40'`
    )[0].public_no;
    const profile = (await getProfile(
      `XG-${String(winner).padStart(4, "0")}`,
    ))!;
    assert.equal(profile.trophies.gold, 1);
    assert.equal(profile.totals.matches, 3);
    assert.equal(profile.totals.won, 3);
    assert.equal(profile.totals.best, 1);
    assert.equal(profile.career[0].podium, 1);
    assert.equal(profile.form.join(""), "WWW");
    assert(!JSON.stringify(profile).includes("+91"));
    // Dossier analytics agree with the career totals and the all-time records.
    const dossier = profile.analytics.all;
    assert.deepEqual(
      [dossier.played, dossier.won, dossier.drawn, dossier.lost, dossier.gf, dossier.ga, dossier.form.join("")],
      [
        profile.totals.matches,
        profile.totals.won,
        profile.totals.drawn,
        profile.totals.lost,
        profile.totals.gf,
        profile.totals.ga,
        profile.form.join(""),
      ],
    );
    assert.equal(dossier.winRate, 100);
    assert.equal(profile.analytics.byTournament[profile.career[0].id].won, profile.career[0].won);
    {
      const { getRecords, leaderboards } = await import("../src/lib/records");
      const { profileHonours, bestFinish } = await import("../src/lib/profile");
      const records = (await getRecords())!;
      const rec = records.players.find((p) => p.id === profile.player.id)!;
      assert.deepEqual(
        [dossier.cleanSheets, dossier.longestWinStreak, dossier.longestUnbeatenStreak, dossier.winRate],
        [rec.cleanSheets, rec.bestWinStreak, rec.bestUnbeaten, rec.winRate],
      );
      // Honours are exactly the player's top-3 places on the public boards.
      const boards = leaderboards(records.players);
      const expected = boards.flatMap((board) => {
        const i = board.rows.findIndex((p) => p.id === profile.player.id);
        return i >= 0 && i < 3 ? [[board.title, i + 1]] : [];
      });
      const honours = profileHonours(records, profile.player.id);
      assert.deepEqual(honours.boards.map((h) => [h.board, h.rank]), expected);
      assert.ok(expected.length > 0);
      assert.equal(
        honours.overall?.rank,
        records.players.findIndex((p) => p.id === profile.player.id) + 1,
      );
      assert.deepEqual(bestFinish(profile.career), { rank: 1, label: "Champion" });
    }

    // Data health: read-only report, no private data.
    const { healthReport } = await import("../src/lib/health");
    const before = await sql`select count(*)::int n from audit_event`;
    const report = JSON.stringify(await healthReport(offlineArchive));
    assert.match(report, /Permanent player IDs/);
    assert(!report.includes("+91"), "no phone numbers in the health report");
    assert.deepEqual(
      (await sql`select count(*)::int n from audit_event`)[0].n,
      before[0].n,
      "health report writes nothing",
    );
    // Tournament Champions data: podium official only once completed.
    const { getChampionsTournament, championsLanding } = await import(
      "../src/lib/champions"
    );
    const champ = (await getChampionsTournament(s1.id))!;
    assert.equal(champ.official, true);
    const champCode = `XG-${String((await sql`select public_no from player where id=${order[0]}`)[0].public_no).padStart(4, "0")}`;
    assert.equal(champ.status[champCode], "Champion");
    // F6: the Champions page data carries public keys only, never a UUID.
    assert.doesNotMatch(JSON.stringify(champ), UUID_PATTERN);
    const live = (await getChampionsTournament(s2.id))!;
    assert.equal(
      live.official,
      false,
      "no podium for an unfinished tournament",
    );
    // Season Summary strip: the Records tab's scored matches, goals summed from them.
    assert.equal(champ.summary.players, champ.players.length);
    assert.equal(champ.summary.matchesPlayed, champ.records.matches);
    assert(champ.summary.matchesPlayed > 0);
    assert.equal(
      champ.summary.totalGoals,
      Object.values(champ.records.lines).reduce((n, l) => n + l.gf, 0),
    );
    // /champions: the finished season is a trophy card; the published draft
    // (Season 2) is neither a card nor on the live line.
    const landing = championsLanding(await listTournaments());
    assert.equal((await tour(s2.id)).status, "draft");
    assert.deepEqual(
      [
        landing.completed.some((t) => t.id === s1.id),
        landing.live.some((t) => t.id === s1.id),
        landing.completed.some((t) => t.id === s2.id),
        landing.live.some((t) => t.id === s2.id),
      ],
      [true, false, false, false],
    );
    assert.ok(landing.live.every((t) => t.status !== "draft"));

    // Delete (type the name), hidden everywhere, then restore.
    await assert.rejects(
      () =>
        cmd({
          action: "delete_tournament",
          tournament: s2.id,
          confirm: "nope",
        }),
      /exactly/,
    );
    await assert.rejects(
      () =>
        run(
          { id: "123456789012345678", role: "coordinator" },
          {
            action: "delete_tournament",
            tournament: s2.id,
            confirm: "Pro League · Season 2",
          },
        ),
      /Only admins/,
    );
    await cmd({
      action: "delete_tournament",
      tournament: s2.id,
      confirm: "pro league · season 2",
    });
    assert(!JSON.stringify(await listTournaments()).includes(s2.id));
    await cmd({ action: "restore_tournament", tournament: s2.id });
    assert.equal((await tour(s2.id)).deleted_at, null);
    const log =
      await sql`select summary from audit_event where tournament_id=${s2.id} order by id`;
    assert.deepEqual(log.map((l) => l.summary).slice(-2), [
      "Deleted tournament",
      "Restored tournament",
    ]);
  },
);

/* ─────────── End-of-tournament lifecycle and main-admin controls ─────────── */

const coordinator = { id: "123456789012345678", role: "coordinator" as const };
const asCoordinator = (c: Record<string, unknown>) =>
  run(coordinator, c as Parameters<Control["run"]>[1]);
const forbidden = { status: 403 };
const REASON = "Score was typed into the wrong match";
/** Synthetic player numbers 50–75 are reserved for these lifecycle tests. */
const codeOf = async (name: string) => {
  const [p] = await sql`select public_no from player where gaming_name=${name}`;
  return `XG-${String(p.public_no).padStart(4, "0")}`;
};
const idOf = async (name: string) =>
  (await sql`select id from player where gaming_name=${name}`)[0].id as string;
/** A published league with these players approved and fixtures generated. */
async function runningLeague(
  name: string,
  format: "league" | "league_knockout",
  numbers: number[],
  patch: Record<string, unknown> = {},
) {
  const { id } = (await cmd({
    action: "create",
    name,
    format,
    season: null,
    published: true,
  })) as { id: string };
  await configure(id, { format, ...patch });
  await cmd({ action: "registration", tournament: id, open: true });
  for (const i of numbers) await join(id, i, `10.6.${i}.1`);
  const all = await apps(id);
  await cmd({
    action: "review",
    tournament: id,
    status: "approved",
    verified: true,
    items: all.map(({ id, revision }) => ({ id, revision })),
  });
  await cmd({ action: "registration", tournament: id, open: false });
  await cmd({ action: "generate", tournament: id, shuffle: false });
  return id;
}
/** Scores every open fixture: the lower name wins 2–0, unless `score` decides. */
async function playAll(
  t: string,
  score?: (home: string, away: string) => [number, number] | null,
) {
  const names = new Map(
    (await apps(t)).map((a) => [a.player_id, a.gaming_name as string]),
  );
  for (const f of await sql`select * from fixture where tournament_id=${t} and home_score is null order by round,slot`) {
    const h = names.get(f.home)!,
      a = names.get(f.away)!;
    const [homeScore, awayScore] =
      score?.(h, a) ?? (h.localeCompare(a) < 0 ? [2, 0] : [0, 2]);
    await cmd({
      action: "score",
      tournament: t,
      id: f.id,
      revision: f.revision,
      homeScore,
      awayScore,
    });
  }
}
const PENDING_CHECK = "Placements outside the knockout or a finished tournament";
const FINISHED_CHECK = "Finished tournaments with confirmed final positions";

test(
  "League + Knockout: cutoff playoff with scorelines, podium rules, private drafts, step back and re-complete",
  { skip },
  async () => {
    const { execute } = await import("../src/lib/control");
    const { getRecords } = await import("../src/lib/records");
    const t = await runningLeague("Lifecycle Cup", "league_knockout", [
      50, 51, 52, 53, 54, 55,
    ]);
    const [p50, p51, p52, p53, p54] = await Promise.all(
      ["P50", "P51", "P52", "P53", "P54"].map(idOf),
    );
    // P53 and P54 draw 1–1: level on points, goal difference AND goals scored
    // across the Top 4 cutoff.
    await playAll(t, (h, a) =>
      [h, a].sort().join() === "P53,P54" ? [1, 1] : null,
    );
    await assert.rejects(
      () => cmd({ action: "qualify", tournament: t }),
      { status: 409, message: /choose 1 playoff winner/ },
    );
    // C2: scorelines and dates are fine in the playoff note; phone numbers are not.
    await assert.rejects(
      () =>
        execute(
          {
            action: "qualify",
            tournament: t,
            playoffWinners: [p54],
            evidence: "Won 2-1, call +91 98765 43210",
          },
          asAdmin,
        ),
      { status: 400, message: /leave out phone numbers/ },
    );
    // Winners without a playoff note are refused too.
    await assert.rejects(
      () => cmd({ action: "qualify", tournament: t, playoffWinners: [p54] }),
      /Note how the playoff was decided/,
    );
    const evidence = "Won 2-1, 3-2 on 28/11/2026";
    await execute(
      { action: "qualify", tournament: t, playoffWinners: [p54], evidence },
      asAdmin,
    );
    assert.equal((await tour(t)).status, "knockout");
    assert.deepEqual(
      (
        await sql`select player_id from qualification where tournament_id=${t} order by rank`
      ).map((r) => r.player_id),
      [p50, p51, p52, p54],
    );
    const [q] =
      await sql`select after_value from audit_event where tournament_id=${t} and action='qualify'`;
    assert.equal(q.after_value.evidence, evidence, "kept, not redacted");

    // C3: no completion before 1st, 2nd and 3rd.
    await assert.rejects(
      () => cmd({ action: "complete", tournament: t }),
      /Record 1st, 2nd and 3rd/,
    );
    // C4: only the Top 4 by default; a main-admin override needs a reason.
    await assert.rejects(
      () =>
        cmd({ action: "podium", tournament: t, places: [p53, p50, p51] }),
      { status: 400, message: /Only the Top 4 qualifiers/ },
    );
    await assert.rejects(
      () =>
        asCoordinator({
          action: "podium",
          tournament: t,
          places: [p53, p50, p51],
          override: true,
          reason: REASON,
        }),
      forbidden,
    );
    await assert.rejects(
      () =>
        cmd({
          action: "podium",
          tournament: t,
          places: [p53, p50, p51],
          override: true,
        }),
      /Give a reason/,
    );
    await cmd({ action: "podium", tournament: t, places: [p51, p50, p52] });

    // C5: a podium saved during the knockout is a private draft.
    const code51 = await codeOf("P51");
    const private51 = async () => {
      const profile = (await getProfile(code51))!;
      const entry = profile.career.find((c) => c.id === t)!;
      const records = (await getRecords())!;
      return {
        gold: profile.trophies.gold,
        podium: entry.podium,
        strip: (await getTournament(t))!.podium,
        titles: records.players.find((p) => p.id === p51)!.titles,
        hall: records.hall.some((h) => h.id === t),
      };
    };
    assert.deepEqual(await private51(), {
      gold: 0,
      podium: null,
      strip: [null, null, null],
      titles: 0,
      hall: false,
    });

    await cmd({ action: "complete", tournament: t });
    assert.deepEqual(await private51(), {
      gold: 1,
      podium: 1,
      strip: [p51, p50, p52],
      titles: 1,
      hall: true,
    });
    // A finished tournament keeps all three places.
    await assert.rejects(
      () => cmd({ action: "podium", tournament: t, places: [p51, p50, null] }),
      /Set 1st, 2nd and 3rd/,
    );

    // Step back Completed → Knockout: main admins only, with a reason.
    await assert.rejects(
      () =>
        asCoordinator({
          action: "step_back",
          tournament: t,
          from: "completed",
          reason: REASON,
        }),
      forbidden,
    );
    await cmd({ action: "step_back", tournament: t, from: "completed", reason: REASON });
    assert.equal((await tour(t)).status, "knockout");
    assert.equal((await private51()).gold, 0, "trophies hide again at once");
    assert.equal(
      (await sql`select count(*)::int n from podium where tournament_id=${t}`)[0].n,
      3,
      "draft positions kept",
    );
    // A stale page cannot step back twice.
    await assert.rejects(
      () => cmd({ action: "step_back", tournament: t, from: "completed", reason: REASON }),
      /moved on meanwhile/,
    );

    // Knockout → League: Top 4 and draft podium cleared, scores editable again.
    await cmd({ action: "step_back", tournament: t, from: "knockout", reason: REASON });
    assert.equal((await tour(t)).status, "league");
    assert.equal(
      (await sql`select count(*)::int n from qualification where tournament_id=${t}`)[0].n,
      0,
    );
    assert.equal(
      (await sql`select count(*)::int n from podium where tournament_id=${t}`)[0].n,
      0,
    );
    const [draw] =
      await sql`select * from fixture where tournament_id=${t} and home_score=1 and away_score=1`;
    // P53 wins the corrected match, so the cutoff is clean now.
    const p53Home = draw.home === p53;
    await cmd({
      action: "score",
      tournament: t,
      id: draw.id,
      revision: draw.revision,
      homeScore: p53Home ? 2 : 1,
      awayScore: p53Home ? 1 : 2,
    });
    await cmd({ action: "qualify", tournament: t });
    assert.deepEqual(
      (
        await sql`select player_id from qualification where tournament_id=${t} order by rank`
      ).map((r) => r.player_id),
      [p50, p51, p52, p53],
    );
    await cmd({ action: "podium", tournament: t, places: [p50, p51, p53] });
    await cmd({ action: "complete", tournament: t });
    assert.equal((await tour(t)).status, "completed");

    // Main-admin override with a reason: a non-qualifier on the podium, logged.
    const why = "Qualifier withdrew before the final";
    await cmd({
      action: "podium",
      tournament: t,
      places: [p54, p50, p51],
      override: true,
      reason: why,
    });
    const log =
      await sql`select summary,after_value from audit_event where tournament_id=${t} and action in ('podium','step_back') order by id`;
    const steps = log.filter((l) => l.summary.startsWith("Stepped back"));
    assert.deepEqual(
      steps.map((l) => l.summary),
      ["Stepped back: Completed → Knockout", "Stepped back: Knockout → League"],
    );
    assert(steps.every((l) => l.after_value.reason === REASON));
    const last = log.at(-1)!;
    assert.equal(last.summary, "Saved final positions (main-admin override)");
    assert.equal(last.after_value.reason, why);
    assert.equal(last.after_value.override, true);

    // Basic info stays editable after the tournament is finished.
    await configure(t, { name: "Lifecycle Cup Renamed", prize: "Trophy" });
    assert.equal((await tour(t)).prize, "Trophy");
    // Format is locked once fixtures exist; registration settings once live.
    await assert.rejects(() => configure(t, { legs: 2 }), /Format settings are locked/);
    await assert.rejects(
      () => configure(t, { registrationCloses: "2026-12-30T21:00:00+05:30" }),
      /Registration settings are locked/,
    );
    await assert.rejects(
      () => cmd({ action: "registration", tournament: t, open: true }),
      /can't change/,
    );
  },
);

test(
  "League only: podium follows the table, a main-admin override needs a reason, step back Completed → League",
  { skip },
  async () => {
    const t = await runningLeague("Table League", "league", [60, 61, 62, 63]);
    const [p60, p61, p62] = await Promise.all(["P60", "P61", "P62"].map(idOf));
    await playAll(t);
    await assert.rejects(
      () => cmd({ action: "complete", tournament: t, podium: [p60, p61, null] }),
      /Set 1st, 2nd and 3rd/,
    );
    await assert.rejects(
      () => cmd({ action: "complete", tournament: t, podium: [p61, p60, p62] }),
      { status: 400, message: /differ from the final league table/ },
    );
    await assert.rejects(
      () =>
        asCoordinator({
          action: "complete",
          tournament: t,
          podium: [p61, p60, p62],
          override: true,
          reason: REASON,
        }),
      forbidden,
    );
    const why = "Playoff for first place decided the title";
    await cmd({
      action: "complete",
      tournament: t,
      podium: [p61, p60, p62],
      override: true,
      reason: why,
    });
    const [done] =
      await sql`select summary,after_value from audit_event where tournament_id=${t} and action='complete'`;
    assert.match(done.summary, /override/);
    assert.equal(done.after_value.reason, why);
    assert.equal(done.after_value.sameAsTable, false);
    const code61 = await codeOf("P61");
    assert.equal((await getProfile(code61))!.trophies.gold, 1);

    // Step back Completed → League: positions cleared (kept in the log), hidden at once.
    await cmd({ action: "step_back", tournament: t, from: "completed", reason: REASON });
    assert.equal((await tour(t)).status, "league");
    assert.equal((await getProfile(code61))!.trophies.gold, 0);
    const [back] =
      await sql`select before_value from audit_event where tournament_id=${t} and action='step_back'`;
    assert.equal(back.before_value.podium.length, 3);
    // Scores are editable again; finishing in table order needs no override.
    const [f] = await sql`select * from fixture where tournament_id=${t} order by round,slot limit 1`;
    await cmd({
      action: "score",
      tournament: t,
      id: f.id,
      revision: f.revision,
      homeScore: f.home_score,
      awayScore: f.away_score,
    });
    await cmd({ action: "complete", tournament: t, podium: [p60, p61, p62] });
    assert.equal((await tour(t)).status, "completed");
    assert.equal((await getProfile(await codeOf("P60")))!.trophies.gold, 1);
  },
);

test(
  "Mid-league roster: add generates only the missing fixtures, remove needs zero scored, swap transfers the slot",
  { skip },
  async () => {
    const { snapshot } = await import("../src/lib/control");
    const pool = await newOpenCup("Roster Pool");
    // Players who are not in the league yet: they exist through another cup.
    await join(pool, 70, "10.7.70.1");
    await join(pool, 71, "10.7.71.1");
    const t = await runningLeague(
      "Roster League",
      "league_knockout",
      [64, 65, 66, 67, 68],
      { legs: 2, qualifiers: 2 },
    );
    const [p64, p65] = await Promise.all(["P64", "P65"].map(idOf));
    const fixtures = () =>
      sql`select id,round,slot,home,away,home_score,away_score from fixture where tournament_id=${t} order by id`;
    assert.equal((await fixtures()).length, 20, "5 players, home & away");
    // P64 plays one match.
    const [first] =
      await sql`select * from fixture where tournament_id=${t} and (home=${p64} or away=${p64}) order by round limit 1`;
    await cmd({
      action: "score",
      tournament: t,
      id: first.id,
      revision: first.revision,
      // P64 wins 3–0, home or away.
      homeScore: first.home === p64 ? 3 : 0,
      awayScore: first.home === p64 ? 0 : 3,
    });
    const before = JSON.stringify(await fixtures());
    const code70 = await codeOf("P70");

    // Main admins only, with a reason.
    await assert.rejects(
      () =>
        asCoordinator({
          action: "roster_add",
          tournament: t,
          code: code70,
          verified: true,
          reason: REASON,
        }),
      forbidden,
    );
    await cmd({
      action: "roster_add",
      tournament: t,
      code: code70,
      verified: true,
      reason: "Late entry agreed by every player",
    });
    const p70 = await idOf("P70");
    const now = await fixtures();
    assert.equal(now.length, 30, "10 new fixtures: 5 opponents × home and away");
    assert.equal(
      JSON.stringify(now.filter((f) => f.home !== p70 && f.away !== p70)),
      before,
      "existing fixtures and scores untouched",
    );
    const pairs = new Map<string, number>();
    const rounds = new Map<number, string[]>();
    for (const f of now) {
      const key = [f.home, f.away].sort().join();
      pairs.set(key, (pairs.get(key) ?? 0) + 1);
      rounds.set(f.round, [...(rounds.get(f.round) ?? []), f.home, f.away]);
    }
    assert.equal(pairs.size, 15, "6 players: 15 pairs");
    assert([...pairs.values()].every((n) => n === 2), "each pair twice");
    for (const people of rounds.values())
      assert.equal(new Set(people).size, people.length, "nobody twice in a round");
    await assert.rejects(
      () =>
        cmd({
          action: "roster_add",
          tournament: t,
          code: code70,
          verified: true,
          reason: REASON,
        }),
      /already playing/,
    );

    // Remove with zero scored matches: entry and unplayed fixtures go together.
    await cmd({ action: "roster_remove", tournament: t, playerId: p70, reason: REASON });
    assert.equal((await fixtures()).length, 20);
    assert.equal(JSON.stringify(await fixtures()), before);
    await snapshot(t, asAdmin); // standings() does not throw
    // Remove with a scored match: refused, Swap / Replace instead.
    await assert.rejects(
      () => cmd({ action: "roster_remove", tournament: t, playerId: p64, reason: REASON }),
      { status: 409, message: /Swap \/ Replace/ },
    );

    // Swap: P71 takes over P64's whole slot, the played result included.
    await cmd({
      action: "roster_swap",
      tournament: t,
      out: p64,
      code: await codeOf("P71"),
      verified: true,
      reason: "Player dropped out after round one",
    });
    const p71 = await idOf("P71");
    const after = await fixtures();
    assert.equal(after.length, 20);
    assert(after.every((f) => f.home !== p64 && f.away !== p64));
    assert.equal(after.filter((f) => f.home === p71 || f.away === p71).length, 8);
    const scored = after.find((f) => f.id === first.id)!;
    assert.equal(
      scored.home === p71 ? scored.home_score : scored.away_score,
      3,
      "result kept with the slot",
    );
    assert(
      (await apps(t)).every((a) => a.player_id !== p64),
      "P64's entry is withdrawn",
    );
    const snap = await snapshot(t, asAdmin);
    assert.equal(snap.standings.length, 5);
    assert(snap.standings.some((r) => r.id === p71 && r.pts === 3));
    const log =
      await sql`select summary,affected,after_value from audit_event where tournament_id=${t} and action like 'roster_%' order by id`;
    assert.deepEqual(
      log.map((l) => l.summary),
      [
        "Added player mid-league (10 new fixtures)",
        "Removed player mid-league (10 unplayed fixtures deleted)",
        "Replaced player mid-league (slot transferred)",
      ],
    );
    assert(log.every((l) => typeof l.after_value.reason === "string"));

    // The league still finishes cleanly: no "Invalid result." anywhere.
    await playAll(t);
    await cmd({ action: "qualify", tournament: t });
    assert.equal((await tour(t)).status, "knockout");
    // Roster changes are only possible while the league runs.
    await assert.rejects(
      () => cmd({ action: "roster_remove", tournament: t, playerId: p65, reason: REASON }),
      /while the league is running/,
    );
  },
);

test(
  "team names stay with each tournament; the player ID never changes",
  { skip },
  async () => {
    const ids: string[] = [];
    for (const name of ["Team Cup One", "Team Cup Two", "Team Cup Three"]) {
      const t = (await cmd({
        action: "create",
        name,
        format: "league",
        season: null,
        published: true,
      })) as { id: string };
      await cmd({ action: "registration", tournament: t.id, open: true });
      ids.push(t.id);
    }
    const teams = ["Real Madrid", "Barcelona", "Arsenal"];
    const input = {
      playerName: "Seven",
      teamName: teams[0],
      phone: "9811100077",
      consent: true as const,
      website: "",
      tournament: ids[0],
    };
    const { reference } = await register(input, "10.77.0.1");
    const { playerId, code } = await approveNewPlayer(reference, input, asAdmin);
    // Model the entries and audit records made by the earlier registration system.
    for (let i = 1; i < ids.length; i++) {
      const [entry] = await sql`
        insert into application(tournament_id,player_id,status,team_name,team_name_source)
        values(${ids[i]},${playerId},'pending',${teams[i]},'registration') returning id`;
      await sql`insert into audit_event(actor,action,entity,tournament_id,after_value)
        values(${"player:" + playerId},'application.create',${entry.id},${ids[i]},
          ${sql.json({ playerId, team: teams[i], status: "pending" })})`;
    }
    const { executeEdit } = await import("../src/lib/player-details");
    await executeEdit(
      {
        action: "player.edit_team",
        tournament: ids[0],
        playerId,
        expected: teams[0],
        team: teams[2],
        reason: "Club confirmed in the latest entry",
        requestId: randomUUID(),
      },
      asAdmin,
    );
    for (const t of ids) {
      const mine = (await apps(t)).filter((a) => a.player_id === playerId);
      await cmd({
        action: "review",
        tournament: t,
        status: "approved",
        verified: true,
        items: mine.map(({ id, revision }) => ({ id, revision })),
      });
    }
    const shown = async (t: string) =>
      (await getTournament(t))!.players.find((p) => p.code === code)!.team;
    // Rollout default (TEAM_DISPLAY=current): the public site shows the current
    // team everywhere, exactly as before 007.
    for (const t of ids) assert.equal(await shown(t), "Arsenal");
    let profile = (await getProfile(code))!;
    assert.equal(profile.player.team, "Arsenal"); // current team
    assert.ok(profile.career.every((c) => c.team === null));
    // TEAM_DISPLAY=entry: each tournament shows its own stored team.
    process.env.TEAM_DISPLAY = "entry";
    try {
      for (const [i, t] of ids.entries())
        assert.equal(await shown(t), teams[i]);
      profile = (await getProfile(code))!;
      assert.equal(profile.player.team, "Arsenal");
      for (const [i, t] of ids.entries())
        assert.equal(profile.career.find((c) => c.id === t)!.team, teams[i]);
    } finally {
      delete process.env.TEAM_DISPLAY;
    }
    const stored =
      await sql`select player_id,team_name_source from application where player_id=${playerId}`;
    assert.ok(
      stored.length === 3 &&
        stored.every(
          (r) =>
            r.player_id === playerId && r.team_name_source === "registration",
        ),
    );
  },
);

test(
  "public intake keeps stored contacts private and approval cannot reuse active or retired identities",
  { skip },
  async () => {
    const { POST } = await import("../src/app/api/registrations/route");
    const originalCup = await newOpenCup("Registration Security");
    const otherCup = await newOpenCup("Registration Test Cup");
    const current = await join(originalCup, 86);
    const retired = await join(originalCup, 87);
    await sql`update player set deleted_at=now() where id=${retired.playerId}`;
    const readState = async () => ({
      players: await sql`select * from player order by id`,
      entries: await sql`select * from application order by id`,
      audit: await sql`select * from audit_event order by id`,
      seq: await sql`select last_value from player_public_no_seq`,
    });
    const previous = await readState();
    const send = (phone: string, tournament = otherCup) =>
      POST(
        new Request("http://localhost:3000/api/registrations", {
          method: "POST",
          headers: {
            origin: "http://localhost:3000",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            phone,
            tournament,
            consent: true,
            website: "",
            playerName: "Impostor",
            teamName: "Other Team",
          }),
        }),
      );
    for (const [phone, tournament, reserved] of [
      ["09800000086", otherCup, true],
      ["+91 9800000086", originalCup, true],
      ["980-000-0087", otherCup, true],
      ["9800000089", otherCup, false],
    ] as const) {
      const response = await send(phone, tournament);
      assert.equal(response.status, 202);
      const receipt = await response.json();
      assert.deepEqual(Object.keys(receipt), ["reference"]);
      assert.match(receipt.reference, /^[a-f0-9-]{36}$/);
      if (reserved)
        await assert.rejects(
          approveNewPlayer(receipt.reference, { tournament, phone }, asAdmin),
          { status: 409, message: /WhatsApp number is already reserved/ },
        );
    }
    assert.deepEqual(await readState(), previous);

    process.env.REGISTRATION_ENABLED = "false";
    try {
      const closed = await send("9800000088");
      assert.equal(closed.status, 503);
      assert.deepEqual(await readState(), previous);
    } finally {
      process.env.REGISTRATION_ENABLED = "true";
    }
    assert.notEqual(current.code, retired.code);
  },
);

test(
  "simultaneous approvals of public applications create one identity, entry, and redacted audit row",
  { skip },
  async () => {
    const cups = [
      await newOpenCup("Concurrent Cup A"),
      await newOpenCup("Concurrent Cup B"),
    ];
    const input = {
      phone: "9800000088",
      consent: true as const,
      website: "",
      playerName: "New Player １２３４５６",
      teamName: "Team 98000_00088",
    };
    const pending = await Promise.all(cups.map(async (tournament, i) => ({
      tournament,
      ...(await register({ ...input, tournament }, `10.88.0.${i + 1}`)),
    })));
    assert.notEqual(pending[0].reference, pending[1].reference);
    const results = await Promise.allSettled(
      pending.map(({ reference, tournament }) =>
        approveNewPlayer(reference, { tournament, phone: input.phone }, async () => ({
          ...(await asAdmin()), name: "Reviewer １２３４５６",
        })),
      ),
    );
    const passed = results.filter((r) => r.status === "fulfilled");
    assert.equal(passed.length, 1);
    const failed = results.find(
      (r) => r.status === "rejected",
    ) as PromiseRejectedResult;
    assert.equal(failed.reason.status, 409);
    assert.match(failed.reason.message, /WhatsApp number is already reserved/);
    const player = passed[0].value;
    const players =
      await sql`select id from player where gaming_name=${input.playerName}`;
    const entries =
      await sql`select * from application where tournament_id=any(${cups})`;
    assert.deepEqual([...players], [{ id: player.playerId }]);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].player_id, player.playerId);
    assert.equal(entries[0].status, "approved");
    assert.equal(entries[0].team_name, input.teamName);
    const registered =
      await sql`select actor_name, affected, after_value from audit_event
    where tournament_id=any(${cups}) and action='application.create'`;
    assert.equal(registered.length, 1);
    assert.equal(registered[0].actor_name, "[REDACTED]");
    assert.equal(registered[0].affected, player.code);
    assert.equal(registered[0].after_value.status, "approved");
    assert.equal(registered[0].after_value.playerId, player.playerId);
    assert.equal(registered[0].after_value.team, null);
  },
);

test(
  "tournament history stays intact when a player is retired or a recorded entry is withdrawn",
  { skip },
  async () => {
    const { getChampionsTournament } = await import("../src/lib/champions");
    const { snapshot } = await import("../src/lib/control");
    const { getRecords } = await import("../src/lib/records");
    const tournament = await newOpenCup("Historical Results Test");
    const [retired, withdrawn, active, rejected, absent] = await Promise.all(
      [90, 91, 92, 93, 94].map((i) => join(tournament, i)),
    );
    const ids = [
      retired.playerId,
      withdrawn.playerId,
      active.playerId,
      absent.playerId,
    ];
    await sql`update application set status='approved' where player_id=any(${ids})`;
    await sql`update application set status='rejected' where player_id=${rejected.playerId}`;
    await sql`update player set deleted_at=now() where id=${absent.playerId}`;
    await sql`update tournament set status='completed' where id=${tournament}`;
    await sql`insert into fixture(tournament_id,stage,round,slot,home,away,home_score,away_score)
    values(${tournament},'league',1,1,${retired.playerId},${withdrawn.playerId},3,1),
      (${tournament},'league',2,1,${withdrawn.playerId},${active.playerId},2,0),
      (${tournament},'league',3,1,${active.playerId},${retired.playerId},null,null)`;
    await sql`insert into qualification(tournament_id,player_id,rank)
    values(${tournament},${retired.playerId},1)`;
    await sql`insert into podium(tournament_id,player_id,place)
    values(${tournament},${withdrawn.playerId},1)`;
    const history = async () => ({
      ids: await sql`select id, public_no from player order by id`,
      entries:
        await sql`select id, player_id, team_name, team_name_source from application
      where tournament_id=${tournament} order by id`,
      matches:
        await sql`select * from fixture where tournament_id=${tournament} order by round`,
      qualifications:
        await sql`select * from qualification where tournament_id=${tournament}`,
      podium: await sql`select * from podium where tournament_id=${tournament}`,
      audit: await sql`select * from audit_event order by id`,
    });
    const publicHistory = async () => ({
      tournament: await getTournament(tournament),
      championsDetail: await getChampionsTournament(tournament),
      championsShelf: (await getChampions())!.find(
        (item) => item.id === tournament,
      ),
      records: await getRecords(),
    });
    process.env.TEAM_DISPLAY = "entry";
    try {
      const originalRows = await history();
      const before = await publicHistory();
      assert.equal(before.tournament?.fixtures.length, 3);
      assert.equal(before.championsDetail?.records.matches, 2);
      assert.equal(
        before.championsDetail?.records.lines[retired.code].gf,
        3,
      );
      assert.equal(before.championsShelf?.places[0]?.team, "Team 91");
      assert.equal(
        before.records?.players.find((p) => p.id === retired.playerId)?.ranking,
        4,
      );
      assert.equal(
        before.records?.players.find((p) => p.id === withdrawn.playerId)
          ?.ranking,
        11,
      );
      const careerBefore = await getProfile(withdrawn.code);
      const opponentsBefore = (await getProfile(active.code))?.history;

      await sql`update player set deleted_at=now() where id=${retired.playerId}`;
      await sql`update application set status='withdrawn',deleted_at=now()
      where tournament_id=${tournament} and player_id=${withdrawn.playerId}`;
      const after = await publicHistory();
      assert.deepEqual(after, before);
      assert.deepEqual(await history(), originalRows);
      assert.deepEqual(await getProfile(withdrawn.code), careerBefore);
      assert.deepEqual(
        (await getProfile(active.code))?.history,
        opponentsBefore,
      );
      const retiredCareer = await getProfile(retired.code);
      assert.equal(retiredCareer?.player.code, retired.code);
      assert.equal(retiredCareer?.player.team, null);
      assert.equal(retiredCareer?.player.since, null);
      assert.equal(retiredCareer?.history[0]?.opponent.code, withdrawn.code);
      assert.equal(await getProfile(absent.code), null);
      assert.ok(
        !after.tournament?.players.some((p) =>
          [absent.code, rejected.code].includes(p.code),
        ),
      );
      const organizer = await snapshot(tournament, asAdmin);
      assert.deepEqual(
        organizer.standings.map((r) => [r.id, r.pts]),
        [
          [retired.playerId, 3],
          [withdrawn.playerId, 3],
          [active.playerId, 0],
        ],
      );
      assert.deepEqual(
        organizer.applications.map((a) => a.player_id).sort(),
        [active.playerId, rejected.playerId].sort(),
      );
    } finally {
      delete process.env.TEAM_DISPLAY;
    }
  },
);

test(
  "a wrong migration 006 checksum blocks the runner before any pending SQL and fails Data health",
  { skip },
  async () => {
    const { applyMigrations, readLedger } =
      await import("../src/lib/migrations");
    const { healthReport } = await import("../src/lib/health");
    const name = "006_mcp_oauth";
    await sql`create table xgamer_migration(name text primary key, hash text not null, applied_at timestamptz not null default now())`;
    await sql`insert into xgamer_migration(name,hash) values(${name},${"a".repeat(64)})`;
    const source = "create table gate_d_probe(id integer primary key)";
    const pending = {
      name: "099_test_probe",
      source,
      hash: createHash("sha256").update(source).digest("hex"),
      crlfHash: "",
    };
    const logs: string[] = [];
    const before = await readLedger(sql);
    const check = async () =>
      (await healthReport(offlineArchive)).find((s) => s.title === "Database migrations")!
        .checks[0];

    await assert.rejects(
      applyMigrations(sql, [pending], (line) => logs.push(line)),
      /checksum differs: 006_mcp_oauth/,
    );
    assert.equal(logs.length, 0);
    assert.equal(
      (await sql`select to_regclass('public.gate_d_probe') as probe`)[0].probe,
      null,
    );
    assert.deepEqual(await readLedger(sql), before);
    const mismatch = await check();
    assert.equal(mismatch.level, "error");
    assert.match(mismatch.detail, /checksum differs: 006_mcp_oauth/);

    // Restore the verified value in the disposable ledger and verify the runner
    // handles an external migration without running its (deliberately invalid) file.
    const hash =
      "ae5529b1a747ca3ba6fe30da75ed1d3b368bbb57462a9917c3162468cddde2d1";
    await sql`update xgamer_migration set hash=${hash} where name=${name}`;
    const matched = await check();
    assert.equal(matched.level, "ok");
    assert.match(matched.detail, /1 recognized from another branch/);
    await applyMigrations(
      sql,
      [{ name, hash, source: "not valid sql", crlfHash: "" }, pending],
      (line) => logs.push(line),
    );
    assert.deepEqual(logs, [`Applied ${pending.name}.`]);
    assert.deepEqual(await readLedger(sql), [
      { name, hash },
      { name: pending.name, hash: pending.hash },
    ]);
  },
);

test(
  "Knockout matchups: main admin publishes at once; coordinator changes wait for approval; step back clears them",
  { skip },
  async () => {
    const { execute } = await import("../src/lib/control");
    const { allowed } = await import("../src/lib/access");
    const { HttpError } = await import("../src/lib/api");
    const t = await runningLeague("Matchup Cup", "league_knockout", [
      78, 79, 80, 81, 82,
    ]);
    const [p78, p79, p80, p81, p82] = await Promise.all(
      ["P78", "P79", "P80", "P81", "P82"].map(idOf),
    );
    const save = (extra: Record<string, unknown>) => ({
      action: "matchup_save",
      tournament: t,
      ...extra,
    });
    // Not before the knockout.
    await assert.rejects(
      () => cmd(save({ stageLabel: "Final", player1: p78, player2: p79 })),
      /once the knockout has started/,
    );
    await playAll(t);
    await cmd({ action: "qualify", tournament: t });
    const shown = async () =>
      (await getTournament(t))!.matchups.map(
        (m) => `${m.stage}:${m.player1 === p78 || m.player2 === p78 ? "78" : ""}`,
      );
    const status = async (id: string) =>
      (await sql`select approval_status from knockout_matchups where id=${id}`)[0]
        ?.approval_status ?? "gone";
    // League + Knockout: no matchup yet → the public sees the empty state.
    assert.equal((await getTournament(t))!.matchups.length, 0);

    // Main admin: published immediately, only Top 4 qualifiers, two different players.
    const { id: semi1 } = (await cmd(
      save({ stageLabel: "Semi-Final 1", player1: p78, player2: p81 }),
    )) as { id: string };
    assert.equal(await status(semi1), "published");
    assert.deepEqual(await shown(), ["Semi-Final 1:78"]);
    await assert.rejects(
      () => cmd(save({ stageLabel: "Final", player1: p78, player2: p82 })),
      /Top 4 qualifiers/,
    );
    await assert.rejects(
      () => cmd(save({ stageLabel: "Final", player1: p78, player2: p78 })),
      /two different players/,
    );
    await cmd(
      save({ id: semi1, stageLabel: "Semi-Final 1", player1: p78, player2: p81, sortOrder: 0 }),
    );

    // Coordinator: a proposal is saved as pending and stays off the website.
    const { id: semi2 } = (await asCoordinator(
      save({ stageLabel: "Semi-Final 2", player1: p79, player2: p80 }),
    )) as { id: string };
    assert.equal(await status(semi2), "pending_publish");
    assert.deepEqual(await shown(), ["Semi-Final 1:78"]);
    // ...and can never approve, publish or change a published matchup.
    await assert.rejects(
      () =>
        asCoordinator({ action: "matchup_review", tournament: t, id: semi2, decision: "approve" }),
      forbidden,
    );
    await assert.rejects(
      () =>
        asCoordinator(save({ id: semi1, stageLabel: "Final", player1: p78, player2: p81 })),
      forbidden,
    );
    // The same through the API entry point: review needs the "tournaments"
    // operation, which a coordinator never has.
    const coordinatorActor = {
      ...coordinator,
      operations: ["results"],
      tournaments: ["*"],
    };
    const asCoordinatorApi = async (operation: string, scope: string) => {
      if (!allowed(coordinatorActor, operation as never, scope))
        throw new HttpError(403, "Not allowed.");
      return coordinatorActor;
    };
    await assert.rejects(
      () =>
        execute(
          { action: "matchup_review", tournament: t, id: semi2, decision: "approve" },
          asCoordinatorApi,
        ),
      forbidden,
    );
    // A coordinator edits their own pending proposal.
    await asCoordinator(
      save({ id: semi2, stageLabel: "Semi-Final 2", player1: p80, player2: p79 }),
    );
    assert.equal(await status(semi2), "pending_publish");
    // Main admin approves: it appears on the website.
    await cmd({ action: "matchup_review", tournament: t, id: semi2, decision: "approve" });
    assert.equal(await status(semi2), "published");
    assert.deepEqual(await shown(), ["Semi-Final 1:78", "Semi-Final 2:"]);

    // A rejected proposal is removed and never shown.
    const { id: proposal } = (await execute(
      save({ stageLabel: "Final", player1: p78, player2: p79 }),
      asCoordinatorApi,
    )) as { id: string };
    assert.equal(await status(proposal), "pending_publish");
    await cmd({ action: "matchup_review", tournament: t, id: proposal, decision: "reject" });
    assert.equal(await status(proposal), "gone");
    assert.equal((await shown()).length, 2);

    // A coordinator's removal request keeps the matchup public until approved.
    await asCoordinator({ action: "matchup_delete", tournament: t, id: semi1 });
    assert.equal(await status(semi1), "pending_delete");
    assert.deepEqual(await shown(), ["Semi-Final 1:78", "Semi-Final 2:"]);
    await assert.rejects(
      () => asCoordinator({ action: "matchup_delete", tournament: t, id: semi1 }),
      /already waiting/,
    );
    // Rejecting the removal keeps it published; approving it removes it.
    await cmd({ action: "matchup_review", tournament: t, id: semi1, decision: "reject" });
    assert.equal(await status(semi1), "published");
    await asCoordinator({ action: "matchup_delete", tournament: t, id: semi1 });
    await cmd({ action: "matchup_review", tournament: t, id: semi1, decision: "approve" });
    assert.deepEqual(await shown(), ["Semi-Final 2:"]);
    // Main admin deletes directly.
    await cmd({ action: "matchup_delete", tournament: t, id: semi2 });
    assert.deepEqual(await shown(), []);

    // Everything is in the activity log.
    const log = (
      await sql`select summary from audit_event where tournament_id=${t} and action like 'matchup_%' order by id`
    ).map((l) => l.summary);
    for (const s of [
      "Published knockout matchup",
      "Edited knockout matchup",
      "Proposed knockout matchup (awaiting main-admin approval)",
      "Approved and published proposed knockout matchup",
      "Rejected proposed knockout matchup",
      "Requested removal of knockout matchup (stays public until a main admin approves)",
      "Approved removal of knockout matchup",
      "Deleted knockout matchup",
    ])
      assert(log.includes(s), s);

    // Step back Knockout → League deletes the matchups in the same transaction.
    await cmd(save({ stageLabel: "Final", player1: p78, player2: p79 }));
    await asCoordinator(save({ stageLabel: "3rd Place", player1: p80, player2: p81 }));
    await cmd({ action: "step_back", tournament: t, from: "knockout", reason: REASON });
    assert.equal(
      (await sql`select count(*)::int n from knockout_matchups where tournament_id=${t}`)[0].n,
      0,
    );
    const [back] =
      await sql`select before_value from audit_event where tournament_id=${t} and action='step_back' order by id desc limit 1`;
    assert.equal(back.before_value.matchups.length, 2);
    // Matchups need the knockout again.
    await assert.rejects(
      () => cmd(save({ stageLabel: "Final", player1: p78, player2: p79 })),
      /once the knockout has started/,
    );
  },
);

test(
  "Dual crown: League Winner and Knockout Cup are separate honours, counted in careers only once completed",
  { skip },
  async () => {
    const { getRecords } = await import("../src/lib/records");
    const { getChampionsTournament } = await import("../src/lib/champions");
    const t = await runningLeague("Crown Cup", "league_knockout", [
      83, 84, 85, 97, 98,
    ]);
    const [p83, p84, p85] = await Promise.all(["P83", "P84", "P85"].map(idOf));
    await playAll(t); // P83 tops the league
    await cmd({ action: "qualify", tournament: t });
    const code83 = await codeOf("P83");
    const honours = async () => {
      const profile = (await getProfile(code83))!;
      const record = (await getRecords())!.players.find((p) => p.id === p83)!;
      return {
        gold: profile.trophies.gold,
        leagueWinner: profile.trophies.leagueWinner,
        careerLeagueWinner: profile.career.find((c) => c.id === t)!.leagueWinner,
        titles: record.titles,
        leagueWins: record.leagueWins,
        hall: (await getRecords())!.hall.find((h) => h.id === t)?.leagueWinner?.name ?? null,
        champions: (await getChampionsTournament(t))!.leagueWinner,
      };
    };
    // During the knockout: League Winner on the live tournament (and so the
    // homepage), but not in any career total, ranking or Hall of Fame.
    const live = (await getTournament(t))!;
    assert.equal(live.leagueWinner, p83);
    assert.equal(live.qualified.length, 4);
    assert(
      (await listTournaments())!.live.some((x) => x.id === t && x.status === "knockout"),
    );
    assert.deepEqual(await honours(), {
      gold: 0,
      leagueWinner: 0,
      careerLeagueWinner: false,
      titles: 0,
      leagueWins: 0,
      hall: null,
      champions: null,
    });

    // P83 also wins the cup: 1 Champion + 1 League Winner, never 2 titles.
    await cmd({ action: "podium", tournament: t, places: [p83, p84, p85] });
    await cmd({ action: "complete", tournament: t });
    assert.deepEqual(await honours(), {
      gold: 1,
      leagueWinner: 1,
      careerLeagueWinner: true,
      titles: 1,
      leagueWins: 1,
      hall: "P83",
      champions: code83,
    });
    const done = (await getTournament(t))!;
    assert.deepEqual(done.podium, [p83, p84, p85]);
    assert.equal(done.leagueWinner, p83);
    // Player Hub (/dashboard) reads the same separate counts.
    const { hubData } = await import("../src/lib/player-account");
    const [row83] =
      await sql`select id,public_no,gaming_name,team_name,display_nickname,nickname_locked,efootball_cipher from player where id=${p83}`;
    const hub = await hubData(row83 as never);
    assert.equal(hub.career!.trophies.gold, 1);
    assert.equal(hub.career!.trophies.leagueWinner, 1);

    // Stepping back hides both honours again at once; careers are untouched.
    await cmd({ action: "step_back", tournament: t, from: "completed", reason: REASON });
    const back = await honours();
    assert.equal(back.gold, 0);
    assert.equal(back.leagueWinner, 0);
    assert.equal(back.leagueWins, 0);
    assert.equal((await getTournament(t))!.leagueWinner, p83, "still shown live");
    await cmd({ action: "complete", tournament: t });
    assert.equal((await honours()).leagueWinner, 1);

    // League only: the champion is the only honour, no separate League Winner.
    const [league] = await sql`select id from tournament where name='Table League'`;
    const leagueOnly = (await getTournament(league.id))!;
    assert.equal(leagueOnly.leagueWinner, null);
    const code60 = await codeOf("P60");
    assert.equal((await getProfile(code60))!.trophies.leagueWinner, 0);
    assert.equal(
      (await getRecords())!.players.find((p) => p.code === code60)!.leagueWins,
      0,
    );
  },
);

// Kept last, with one health report at the very end: on the local PGlite
// harness a health report can desync the single shared session (seen on main
// too); CI's real PostgreSQL is unaffected.
test(
  "System Health: a draft podium during the knockout is not a warning; a finished tournament missing a place is",
  { skip },
  async () => {
    const knockoutCup = async (name: string, numbers: number[]) => {
      const t = await newOpenCup(name);
      await configure(t, { format: "knockout" });
      for (const i of numbers) await join(t, i, `10.8.${i}.1`);
      const all = await apps(t);
      await cmd({
        action: "review",
        tournament: t,
        status: "approved",
        verified: true,
        items: all.map(({ id, revision }) => ({ id, revision })),
      });
      await cmd({ action: "registration", tournament: t, open: false });
      await cmd({ action: "start", tournament: t });
      const ids = (await apps(t)).map((a) => a.player_id);
      await cmd({ action: "podium", tournament: t, places: ids.slice(0, 3) });
      return t;
    };
    // Knockout running, positions saved as a draft: normal, not reported.
    await knockoutCup("Draft Podium Cup", [72, 73, 74]);
    // Finished, then a place goes missing (as in older data): reported.
    const short = await knockoutCup("Short Podium Cup", [75, 95, 96]);
    await cmd({ action: "complete", tournament: short });
    await sql`delete from podium where tournament_id=${short} and place=3`;
    const { healthReport } = await import("../src/lib/health");
    const checks = (await healthReport(offlineArchive)).flatMap((s) => s.checks);
    const items = (title: string) =>
      checks.find((c) => c.title === title)?.items ?? [];
    assert(!items(PENDING_CHECK).includes("Draft Podium Cup"));
    assert(!items(FINISHED_CHECK).includes("Draft Podium Cup"));
    assert(items(FINISHED_CHECK).includes("Short Podium Cup"));
    for (const done of ["Lifecycle Cup Renamed", "Table League", "November Cup"])
      assert(!items(FINISHED_CHECK).includes(done), done);
  },
);
