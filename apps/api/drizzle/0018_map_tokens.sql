CREATE TABLE "map_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"map_id" uuid NOT NULL,
	"party_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"hero_id" uuid,
	"npc_id" uuid,
	"x" integer NOT NULL,
	"y" integer NOT NULL,
	"size" integer DEFAULT 1 NOT NULL,
	"hidden" boolean DEFAULT false NOT NULL,
	"image_asset_id" uuid,
	"crop" jsonb,
	"label" text DEFAULT '' NOT NULL,
	"icon" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "map_tokens_size_range" CHECK ("map_tokens"."size" BETWEEN 1 AND 4),
	CONSTRAINT "map_tokens_kind_ref" CHECK (("map_tokens"."kind" = 'hero' AND "map_tokens"."hero_id" IS NOT NULL AND "map_tokens"."npc_id" IS NULL) OR ("map_tokens"."kind" = 'npc' AND "map_tokens"."npc_id" IS NOT NULL AND "map_tokens"."hero_id" IS NULL) OR ("map_tokens"."kind" = 'prop' AND "map_tokens"."hero_id" IS NULL AND "map_tokens"."npc_id" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "map_tokens" ADD CONSTRAINT "map_tokens_map_id_party_maps_id_fk" FOREIGN KEY ("map_id") REFERENCES "public"."party_maps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "map_tokens" ADD CONSTRAINT "map_tokens_party_id_parties_id_fk" FOREIGN KEY ("party_id") REFERENCES "public"."parties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "map_tokens" ADD CONSTRAINT "map_tokens_hero_id_party_heroes_id_fk" FOREIGN KEY ("hero_id") REFERENCES "public"."party_heroes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "map_tokens" ADD CONSTRAINT "map_tokens_npc_id_party_npcs_id_fk" FOREIGN KEY ("npc_id") REFERENCES "public"."party_npcs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "map_tokens" ADD CONSTRAINT "map_tokens_image_asset_id_assets_id_fk" FOREIGN KEY ("image_asset_id") REFERENCES "public"."assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "map_tokens_party_map_idx" ON "map_tokens" USING btree ("party_id","map_id");--> statement-breakpoint
CREATE UNIQUE INDEX "map_tokens_hero_key" ON "map_tokens" USING btree ("hero_id");--> statement-breakpoint
CREATE UNIQUE INDEX "map_tokens_npc_key" ON "map_tokens" USING btree ("npc_id");