import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { sql } from "drizzle-orm";

const dir = mkdtempSync(join(tmpdir(), "anicore-transaction-"));
const previousUrl = process.env.DATABASE_URL;
process.env.DATABASE_URL = `file:${join(dir, "transaction.db")}`;

const { closeDb, db, migrateDatabase } = await import("./index");

beforeAll(migrateDatabase);
afterAll(async () => {
  await closeDb();
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // Windows can hold the database file briefly after close; it is in tmpdir.
  }
  if (previousUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = previousUrl;
});

const insertRun = sql`INSERT INTO sync_runs (provider, kind, status) VALUES ('anilist', 'test', 'done')`;
const countRuns = async () =>
  (await db.all<{ n: number }>(sql`SELECT count(*) AS n FROM sync_runs`))[0]!.n;

test("a transaction SQLite refuses as busy is rolled back and run again once", async () => {
  let attempts = 0;
  const result = await db.transaction(async (tx) => {
    attempts++;
    await tx.run(insertRun);
    if (attempts === 1)
      throw Object.assign(new Error("cannot commit transaction - SQL statements in progress"), {
        code: "SQLITE_BUSY",
      });
    return "stored";
  });
  expect(result).toBe("stored");
  expect(attempts).toBe(2);
  expect(await countRuns()).toBe(1);
});

test("other failures roll back without a retry", async () => {
  let attempts = 0;
  await expect(
    db.transaction(async (tx) => {
      attempts++;
      await tx.run(insertRun);
      throw new Error("invalid evidence");
    }),
  ).rejects.toThrow("invalid evidence");
  expect(attempts).toBe(1);
  expect(await countRuns()).toBe(1);
});
