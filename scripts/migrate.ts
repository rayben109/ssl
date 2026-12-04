/**
 * Apply pending SQL migrations from ./drizzle to DATABASE_URL.
 *   npm run db:migrate
 * Migrations are plain SQL files: review them (and back up production) first.
 */
import "./load-env"
import { drizzle } from "drizzle-orm/postgres-js"
import { migrate } from "drizzle-orm/postgres-js/migrator"
import postgres from "postgres"

async function main() {
  const url = process.env.DATABASE_URL
  if (!url) {
    console.error("DATABASE_URL is not set")
    process.exit(1)
  }
  const client = postgres(url, { max: 1, onnotice: () => {} })
  try {
    const host = new URL(url).host
    console.log(`Applying migrations to ${host} ...`)
    await migrate(drizzle(client), { migrationsFolder: "./drizzle" })
    console.log("Migrations applied.")
  } finally {
    await client.end({ timeout: 5 })
  }
}

main().catch((err) => {
  console.error("Migration failed:", err instanceof Error ? err.message : err)
  process.exit(1)
})
