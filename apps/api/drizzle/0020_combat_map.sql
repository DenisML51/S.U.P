ALTER TABLE "party_combatants" ADD COLUMN "moved" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "party_combats" ADD COLUMN "map_id" uuid;--> statement-breakpoint
ALTER TABLE "party_combats" ADD CONSTRAINT "party_combats_map_id_party_maps_id_fk" FOREIGN KEY ("map_id") REFERENCES "public"."party_maps"("id") ON DELETE set null ON UPDATE no action;