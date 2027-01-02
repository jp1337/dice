CREATE TABLE "bingo_cards" (
	"year" smallint NOT NULL,
	"owner" uuid NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"cells" jsonb NOT NULL,
	"published" boolean DEFAULT false NOT NULL,
	"stamps" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "bingo_cards_year_owner_pk" PRIMARY KEY("year","owner")
);
--> statement-breakpoint
ALTER TABLE "bingo_cards" ADD CONSTRAINT "bingo_cards_owner_users_id_fk" FOREIGN KEY ("owner") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
