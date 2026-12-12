CREATE TABLE "audit_screenshots" (
	"audit_id" uuid NOT NULL,
	"viewport" text NOT NULL,
	"png" "bytea" NOT NULL,
	CONSTRAINT "audit_screenshots_audit_id_viewport_pk" PRIMARY KEY("audit_id","viewport"),
	CONSTRAINT "audit_screenshot_viewport" CHECK ("audit_screenshots"."viewport" in ('desktop', 'mobile')),
	CONSTRAINT "audit_screenshot_bytes" CHECK (octet_length("audit_screenshots"."png") between 24 and 393216)
);
--> statement-breakpoint
ALTER TABLE "audits" ADD COLUMN "idempotency_key" uuid;--> statement-breakpoint
ALTER TABLE "audits" ADD COLUMN "fixture" text;--> statement-breakpoint
ALTER TABLE "audits" ADD COLUMN "attempt" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "audit_screenshots" ADD CONSTRAINT "audit_screenshots_audit_id_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."audits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "audits_owner_idempotency_idx" ON "audits" USING btree ("owner_id","idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "audits_owner_active_idx" ON "audits" USING btree ("owner_id") WHERE "audits"."fixture" is not null and "audits"."status" in ('QUEUED', 'RUNNING');--> statement-breakpoint
ALTER TABLE "audits" ADD CONSTRAINT "audits_controlled_fixture" CHECK ("audits"."fixture" in ('baseline', 'issues'));