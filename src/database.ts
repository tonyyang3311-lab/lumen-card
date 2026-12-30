import { PGlite } from "@electric-sql/pglite";
import { Pool } from "pg";

export type SQL = <T = Record<string, unknown>>(
  sql: string,
  params?: unknown[],
) => Promise<T[]>;
export type Database = {
  transaction: <T>(body: (q: SQL) => Promise<T>) => Promise<T>;
  close: () => Promise<void>;
};
export async function connect(url?: string): Promise<Database> {
  if (!url) {
    const db = new PGlite();
    return {
      transaction: (body) =>
        db.transaction((tx) =>
          body(
            async <T>(text: string, params?: unknown[]) =>
              (await tx.query<T>(text, params)).rows,
          ),
        ),
      close: () => db.close(),
    };
  }
  const db = new Pool({ connectionString: url, max: 8 });
  return {
    async transaction(body) {
      const c = await db.connect();
      try {
        await c.query("BEGIN");
        const result = await body(
          async (text, params) => (await c.query(text, params)).rows,
        );
        await c.query("COMMIT");
        return result;
      } catch (err) {
        await c.query("ROLLBACK");
        throw err;
      } finally {
        c.release();
      }
    },
    close: () => db.end(),
  };
}
export const schema = [
  `CREATE TABLE IF NOT EXISTS wallet (
 id int PRIMARY KEY CHECK(id=1), available int NOT NULL DEFAULT 0 CHECK(available>=0),
 held int NOT NULL DEFAULT 0 CHECK(held>=0),settled int NOT NULL DEFAULT 0 CHECK(settled>=0),
 funded int NOT NULL DEFAULT 0 CHECK(funded BETWEEN 0 AND 100000000),paused boolean NOT NULL DEFAULT false,
 CHECK(available+held+settled=funded))`,
  "INSERT INTO wallet(id) VALUES(1) ON CONFLICT DO NOTHING",
  `CREATE TABLE IF NOT EXISTS payment (
 seq serial PRIMARY KEY,id text UNIQUE NOT NULL,merchant text NOT NULL,cents int NOT NULL CHECK(cents BETWEEN 1 AND 50000),
 state text NOT NULL CHECK(state IN ('pending','held','declined','reversed','settled','refunded')),
 signer text,nonce text,expires bigint,challenge_address text)`,
  `CREATE TABLE IF NOT EXISTS journal (
 seq serial PRIMARY KEY, ref text NOT NULL, kind text NOT NULL CHECK(kind IN ('approve','decline','capture','reverse','refund','fund')),
 merchant text NOT NULL, cents int NOT NULL CHECK(cents>0),delta int NOT NULL,balance int NOT NULL CHECK(balance>=0),
 stamp timestamptz NOT NULL DEFAULT clock_timestamp(),verified boolean NOT NULL DEFAULT false,
 UNIQUE(ref,kind))`,
  "CREATE INDEX IF NOT EXISTS pending_reviews ON journal(seq) WHERE NOT verified",
];
