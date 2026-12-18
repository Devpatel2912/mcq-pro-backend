import "dotenv/config";
import pg from "pg";
import { PGlite } from "@electric-sql/pglite";
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { logger, errorCode } from "../utils/logger.js";
import bcrypt from "bcrypt";
import { randomBytes } from "node:crypto";
export const env = process.env;
const origin = env.FRONTEND_URL || "http://localhost:5173";
export const origins =
  origin === "http://localhost:5173"
    ? [origin, "http://127.0.0.1:5173"]
    : [origin];
const pool = env.DATABASE_URL
  ? new pg.Pool({ connectionString: env.DATABASE_URL })
  : null;
const local = pool ? null : new PGlite(env.DATA_DIR || ".data");
pool?.on("error", (error) => {
  logger.error("Idle PostgreSQL connection failed", { code: errorCode(error) });
});
type Connection = {
  query: (sql: string, args: any[]) => Promise<{ rows: any[] }>;
};
const scope = new AsyncLocalStorage<Connection>();
export async function rows(sql: string, ...args: any[]): Promise<any[]> {
  const db: Connection = scope.getStore() || pool || local!;
  return (await db.query(sql, args)).rows;
}
export async function one(sql: string, ...args: any[]) {
  return (await rows(sql, ...args))[0];
}
export async function transaction<T>(work: () => Promise<T>) {
  if (local) return local.transaction((tx) => scope.run(tx, work));
  const c = await pool!.connect();
  try {
    await c.query("begin");
    const result = await scope.run(c, work);
    await c.query("commit");
    return result;
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
}
export async function init() {
  const migrations = readdirSync("src/migrations")
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of migrations) {
    const sql = readFileSync("src/migrations/" + file, "utf8");
    if (local) await local.exec(sql);
    else await pool!.query(sql);
  }
  const createMigrationsTable =
    "create table if not exists schema_migrations(name text primary key, applied_at timestamptz default now())";
  if (local) await local.exec(createMigrationsTable);
  else await pool!.query(createMigrationsTable);
  for (const file of migrations) {
    await one(
      "insert into schema_migrations(name) values($1) on conflict(name) do nothing",
      file,
    );
  }
  if (!(await one("select id from users where role='admin'"))) {
    const pass = env.ADMIN_PASSWORD || randomBytes(15).toString("base64url");
    if (pass.length < 10)
      throw Error("Use at least 10 characters for ADMIN_PASSWORD");
    await transaction(async () => {
      const created = await one(
        readFileSync("src/db/seed.sql", "utf8"),
        (env.ADMIN_EMAIL || "admin@mcq.local").toLowerCase(),
        await bcrypt.hash(pass, 12),
      );
      if (created && !env.ADMIN_PASSWORD) {
        mkdirSync(".data", { recursive: true });
        const path = ".data/initial-admin-" + Date.now() + ".txt";
        writeFileSync(path, pass, { mode: 0o600, flag: "wx" });
        logger.warn(
          "First admin password saved in " + path + ". Delete after use.",
        );
      }
    });
  }
}
export async function close() {
  await local?.close();
  await pool?.end();
}
