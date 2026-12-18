ALTER TABLE "audits" DROP CONSTRAINT "audits_controlled_fixture";--> statement-breakpoint
ALTER TABLE "report_spending" ADD COLUMN "counting_mismatch" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "audits" ADD CONSTRAINT "audits_controlled_fixture" CHECK ("audits"."fixture" in ('baseline', 'issues', 'dynamic', 'https_dynamic'));