CREATE TABLE "check_results" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"domain_id" uuid NOT NULL,
	"run_id" uuid,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"duration_ms" integer NOT NULL,
	"outcome" text NOT NULL,
	"status" text NOT NULL,
	"fingerprint_sha256" text,
	"valid_to" timestamp with time zone,
	"days_remaining" integer,
	"ip_address" text,
	"error_code" text,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "domain_recipients" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"domain_id" uuid NOT NULL,
	"email" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "domain_recipients_domain_email" UNIQUE("domain_id","email")
);
--> statement-breakpoint
CREATE TABLE "monitored_domains" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text,
	"hostname" text NOT NULL,
	"port" integer DEFAULT 443 NOT NULL,
	"label" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"issuer" text,
	"subject" text,
	"fingerprint_sha256" text,
	"serial_number" text,
	"valid_from" timestamp with time zone,
	"valid_to" timestamp with time zone,
	"days_remaining" integer,
	"hostname_match" boolean,
	"chain_trusted" boolean,
	"tls_version" text,
	"ip_address" text,
	"check_interval_minutes" integer DEFAULT 1440 NOT NULL,
	"last_checked_at" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"next_check_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_error_code" text,
	"last_error" text,
	"last_error_at" timestamp with time zone,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"notify_enabled" boolean DEFAULT true NOT NULL,
	"notify_thresholds" integer[],
	"lease_owner" uuid,
	"lease_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "monitored_domains_owner_host_port" UNIQUE NULLS NOT DISTINCT("owner_id","hostname","port")
);
--> statement-breakpoint
CREATE TABLE "monitoring_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"trigger" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"domains_checked" integer DEFAULT 0 NOT NULL,
	"domains_succeeded" integer DEFAULT 0 NOT NULL,
	"domains_failed" integer DEFAULT 0 NOT NULL,
	"notifications_queued" integer DEFAULT 0 NOT NULL,
	"notifications_sent" integer DEFAULT 0 NOT NULL,
	"notifications_failed" integer DEFAULT 0 NOT NULL,
	"time_budget_exhausted" boolean DEFAULT false NOT NULL,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "notification_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"notification_id" uuid NOT NULL,
	"run_id" uuid,
	"attempt_number" integer NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone NOT NULL,
	"outcome" text NOT NULL,
	"permanent" boolean DEFAULT false NOT NULL,
	"smtp_response" text,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"domain_id" uuid NOT NULL,
	"recipient" text NOT NULL,
	"threshold_days" integer NOT NULL,
	"severity" text NOT NULL,
	"cert_fingerprint" text NOT NULL,
	"cert_valid_to" timestamp with time zone NOT NULL,
	"hostname" text NOT NULL,
	"issuer" text,
	"days_remaining" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now(),
	"last_attempt_at" timestamp with time zone,
	"last_error" text,
	"provider_message_id" text,
	"provider_response" text,
	"sent_at" timestamp with time zone,
	"queued_by_run" uuid,
	"lease_owner" uuid,
	"lease_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notifications_once_per_cert_threshold" UNIQUE("domain_id","cert_fingerprint","threshold_days","recipient")
);
--> statement-breakpoint
ALTER TABLE "check_results" ADD CONSTRAINT "check_results_domain_id_monitored_domains_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."monitored_domains"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "check_results" ADD CONSTRAINT "check_results_run_id_monitoring_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."monitoring_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "domain_recipients" ADD CONSTRAINT "domain_recipients_domain_id_monitored_domains_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."monitored_domains"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_attempts" ADD CONSTRAINT "notification_attempts_notification_id_notifications_id_fk" FOREIGN KEY ("notification_id") REFERENCES "public"."notifications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_attempts" ADD CONSTRAINT "notification_attempts_run_id_monitoring_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."monitoring_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_domain_id_monitored_domains_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."monitored_domains"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_queued_by_run_monitoring_runs_id_fk" FOREIGN KEY ("queued_by_run") REFERENCES "public"."monitoring_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "check_results_domain_idx" ON "check_results" USING btree ("domain_id","checked_at");--> statement-breakpoint
CREATE INDEX "monitored_domains_due_idx" ON "monitored_domains" USING btree ("enabled","next_check_at");--> statement-breakpoint
CREATE INDEX "monitored_domains_owner_idx" ON "monitored_domains" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "monitoring_runs_started_idx" ON "monitoring_runs" USING btree ("started_at");--> statement-breakpoint
CREATE INDEX "notification_attempts_notification_idx" ON "notification_attempts" USING btree ("notification_id");--> statement-breakpoint
CREATE INDEX "notifications_due_idx" ON "notifications" USING btree ("status","next_attempt_at");