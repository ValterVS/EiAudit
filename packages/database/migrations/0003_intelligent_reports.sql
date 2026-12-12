CREATE TYPE "public"."diagnosis_status" AS ENUM('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'UNAVAILABLE');--> statement-breakpoint
CREATE TABLE "report_diagnoses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"audit_id" uuid NOT NULL,
	"request_key" uuid NOT NULL,
	"profile" text NOT NULL,
	"mode" text NOT NULL,
	"status" "diagnosis_status" DEFAULT 'QUEUED' NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"version" integer NOT NULL,
	"prompt" text NOT NULL,
	"result" jsonb,
	"evidence_labels" jsonb,
	"error" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"duration_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "report_spending" (
	"report_id" uuid NOT NULL,
	"owner_id" text NOT NULL,
	"attempt" integer NOT NULL,
	"reserved_nanos" bigint NOT NULL,
	"actual_nanos" bigint,
	"usage" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"accounted_at" timestamp with time zone,
	CONSTRAINT "report_spending_report_id_attempt_pk" PRIMARY KEY("report_id","attempt")
);
--> statement-breakpoint
ALTER TABLE "report_diagnoses" ADD CONSTRAINT "report_diagnoses_audit_id_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."audits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "diagnosis_idempotency" ON "report_diagnoses" USING btree ("audit_id","request_key");--> statement-breakpoint
CREATE UNIQUE INDEX "diagnosis_one_active" ON "report_diagnoses" USING btree ("audit_id") WHERE "report_diagnoses"."status" in ('QUEUED', 'RUNNING');--> statement-breakpoint
CREATE INDEX "diagnosis_latest" ON "report_diagnoses" USING btree ("audit_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "report_spending_owner_day" ON "report_spending" USING btree ("owner_id","created_at");