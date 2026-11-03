CREATE TYPE "public"."action_type" AS ENUM('split', 'bonus', 'symbol_change');--> statement-breakpoint
CREATE TYPE "public"."call_status" AS ENUM('active', 'replaced', 'withdrawn');--> statement-breakpoint
CREATE TYPE "public"."rating" AS ENUM('BUY', 'HOLD', 'SELL');--> statement-breakpoint
CREATE TYPE "public"."role" AS ENUM('analyst', 'rm', 'fund_manager', 'guest');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "alerts" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"call_id" text NOT NULL,
	"kind" text NOT NULL,
	"message" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"read_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "calls" (
	"id" text PRIMARY KEY NOT NULL,
	"isin" text NOT NULL,
	"symbol_at_call" text NOT NULL,
	"analyst_user_id" integer NOT NULL,
	"rating" "rating" NOT NULL,
	"target_price" numeric(14, 4),
	"price_at_call" numeric(14, 4) NOT NULL,
	"published_at" timestamp with time zone NOT NULL,
	"horizon_months" integer NOT NULL,
	"rationale" text,
	"replaces_call_id" text,
	"status" "call_status" DEFAULT 'active' NOT NULL,
	"closed_at" timestamp with time zone,
	"withdrawn_reason" text,
	"withdrawn_by_user_id" integer,
	"version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "clients" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"rm_user_id" integer NOT NULL,
	"phone" text,
	"city" text,
	"created_on" date
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "corporate_actions" (
	"id" serial PRIMARY KEY NOT NULL,
	"isin" text NOT NULL,
	"ex_date" date NOT NULL,
	"type" "action_type" NOT NULL,
	"ratio" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "holdings" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"isin" text NOT NULL,
	"quantity" integer NOT NULL,
	"avg_cost" numeric(14, 4),
	"as_of" date NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "import_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"file" text NOT NULL,
	"line" integer,
	"key" text,
	"action" text NOT NULL,
	"reason" text NOT NULL,
	"raw" jsonb,
	"logged_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "prices" (
	"isin" text NOT NULL,
	"date" date NOT NULL,
	"close" numeric(14, 4) NOT NULL,
	CONSTRAINT "prices_isin_date_pk" PRIMARY KEY("isin","date")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "securities" (
	"isin" text PRIMARY KEY NOT NULL,
	"symbol" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"role" "role" NOT NULL,
	"password_hash" text NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "alerts" ADD CONSTRAINT "alerts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "alerts" ADD CONSTRAINT "alerts_call_id_calls_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."calls"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "calls" ADD CONSTRAINT "calls_isin_securities_isin_fk" FOREIGN KEY ("isin") REFERENCES "public"."securities"("isin") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "calls" ADD CONSTRAINT "calls_analyst_user_id_users_id_fk" FOREIGN KEY ("analyst_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "calls" ADD CONSTRAINT "calls_withdrawn_by_user_id_users_id_fk" FOREIGN KEY ("withdrawn_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "clients" ADD CONSTRAINT "clients_rm_user_id_users_id_fk" FOREIGN KEY ("rm_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "corporate_actions" ADD CONSTRAINT "corporate_actions_isin_securities_isin_fk" FOREIGN KEY ("isin") REFERENCES "public"."securities"("isin") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "holdings" ADD CONSTRAINT "holdings_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "holdings" ADD CONSTRAINT "holdings_isin_securities_isin_fk" FOREIGN KEY ("isin") REFERENCES "public"."securities"("isin") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "prices" ADD CONSTRAINT "prices_isin_securities_isin_fk" FOREIGN KEY ("isin") REFERENCES "public"."securities"("isin") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "alerts_user_idx" ON "alerts" USING btree ("user_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "alerts_user_call_kind_uq" ON "alerts" USING btree ("user_id","call_id","kind");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "calls_isin_idx" ON "calls" USING btree ("isin");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "calls_replaces_uq" ON "calls" USING btree ("replaces_call_id") WHERE "calls"."replaces_call_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "calls_one_active_per_isin" ON "calls" USING btree ("isin") WHERE "calls"."status" = 'active';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clients_rm_idx" ON "clients" USING btree ("rm_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "corp_actions_uq" ON "corporate_actions" USING btree ("isin","ex_date","type");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "holdings_client_isin_uq" ON "holdings" USING btree ("client_id","isin");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "holdings_isin_idx" ON "holdings" USING btree ("isin");