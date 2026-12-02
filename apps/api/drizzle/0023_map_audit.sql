ALTER TABLE "party_combatants" ADD COLUMN "dashed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "party_maps" ADD COLUMN "fog_explored" "bytea";
