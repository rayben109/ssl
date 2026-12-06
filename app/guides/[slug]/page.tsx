import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowLeft, ArrowRight, BellRing, KeyRound, SearchCheck } from "lucide-react"
import { CodeBlock } from "@/components/ssl/code-block"
import { Footer } from "@/components/ssl/footer"
import { guideIcons } from "@/components/ssl/guide-icons"
import { Navbar } from "@/components/ssl/navbar"
import { fileDescriptions, getGuide, guides } from "@/lib/ssl/guides"
import { siteConfig } from "@/lib/site-config"

type Props = { params: Promise<{ slug: string }> }

export const dynamicParams = false

export function generateStaticParams() {
  return guides.map((g) => ({ slug: g.slug }))
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const guide = getGuide((await params).slug)
  if (!guide) return {}
  const title = `Install an SSL certificate on ${guide.name} - ${siteConfig.name}`
  return {
    title,
    description: guide.summary,
    alternates: { canonical: `/guides/${guide.slug}` },
    openGraph: { title, description: guide.summary, url: `/guides/${guide.slug}` },
  }
}

/** Renders `code` and **bold** inside guide text. */
function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).map((part, i) => {
        if (part.startsWith("`") && part.endsWith("`")) {
          return (
            <code key={i} className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[0.85em] text-foreground">
              {part.slice(1, -1)}
            </code>
          )
        }
        if (part.startsWith("**") && part.endsWith("**")) {
          return (
            <strong key={i} className="font-semibold text-foreground">
              {part.slice(2, -2)}
            </strong>
          )
        }
        return part
      })}
    </>
  )
}

export default async function GuidePage({ params }: Props) {
  const guide = getGuide((await params).slug)
  if (!guide) notFound()
  const Icon = guideIcons[guide.icon]
  const others = guides.filter((g) => g.slug !== guide.slug)

  return (
    <div className="flex min-h-screen flex-col">
      <Navbar />
      <main className="flex-1">
        <article className="mx-auto max-w-3xl px-4 py-12 sm:px-6 sm:py-16">
          <Link
            href="/ssl-generator#guides"
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            All installation guides
          </Link>

          <header className="mt-6 flex items-start gap-4">
            <div className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent">
              <Icon className="size-6" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-balance text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
                Install an SSL certificate on {guide.name}
              </h1>
              <p className="mt-3 text-pretty text-lg text-muted-foreground">{guide.intro}</p>
            </div>
          </header>

          <section aria-labelledby="before" className="mt-10 rounded-xl border border-border bg-card/50 p-5 sm:p-6">
            <h2 id="before" className="text-lg font-semibold text-foreground">
              Before you start
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">
              <Link href="/ssl-generator#generator" className="font-medium text-accent hover:underline">
                Generate your certificate
              </Link>{" "}
              and keep the files from its last step. You need:
            </p>
            <ul className="mt-4 grid gap-2 sm:grid-cols-2">
              {guide.files.map((file) => (
                <li key={file} className="rounded-lg border border-border/60 bg-background/60 px-3 py-2">
                  <code className="font-mono text-sm text-foreground">{file}</code>
                  <span className="block text-xs text-muted-foreground">{fileDescriptions[file]}</span>
                </li>
              ))}
            </ul>
            <p className="mt-4 flex items-start gap-2 text-sm text-muted-foreground">
              <KeyRound className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden="true" />
              <span>
                Treat <code className="font-mono text-foreground">private.key</code> like a password: don’t email it or
                paste it anywhere except your own server or hosting panel.
              </span>
            </p>
          </section>

          <section aria-labelledby="steps" className="mt-12">
            <h2 id="steps" className="text-2xl font-semibold tracking-tight text-foreground">
              Steps
            </h2>
            <ol className="mt-6 flex flex-col gap-8">
              {guide.steps.map((step, i) => (
                <li key={step.title} className="flex gap-4">
                  <span
                    className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-semibold text-accent-foreground"
                    aria-hidden="true"
                  >
                    {i + 1}
                  </span>
                  <div className="min-w-0 flex-1 pt-1">
                    <h3 className="font-semibold text-foreground">{step.title}</h3>
                    {step.body && (
                      <p className="mt-2 leading-relaxed text-muted-foreground">
                        <Rich text={step.body} />
                      </p>
                    )}
                    {step.code && (
                      <div className="mt-3">
                        <CodeBlock text={step.code.text} label={step.code.label} />
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ol>
            {guide.steps.some((s) => s.code?.text.includes("example.com")) && (
              <p className="mt-6 text-sm text-muted-foreground">
                Replace <code className="font-mono text-foreground">example.com</code> with your own domain.
              </p>
            )}
          </section>

          <section aria-labelledby="verify" className="mt-12 grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-border bg-card/50 p-5">
              <SearchCheck className="size-5 text-accent" aria-hidden="true" />
              <h2 id="verify" className="mt-3 font-semibold text-foreground">
                Check that it worked
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                Open your site with <code className="font-mono text-foreground">https://</code> and look for the padlock.
                Then run the{" "}
                <Link href="/ssl-generator#checker" className="font-medium text-accent hover:underline">
                  SSL checker
                </Link>{" "}
                to confirm the expiry date and that the full chain is trusted.
              </p>
            </div>
            <div className="rounded-xl border border-border bg-card/50 p-5">
              <BellRing className="size-5 text-accent" aria-hidden="true" />
              <h2 className="mt-3 font-semibold text-foreground">Renew before 90 days</h2>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                Let’s Encrypt certificates last 90 days. Generate a new one and repeat these steps before then.{" "}
                <Link href="/login" className="font-medium text-accent hover:underline">
                  Create a free account
                </Link>{" "}
                to get an email before it expires.
              </p>
            </div>
          </section>

          {guide.troubleshooting.length > 0 && (
            <section aria-labelledby="trouble" className="mt-12">
              <h2 id="trouble" className="text-2xl font-semibold tracking-tight text-foreground">
                Troubleshooting
              </h2>
              <dl className="mt-6 divide-y divide-border rounded-xl border border-border">
                {guide.troubleshooting.map((t) => (
                  <div key={t.problem} className="p-5">
                    <dt className="font-medium text-foreground">{t.problem}</dt>
                    <dd className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                      <Rich text={t.fix} />
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="mt-4 text-sm text-muted-foreground">
                Still stuck?{" "}
                <a href={`mailto:${siteConfig.supportEmail}`} className="font-medium text-accent hover:underline">
                  Email {siteConfig.supportEmail}
                </a>
                .
              </p>
            </section>
          )}

          <nav aria-labelledby="other" className="mt-14 border-t border-border pt-8">
            <h2 id="other" className="text-sm font-medium text-muted-foreground">
              Other platforms
            </h2>
            <ul className="mt-3 flex flex-wrap gap-2">
              {others.map((g) => (
                <li key={g.slug}>
                  <Link
                    href={`/guides/${g.slug}`}
                    className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-sm text-foreground transition-colors hover:border-accent/40 hover:text-accent"
                  >
                    {g.name}
                    <ArrowRight className="size-3.5" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </article>
      </main>
      <Footer />
    </div>
  )
}
