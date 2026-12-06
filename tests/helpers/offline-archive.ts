/**
 * A stand-in for the legacy Sanity archive, so Data health runs offline in
 * tests: no live request, no 10-second timeout, the same answer every run.
 */
import type { LegacyArchive } from "../../src/lib/health";

const team = (id: string, name: string) => ({ _id: id, name, group: null });

export const offlineArchive: LegacyArchive = async () => ({
  teams: [team("t1", "Archive One"), team("t2", "Archive Two")],
  matches: [
    {
      _id: "m1",
      status: "completed",
      stage: "Group Stage",
      homeScore: 2,
      awayScore: 1,
      home: team("t1", "Archive One"),
      away: team("t2", "Archive Two"),
    },
  ],
  available: true,
});
