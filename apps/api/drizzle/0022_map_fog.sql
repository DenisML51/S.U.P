CREATE TABLE "map_explored" (
	"map_id" uuid NOT NULL,
	"hero_id" uuid NOT NULL,
	"cells" "bytea" NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "map_explored_map_id_hero_id_pk" PRIMARY KEY("map_id","hero_id")
);
--> statement-breakpoint
ALTER TABLE "party_maps" ADD COLUMN "fog" jsonb DEFAULT '{"enabled":false,"wallColor":"#d4a94e","doorColor":"#4fa3c7","ambientLight":"dark"}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "party_maps" ADD COLUMN "walls" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "party_maps" ADD COLUMN "lights" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "map_explored" ADD CONSTRAINT "map_explored_map_id_party_maps_id_fk" FOREIGN KEY ("map_id") REFERENCES "public"."party_maps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "map_explored" ADD CONSTRAINT "map_explored_hero_id_party_heroes_id_fk" FOREIGN KEY ("hero_id") REFERENCES "public"."party_heroes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "map_explored_map_id_idx" ON "map_explored" USING btree ("map_id");