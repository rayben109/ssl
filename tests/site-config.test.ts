import { afterEach, describe, expect, it, vi } from "vitest"

async function load() {
  vi.resetModules()
  return (await import("@/lib/site-config")).siteConfig
}

describe("site URL", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("uses NEXT_PUBLIC_APP_URL when NEXT_PUBLIC_SITE_URL is not set", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "")
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://ssl.example.com/")
    expect((await load()).url).toBe("https://ssl.example.com")
  })

  it("prefers NEXT_PUBLIC_SITE_URL over NEXT_PUBLIC_APP_URL", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://site.example.com")
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.example.com")
    expect((await load()).url).toBe("https://site.example.com")
  })

  it("falls back to the default", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "")
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "")
    expect((await load()).url).toBe("https://codeeit.co.tz")
  })
})
