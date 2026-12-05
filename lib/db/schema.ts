/**
 * Monitoring registry schema (PostgreSQL).
 *
 * Design notes
 * - Every row uses a UUID primary key as its stable identifier.
 * - `owner_id` is a free-form text column so user accounts can be attached in a
 *   later milestone without a data migration. NULL means "system-owned".
 * - Private keys are never stored here; only public certificate metadata.
 * - `lease_*` columns implement row leases so overlapping scheduler runs can
 *   never process the same domain or notification at the same time.
 */
import {
  boolean,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core"

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}

/** pending | valid | expiring | expired | invalid | error */
export type DomainStatus = "pending" | "valid" | "expiring" | "expired" | "invalid" | "error"

export const monitoredDomains = pgTable(
  "monitored_domains",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: text("owner_id"),
    hostname: text("hostname").notNull(),
    port: integer("port").notNull().default(443),
    label: text("label"),
    enabled: boolean("enabled").notNull().default(true),

    // Current state
    status: text("status").$type<DomainStatus>().notNull().default("pending"),
    issuer: text("issuer"),
    subject: text("subject"),
    fingerprintSha256: text("fingerprint_sha256"),
    serialNumber: text("serial_number"),
    validFrom: timestamp("valid_from", { withTimezone: true }),
    validTo: timestamp("valid_to", { withTimezone: true }),
    daysRemaining: integer("days_remaining"),
    hostnameMatch: boolean("hostname_match"),
    chainTrusted: boolean("chain_trusted"),
    tlsVersion: text("tls_version"),
    ipAddress: text("ip_address"),

    // Scheduling
    checkIntervalMinutes: integer("check_interval_minutes").notNull().default(1440),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
    nextCheckAt: timestamp("next_check_at", { withTimezone: true }).notNull().defaultNow(),

    // Errors (a monitoring error is never an "expired" certificate)
    lastErrorCode: text("last_error_code"),
    lastError: text("last_error"),
    lastErrorAt: timestamp("last_error_at", { withTimezone: true }),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),

    // Notification preferences
    notifyEnabled: boolean("notify_enabled").notNull().default(true),
    /** Days before expiry to notify at; 0 = "expired". NULL = use NOTIFY_THRESHOLDS. */
    notifyThresholds: integer("notify_thresholds").array(),

    // Lease held by a monitoring run while it checks this domain
    leaseOwner: uuid("lease_owner"),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),

    ...timestamps,
  },
  (t) => [
    unique("monitored_domains_owner_host_port").on(t.ownerId, t.hostname, t.port).nullsNotDistinct(),
    index("monitored_domains_due_idx").on(t.enabled, t.nextCheckAt),
    index("monitored_domains_owner_idx").on(t.ownerId),
  ],
)

export const domainRecipients = pgTable(
  "domain_recipients",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    domainId: uuid("domain_id")
      .notNull()
      .references(() => monitoredDomains.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("domain_recipients_domain_email").on(t.domainId, t.email)],
)

export type RunStatus = "running" | "completed" | "failed"

export const monitoringRuns = pgTable(
  "monitoring_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    trigger: text("trigger").notNull(), // cron | manual | cli | test
    status: text("status").$type<RunStatus>().notNull().default("running"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    domainsChecked: integer("domains_checked").notNull().default(0),
    domainsSucceeded: integer("domains_succeeded").notNull().default(0),
    domainsFailed: integer("domains_failed").notNull().default(0),
    notificationsQueued: integer("notifications_queued").notNull().default(0),
    notificationsSent: integer("notifications_sent").notNull().default(0),
    notificationsFailed: integer("notifications_failed").notNull().default(0),
    timeBudgetExhausted: boolean("time_budget_exhausted").notNull().default(false),
    error: text("error"),
  },
  (t) => [index("monitoring_runs_started_idx").on(t.startedAt)],
)

export type CheckOutcome = "success" | "error"

/** One row per domain check — the audit trail behind `monitored_domains`. */
export const checkResults = pgTable(
  "check_results",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    domainId: uuid("domain_id")
      .notNull()
      .references(() => monitoredDomains.id, { onDelete: "cascade" }),
    runId: uuid("run_id").references(() => monitoringRuns.id, { onDelete: "set null" }),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
    durationMs: integer("duration_ms").notNull(),
    outcome: text("outcome").$type<CheckOutcome>().notNull(),
    status: text("status").$type<DomainStatus>().notNull(),
    fingerprintSha256: text("fingerprint_sha256"),
    validTo: timestamp("valid_to", { withTimezone: true }),
    daysRemaining: integer("days_remaining"),
    ipAddress: text("ip_address"),
    errorCode: text("error_code"),
    error: text("error"),
  },
  (t) => [index("check_results_domain_idx").on(t.domainId, t.checkedAt)],
)

export type NotificationStatus = "pending" | "sending" | "sent" | "failed"
export type Severity = "info" | "warning" | "critical" | "expired"

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    domainId: uuid("domain_id")
      .notNull()
      .references(() => monitoredDomains.id, { onDelete: "cascade" }),
    recipient: text("recipient").notNull(),
    /** Threshold in days that triggered this notification; 0 = expired. */
    thresholdDays: integer("threshold_days").notNull(),
    severity: text("severity").$type<Severity>().notNull(),
    // Identifies the certificate validity period this notification belongs to.
    certFingerprint: text("cert_fingerprint").notNull(),
    certValidTo: timestamp("cert_valid_to", { withTimezone: true }).notNull(),
    // Snapshot used to render the email
    hostname: text("hostname").notNull(),
    issuer: text("issuer"),
    daysRemaining: integer("days_remaining").notNull(),

    status: text("status").$type<NotificationStatus>().notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(5),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).defaultNow(),
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
    lastError: text("last_error"),
    providerMessageId: text("provider_message_id"),
    providerResponse: text("provider_response"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    queuedByRun: uuid("queued_by_run").references(() => monitoringRuns.id, { onDelete: "set null" }),
    leaseOwner: uuid("lease_owner"),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    // The core duplicate guard: one notification per certificate, threshold and recipient.
    unique("notifications_once_per_cert_threshold").on(
      t.domainId,
      t.certFingerprint,
      t.thresholdDays,
      t.recipient,
    ),
    index("notifications_due_idx").on(t.status, t.nextAttemptAt),
  ],
)

export type AttemptOutcome = "sent" | "failed"

export const notificationAttempts = pgTable(
  "notification_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    notificationId: uuid("notification_id")
      .notNull()
      .references(() => notifications.id, { onDelete: "cascade" }),
    runId: uuid("run_id").references(() => monitoringRuns.id, { onDelete: "set null" }),
    attemptNumber: integer("attempt_number").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }).notNull(),
    outcome: text("outcome").$type<AttemptOutcome>().notNull(),
    permanent: boolean("permanent").notNull().default(false),
    smtpResponse: text("smtp_response"),
    error: text("error"),
  },
  (t) => [index("notification_attempts_notification_idx").on(t.notificationId)],
)

// ── Accounts ───────────────────────────────────────────────────────────────

/**
 * Customer accounts. Sign-in is by emailed one-time link, so there is no
 * password column. `monitored_domains.owner_id` holds `users.id` (as text) for
 * domains a user added; NULL owner means the domain belongs to the platform.
 */
export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Always stored lowercased. */
    email: text("email").notNull(),
    /** Per-user override of FREE_DOMAIN_LIMIT; NULL = default. */
    domainLimit: integer("domain_limit"),
    disabled: boolean("disabled").notNull().default(false),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [unique("users_email").on(t.email), index("users_created_idx").on(t.createdAt)],
)

/** One-time sign-in links. Only a SHA-256 hash of the token is stored. */
export const loginTokens = pgTable(
  "login_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("login_tokens_hash").on(t.tokenHash), index("login_tokens_email_idx").on(t.email, t.createdAt)],
)

/** Server-side sessions, so a session can be revoked. Only a hash of the cookie value is stored. */
export const userSessions = pgTable(
  "user_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("user_sessions_hash").on(t.tokenHash), index("user_sessions_user_idx").on(t.userId)],
)

/** One row per user per UTC day they were active: the basis for DAU/MAU. */
export const userActivityDays = pgTable(
  "user_activity_days",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.day] }), index("user_activity_days_day_idx").on(t.day)],
)

// ── Usage analytics ────────────────────────────────────────────────────────

export type UsageEventType = "certificate_issued" | "ssl_check"

/**
 * Product usage from the public tools. Records the domain and time only:
 * never certificates, keys or IP addresses.
 */
export const usageEvents = pgTable(
  "usage_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    type: text("type").$type<UsageEventType>().notNull(),
    domain: text("domain"),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("usage_events_type_created_idx").on(t.type, t.createdAt)],
)

export const schema = {
  users,
  loginTokens,
  userSessions,
  userActivityDays,
  usageEvents,
  monitoredDomains,
  domainRecipients,
  monitoringRuns,
  checkResults,
  notifications,
  notificationAttempts,
}

export type MonitoredDomain = typeof monitoredDomains.$inferSelect
export type Notification = typeof notifications.$inferSelect
export type MonitoringRun = typeof monitoringRuns.$inferSelect
export type User = typeof users.$inferSelect
