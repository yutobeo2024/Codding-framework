import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres';
import { migrate as migratePg } from 'drizzle-orm/node-postgres/migrator';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { migrate as migratePglite } from 'drizzle-orm/pglite/migrator';
import pg from 'pg';

export type Db = PgDatabase<PgQueryResultHKT>;

export interface DbHandle {
  db: Db;
  migrate(): Promise<void>;
  close(): Promise<void>;
}

const migrationsFolder = fileURLToPath(new URL('../../../drizzle', import.meta.url));

/** postgres://… là Postgres thật; pglite://<thư mục> là PGlite trên đĩa; pglite:// là PGlite trong bộ nhớ. */
export function createDb(url: string): DbHandle {
  if (url.startsWith('pglite://')) {
    const client = new PGlite(url.slice('pglite://'.length) || undefined);
    const db = drizzlePglite(client);
    return { db, migrate: () => migratePglite(db, { migrationsFolder }), close: () => client.close() };
  }
  const pool = new pg.Pool({ connectionString: url });
  const db = drizzlePg(pool);
  return { db, migrate: () => migratePg(db, { migrationsFolder }), close: () => pool.end() };
}

/** Tên ràng buộc mà câu lệnh vừa vi phạm; undefined nếu là lỗi khác. Drizzle bọc lỗi gốc trong cause. */
export function violatedConstraint(error: unknown): string | undefined {
  const cause = error instanceof Error ? error.cause : undefined;
  if (typeof cause !== 'object' || cause === null || !('constraint' in cause)) return undefined;
  return typeof cause.constraint === 'string' ? cause.constraint : undefined;
}
