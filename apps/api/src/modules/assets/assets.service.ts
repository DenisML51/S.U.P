import { ErrorCode, MAP_LIMITS } from '@itd/schema';
import { and, eq, sql } from 'drizzle-orm';
import sharp, { type OutputInfo } from 'sharp';
import type { Database } from '../../db/client';
import { assets } from '../../db/schema';
import { AppError, notFound } from '../../lib/errors';

/** Longest side kept for uploaded art; enough for a full-height hero on a 1440p screen. */
const MAX_DIMENSION = 2048;
const WEBP_QUALITY = 84;
/** Unreferenced uploads younger than this survive: the client may not have saved the sheet yet. */
const ORPHAN_GRACE = '1 day';

export const ACCEPTED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'];

export interface AssetDto {
  id: string;
  url: string;
  width: number;
  height: number;
}

export interface StoredAsset {
  contentType: string;
  bytes: Buffer;
}

export const assetUrl = (id: string) => `/api/assets/${id}`;

class MapTooLarge extends Error {
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    super('map too large');
  }
}

const FORMAT_TO_MIME: Record<string, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
};

const MAX_MAP_PIXELS = 100_000_000;

export class AssetsService {
  constructor(private readonly db: Database) {}

  /**
   * Normalises an uploaded image (orientation, WebP) and stores it for the user. Art is shrunk to
   * fit; a map up to 8K is kept at its original resolution and bytes (no lossy re-compression so
   * fine battlemap detail never blurs), and one larger than the limit is refused.
   */
  async upload(userId: string, input: Buffer, purpose: 'art' | 'map' = 'art'): Promise<AssetDto> {
    let contentType = 'image/webp';
    let width: number;
    let height: number;
    let bytes: Buffer;
    try {
      if (purpose === 'map') {
        const meta = await sharp(input, { failOn: 'error', limitInputPixels: MAX_MAP_PIXELS }).metadata();
        const mime = meta.format ? FORMAT_TO_MIME[meta.format] : undefined;
        if (!mime || !meta.width || !meta.height) throw new Error('unsupported map format');
        const orientation = meta.orientation ?? 1;
        // EXIF orientations 5–8 turn the picture on its side.
        const [w, h] = orientation >= 5 ? [meta.height, meta.width] : [meta.width, meta.height];
        if (Math.max(w, h) > MAP_LIMITS.maxSide) throw new MapTooLarge(w, h);
        if (orientation > 1) {
          // Rotate according to EXIF without lossy quality degradation.
          const rotated = await sharp(input, { failOn: 'error', limitInputPixels: MAX_MAP_PIXELS })
            .rotate()
            .webp({ lossless: true })
            .toBuffer({ resolveWithObject: true });
          contentType = 'image/webp';
          width = rotated.info.width;
          height = rotated.info.height;
          bytes = rotated.data;
        } else {
          // Keep the original uploaded bytes untouched: crisp detail, zero compression blur.
          contentType = mime;
          width = w;
          height = h;
          bytes = input;
        }
      } else {
        const image: { data: Buffer; info: OutputInfo } = await sharp(input, { failOn: 'error', limitInputPixels: 64_000_000 })
          .rotate()
          .resize({ width: MAX_DIMENSION, height: MAX_DIMENSION, fit: 'inside', withoutEnlargement: true })
          .webp({ quality: WEBP_QUALITY })
          .toBuffer({ resolveWithObject: true });
        contentType = 'image/webp';
        width = image.info.width;
        height = image.info.height;
        bytes = image.data;
      }
    } catch (error) {
      if (error instanceof MapTooLarge)
        throw new AppError(
          400,
          ErrorCode.validation,
          `Карта ${error.width}×${error.height} px больше предела ${MAP_LIMITS.maxSide} px по длинной стороне. Разделите её на части или уменьшите.`,
          { width: error.width, height: error.height, maxSide: MAP_LIMITS.maxSide },
        );
      throw new AppError(400, ErrorCode.validation, 'Файл не является поддерживаемым изображением');
    }

    const [row] = await this.db
      .insert(assets)
      .values({
        userId,
        contentType,
        width,
        height,
        size: bytes.length,
        bytes,
      })
      .returning({ id: assets.id, width: assets.width, height: assets.height });
    return { id: row!.id, url: assetUrl(row!.id), width: row!.width, height: row!.height };
  }

  async get(id: string): Promise<StoredAsset> {
    const [row] = await this.db
      .select({ contentType: assets.contentType, bytes: assets.bytes })
      .from(assets)
      .where(eq(assets.id, id));
    if (!row) throw notFound('Изображение не найдено');
    return row;
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.db.delete(assets).where(and(eq(assets.id, id), eq(assets.userId, userId)));
  }

  /**
   * Deletes uploads no character, restore point, party cover, NPC or map refers to. Referenced ids are read from the
   * documents themselves, so the documents stay the single source of truth.
   */
  async collectGarbage(): Promise<number> {
    const result = await this.db.execute(sql`
      DELETE FROM assets a
      WHERE a.created_at < now() - ${ORPHAN_GRACE}::interval
        AND NOT EXISTS (
          SELECT 1 FROM characters c
          WHERE c.user_id = a.user_id
            AND a.id::text IN (c.data->'images'->>'full', c.data->'images'->>'portrait')
        )
        AND NOT EXISTS (
          SELECT 1 FROM character_revisions r
          WHERE r.user_id = a.user_id
            AND a.id::text IN (r.data->'images'->>'full', r.data->'images'->>'portrait')
        )
        AND NOT EXISTS (SELECT 1 FROM parties p WHERE p.cover_asset_id = a.id)
        AND NOT EXISTS (SELECT 1 FROM party_npcs n WHERE n.portrait_asset_id = a.id)
        AND NOT EXISTS (SELECT 1 FROM party_maps m WHERE m.image_asset_id = a.id)
        AND NOT EXISTS (SELECT 1 FROM map_tokens t WHERE t.image_asset_id = a.id)
    `);
    return result.count ?? 0;
  }
}
