import pg from "pg";
import type { Pool as PgPool, QueryResult, QueryResultRow } from "pg";
const { Pool } = pg;

declare global {
  // eslint-disable-next-line no-var
  var __tomatoPgPool: PgPool | undefined;
}

export function getPool(): PgPool | null {
  const databaseUrl = process.env.DATABASE_URL || "";
  if (!databaseUrl) {
    return null;
  }
  if (!global.__tomatoPgPool) {
    const isLocal =
      databaseUrl.includes("localhost") ||
      databaseUrl.includes("127.0.0.1");
    global.__tomatoPgPool = new Pool({
      connectionString: databaseUrl,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
      ssl: isLocal ? undefined : { rejectUnauthorized: false },
    });
  }
  return global.__tomatoPgPool;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<QueryResult<T>> {
  const pool = getPool();
  if (!pool) {
    throw new Error(
      "DATABASE_URL is not configured. Set DATABASE_URL in .env to use PostgreSQL."
    );
  }
  return pool.query<T>(text, params);
}
