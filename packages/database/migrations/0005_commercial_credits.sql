CREATE TYPE "public"."credit_kind" AS ENUM('grant', 'reserve', 'consume', 'refund');--> statement-breakpoint
CREATE TABLE "credit_movements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text NOT NULL,
	"audit_id" uuid,
	"request_key" uuid,
	"kind" "credit_kind" NOT NULL,
	"delta" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_movement_valid" CHECK (
    ("credit_movements"."kind" = 'grant' and "credit_movements"."delta" between 1 and 10000 and "credit_movements"."audit_id" is null and "credit_movements"."request_key" is not null) or
    ("credit_movements"."kind" = 'reserve' and "credit_movements"."delta" between -100 and 0 and "credit_movements"."audit_id" is not null) or
    ("credit_movements"."kind" = 'consume' and "credit_movements"."delta" = 0 and "credit_movements"."audit_id" is not null and "credit_movements"."request_key" is null) or
    ("credit_movements"."kind" = 'refund' and "credit_movements"."delta" between 0 and 100 and "credit_movements"."audit_id" is not null and "credit_movements"."request_key" is null)
  )
);
--> statement-breakpoint
CREATE INDEX "credit_owner_history" ON "credit_movements" USING btree ("owner_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "credit_reserve_identity" ON "credit_movements" USING btree ("audit_id") WHERE "credit_movements"."kind" = 'reserve';--> statement-breakpoint
CREATE UNIQUE INDEX "credit_settlement_identity" ON "credit_movements" USING btree ("audit_id") WHERE "credit_movements"."kind" in ('consume', 'refund');--> statement-breakpoint
CREATE UNIQUE INDEX "credit_request_identity" ON "credit_movements" USING btree ("owner_id","kind","request_key");--> statement-breakpoint
INSERT INTO "credit_movements" ("owner_id", "audit_id", "request_key", "kind", "delta", "created_at")
SELECT "owner_id", "id", "idempotency_key", 'reserve', 0, "created_at"
FROM "audits" WHERE "fixture" IS NOT NULL;
