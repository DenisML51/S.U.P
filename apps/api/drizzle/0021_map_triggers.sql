CREATE TABLE "map_triggers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"map_id" uuid NOT NULL,
	"party_id" uuid NOT NULL,
	"name" text NOT NULL,
	"x" integer NOT NULL,
	"y" integer NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"actions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"repeat" boolean DEFAULT false NOT NULL,
	"fired_for" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "map_triggers_dims_positive" CHECK ("map_triggers"."width" >= 1 AND "map_triggers"."height" >= 1)
);
--> statement-breakpoint
ALTER TABLE "map_triggers" ADD CONSTRAINT "map_triggers_map_id_party_maps_id_fk" FOREIGN KEY ("map_id") REFERENCES "public"."party_maps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "map_triggers" ADD CONSTRAINT "map_triggers_party_id_parties_id_fk" FOREIGN KEY ("party_id") REFERENCES "public"."parties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "map_triggers_party_map_idx" ON "map_triggers" USING btree ("party_id","map_id");