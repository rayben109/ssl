import type { DailyPoint } from "@/lib/admin/analytics"

const fmtDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })

/** A y-axis maximum that reads well: 1, 2, 5, 10, 20, 50… */
function niceMax(n: number) {
  if (n <= 1) return 1
  const p = 10 ** Math.floor(Math.log10(n))
  return [1, 2, 5, 10].map((m) => m * p).find((v) => v >= n) ?? 10 * p
}

/** Keeps the tooltip inside the chart: edge bars anchor it to their own edge. */
function tipAlign(i: number, n: number) {
  if (i < n / 4) return "left-0"
  if (i >= (n * 3) / 4) return "right-0"
  return "left-1/2 -translate-x-1/2"
}

/**
 * Single-series daily bar chart. One series, so no legend: the title names it.
 * Bars start at zero; hovering a day shows its exact value, and screen readers
 * get the same data as a table.
 */
export function DailyBars({ title, total, data, unit }: { title: string; total: React.ReactNode; data: DailyPoint[]; unit: string }) {
  const max = niceMax(Math.max(...data.map((d) => d.value)))
  const mid = Math.floor(data.length / 2)

  return (
    <figure className="rounded-xl border border-border bg-card p-5">
      <figcaption className="flex items-baseline justify-between gap-3">
        <span className="text-sm font-medium text-foreground">{title}</span>
        <span className="text-xs text-muted-foreground">{total}</span>
      </figcaption>

      <div className="mt-4 flex gap-2" aria-hidden="true">
        <div className="flex h-28 flex-col justify-between text-right text-[11px] tabular-nums text-muted-foreground">
          <span>{max}</span>
          <span>0</span>
        </div>
        <div className="relative h-28 flex-1">
          <div className="absolute inset-x-0 top-0 border-t border-dashed border-border" />
          <div className="absolute inset-x-0 bottom-0 border-t border-border" />
          <div className="absolute inset-0 flex items-end gap-[2px]">
            {data.map((d, i) => (
              <div key={d.day} className="group relative flex h-full flex-1 items-end">
                {d.value > 0 && (
                  <div
                    className="w-full rounded-t-[4px] bg-accent transition-opacity group-hover:opacity-80"
                    style={{ height: `${Math.max(2, (d.value / max) * 100)}%` }}
                  />
                )}
                <div className={`pointer-events-none absolute bottom-full z-10 mb-1.5 hidden whitespace-nowrap ${tipAlign(i, data.length)} rounded-md border border-border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-md group-hover:block`}>
                  <span className="tabular-nums font-medium">{d.value}</span> {d.value === 1 ? unit.replace(/s$/, "") : unit} · {fmtDay(d.day)}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="mt-1.5 flex justify-between pl-6 text-[11px] text-muted-foreground" aria-hidden="true">
        <span>{fmtDay(data[0].day)}</span>
        <span>{fmtDay(data[mid].day)}</span>
        <span>{fmtDay(data[data.length - 1].day)}</span>
      </div>

      <table className="sr-only">
        <caption>{title}, by day</caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col">{unit}</th>
          </tr>
        </thead>
        <tbody>
          {data.map((d) => (
            <tr key={d.day}>
              <td>{fmtDay(d.day)}</td>
              <td>{d.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}

/** Monthly active users as a compact bar row with the value above each bar. */
export function MonthlyBars({ data }: { data: { month: string; value: number }[] }) {
  const max = niceMax(Math.max(...data.map((d) => d.value)))
  const label = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" })
  return (
    <figure>
      <div className="flex items-end gap-3" aria-hidden="true">
        {data.map((d, i) => (
          <div key={d.month} className="flex flex-1 flex-col items-center gap-1.5">
            <span className="text-xs tabular-nums text-foreground">{d.value}</span>
            <div className="flex h-28 w-full items-end justify-center">
              <div
                className={`w-full max-w-12 rounded-t-[4px] ${i === data.length - 1 ? "bg-accent" : "bg-accent/45"}`}
                style={{ height: `${d.value ? Math.max(2, (d.value / max) * 100) : 0}%` }}
              />
            </div>
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex gap-3 border-t border-border pt-1.5" aria-hidden="true">
        {data.map((d, i) => (
          <span key={d.month} className="flex-1 text-center text-[11px] text-muted-foreground">
            {label(d.month)}
            {i === data.length - 1 ? " (so far)" : ""}
          </span>
        ))}
      </div>
      <table className="sr-only">
        <caption>Monthly active users</caption>
        <tbody>
          {data.map((d) => (
            <tr key={d.month}>
              <th scope="row">{d.month}</th>
              <td>{d.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}
