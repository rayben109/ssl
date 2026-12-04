/**
 * Test databases.
 * - Default: PGlite (Postgres compiled to WASM, in-process, no setup).
 * - Set TEST_DATABASE_URL (a superuser URL to a disposable server) to run the
 *   same tests against real PostgreSQL; each test file gets its own database.
 */
import { randomBytes } from "node:crypto"
import path from "node:path"
import type { Db } from "@/lib/db/client"
import { schema } from "@/lib/db/schema"

const migrationsFolder = path.resolve(__dirname, "../../drizzle")

export interface TestDb {
  db: Db
  kind: "pglite" | "postgres"
  close: () => Promise<void>
}

export async function createTestDb(): Promise<TestDb> {
  const url = process.env.TEST_DATABASE_URL
  if (url) {
    const postgres = (await import("postgres")).default
    const { drizzle } = await import("drizzle-orm/postgres-js")
    const { migrate } = await import("drizzle-orm/postgres-js/migrator")
    const name = `ssl_test_${randomBytes(6).toString("hex")}`
    const admin = postgres(url, { max: 1, onnotice: () => {} })
    await admin.unsafe(`CREATE DATABASE ${name}`)
    const dbUrl = new URL(url)
    dbUrl.pathname = `/${name}`
    const client = postgres(dbUrl.toString(), { max: 10, onnotice: () => {} })
    const db = drizzle(client, { schema })
    await migrate(db, { migrationsFolder })
    return {
      db: db as unknown as Db,
      kind: "postgres",
      close: async () => {
        await client.end({ timeout: 5 })
        await admin.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
        await admin.end({ timeout: 5 })
      },
    }
  }

  const { PGlite } = await import("@electric-sql/pglite")
  const { drizzle } = await import("drizzle-orm/pglite")
  const { migrate } = await import("drizzle-orm/pglite/migrator")
  const client = new PGlite()
  const db = drizzle(client, { schema })
  await migrate(db, { migrationsFolder })
  return { db: db as unknown as Db, kind: "pglite", close: () => client.close() }
}
