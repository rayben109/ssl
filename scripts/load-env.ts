/** Load .env.local then .env (like Next.js does) for CLI scripts. Existing env vars win. */
import { existsSync } from "node:fs"

for (const file of [".env.local", ".env"]) {
  if (existsSync(file)) {
    try {
      process.loadEnvFile(file)
    } catch {
      /* Node < 20.12: rely on the real environment */
    }
  }
}
