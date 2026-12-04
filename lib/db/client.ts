import { drizzle } from "drizzle-orm/postgres-js"
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core"
import postgres from "postgres"
import { schema } from "./schema"

/**
 * Any Drizzle Postgres database built with our schema. Production uses
 * postgres.js; tests plug in PGlite or a throwaway Postgres instance.
 */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>

let cached: { db: Db; close: () => Promise<void> } | null = null

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL)
}

export function createDb(url: string, { max = 5 } = {}) {
  const client = postgres(url, {
    max,
    idle_timeout: 20,
    connect_timeout: 10,
    // Serverless poolers (Neon, Supabase, PgBouncer) don't support prepared statements
    prepare: process.env.DATABASE_PREPARE === "true",
    onnotice: () => {},
  })
  const db = drizzle(client, { schema }) as unknown as Db
  return { db, close: () => client.end({ timeout: 5 }) }
}

/** Shared connection for route handlers (reused across warm invocations). */
export function getDb(): Db {
  if (!cached) {
    const url = process.env.DATABASE_URL
    if (!url) {
      throw new Error("DATABASE_URL is not configured. Monitoring features require PostgreSQL.")
    }
    cached = createDb(url)
  }
  return cached.db
}
