import sharp from 'sharp';
import { sql } from './db.js';
import {
  detectImageContentType,
  sendMonsterImageResponse,
  toNodeBuffer
} from './monsterImages.js';
import { MonsterImageCache } from './monsterImageCache.js';

const THUMB_EDGE = 96;
const THUMB_WEBP_QUALITY = 78;

export const USER_MONSTER_IMAGE_SCHEMA_SQL = `
IF OBJECT_ID(N'pf2.UserMonsterImage', N'U') IS NULL
BEGIN
  CREATE TABLE pf2.UserMonsterImage (
    UserMonsterId int NOT NULL CONSTRAINT PK_UserMonsterImage PRIMARY KEY,
    UserMonsterImage varbinary(max) NULL,
    UserMonsterThumbnail varbinary(max) NULL,
    ImageContentType nvarchar(100) NULL,
    OpaqueImage varbinary(max) NULL,
    TransparentImage varbinary(max) NULL,
    OpaqueContentType nvarchar(100) NULL,
    TransparentContentType nvarchar(100) NULL,
    CONSTRAINT FK_UserMonsterImage_UserMonster
      FOREIGN KEY (UserMonsterId) REFERENCES pf2.UserMonster (UserMonsterId)
      ON DELETE CASCADE
  );
END;

IF COL_LENGTH(N'pf2.UserMonsterImage', N'UserMonsterThumbnail') IS NULL
  ALTER TABLE pf2.UserMonsterImage ADD UserMonsterThumbnail varbinary(max) NULL;
IF COL_LENGTH(N'pf2.UserMonsterImage', N'ImageContentType') IS NULL
  ALTER TABLE pf2.UserMonsterImage ADD ImageContentType nvarchar(100) NULL;
IF COL_LENGTH(N'pf2.UserMonsterImage', N'OpaqueImage') IS NULL
  ALTER TABLE pf2.UserMonsterImage ADD OpaqueImage varbinary(max) NULL;
IF COL_LENGTH(N'pf2.UserMonsterImage', N'TransparentImage') IS NULL
  ALTER TABLE pf2.UserMonsterImage ADD TransparentImage varbinary(max) NULL;
IF COL_LENGTH(N'pf2.UserMonsterImage', N'OpaqueContentType') IS NULL
  ALTER TABLE pf2.UserMonsterImage ADD OpaqueContentType nvarchar(100) NULL;
IF COL_LENGTH(N'pf2.UserMonsterImage', N'TransparentContentType') IS NULL
  ALTER TABLE pf2.UserMonsterImage ADD TransparentContentType nvarchar(100) NULL;

INSERT INTO pf2.UserMonsterImage (
  UserMonsterId, UserMonsterImage, ImageContentType,
  OpaqueImage, TransparentImage, OpaqueContentType, TransparentContentType
)
SELECT
  um.UserMonsterId, um.Image, um.ImageContentType,
  um.OpaqueImage, um.TransparentImage, um.OpaqueContentType, um.TransparentContentType
FROM pf2.UserMonster um
WHERE (um.Image IS NOT NULL OR um.OpaqueImage IS NOT NULL OR um.TransparentImage IS NOT NULL)
  AND NOT EXISTS (
    SELECT 1 FROM pf2.UserMonsterImage i WHERE i.UserMonsterId = um.UserMonsterId
  );
`;

export const USER_MONSTER_IMAGE_URL_SQL = `
CASE WHEN EXISTS (
  SELECT 1
  FROM pf2.UserMonsterImage i
  WHERE i.UserMonsterId = um.UserMonsterId
    AND (i.UserMonsterImage IS NOT NULL OR i.OpaqueImage IS NOT NULL OR i.TransparentImage IS NOT NULL)
) OR um.Image IS NOT NULL
THEN CONCAT(N'/api/user-monsters/', um.UserMonsterId, N'/image/thumb')
END`;

const missingImageIds = new Set();
const MISSING_IMAGE_CACHE_MAX = 10000;

export function createUserMonsterImageCache() {
  const maxEntries = Number(process.env.MONSTER_IMAGE_CACHE_MAX || 1000);
  const maxBytes = Number(process.env.MONSTER_IMAGE_CACHE_MAX_BYTES || 128 * 1024 * 1024);
  return new MonsterImageCache({ maxEntries, maxBytes });
}

function rememberMissingImage(userMonsterId) {
  if (missingImageIds.size >= MISSING_IMAGE_CACHE_MAX) missingImageIds.clear();
  missingImageIds.add(userMonsterId);
}

export function forgetUserMonsterImage(userMonsterId) {
  missingImageIds.delete(userMonsterId);
}

function isDisplayableImage(image) {
  if (!image?.buffer?.length) return false;
  const type = String(image.contentType || '').toLowerCase();
  return type === 'image/png' || type === 'image/jpeg' || type === 'image/webp' || type === 'image/gif';
}

function imageFromBuffer(buffer, contentType) {
  const imageBuffer = toNodeBuffer(buffer);
  if (!imageBuffer?.length) return null;
  return {
    buffer: imageBuffer,
    contentType: contentType || detectImageContentType(imageBuffer),
    byteLength: imageBuffer.length
  };
}

export async function createStoredThumbnail(imageBytes) {
  const source = toNodeBuffer(imageBytes);
  if (!source?.length) return null;
  const image = sharp(source).rotate();
  const meta = await image.metadata();
  void meta;
  return image
    .resize({
      width: THUMB_EDGE,
      height: THUMB_EDGE,
      fit: 'inside',
      withoutEnlargement: true
    })
    .webp({ quality: THUMB_WEBP_QUALITY })
    .toBuffer();
}

async function shrinkToThumbnail(image) {
  if (!image?.buffer?.length) return null;
  try {
    const buffer = await createStoredThumbnail(image.buffer);
    return {
      buffer,
      contentType: 'image/webp',
      byteLength: buffer.length
    };
  } catch (err) {
    console.warn('User monster thumbnail resize failed:', err.message);
    return isDisplayableImage(image) ? image : null;
  }
}

async function fetchUserMonsterArtRow(pool, userMonsterId) {
  const result = await pool.request()
    .input('userMonsterId', sql.Int, userMonsterId)
    .query(`
      SELECT
        i.UserMonsterImage,
        i.UserMonsterThumbnail,
        i.ImageContentType,
        i.OpaqueImage,
        i.TransparentImage,
        i.OpaqueContentType,
        i.TransparentContentType,
        um.Image AS LegacyImage,
        um.ImageContentType AS LegacyContentType,
        um.OpaqueImage AS LegacyOpaqueImage,
        um.TransparentImage AS LegacyTransparentImage,
        um.OpaqueContentType AS LegacyOpaqueContentType,
        um.TransparentContentType AS LegacyTransparentContentType,
        CASE WHEN i.UserMonsterId IS NULL THEN 0 ELSE 1 END AS HasImageRow
      FROM pf2.UserMonster um
      LEFT JOIN pf2.UserMonsterImage i ON i.UserMonsterId = um.UserMonsterId
      WHERE um.UserMonsterId = @userMonsterId;
    `);
  return result.recordset?.[0] || null;
}

function pickSlot(row, slot) {
  if (!row) return null;
  const useTable = Boolean(row.HasImageRow);
  if (slot === 'opaque') {
    return imageFromBuffer(
      useTable ? row.OpaqueImage : row.LegacyOpaqueImage,
      useTable ? row.OpaqueContentType : row.LegacyOpaqueContentType
    );
  }
  if (slot === 'transparent') {
    return imageFromBuffer(
      useTable ? row.TransparentImage : row.LegacyTransparentImage,
      useTable ? row.TransparentContentType : row.LegacyTransparentContentType
    );
  }
  return imageFromBuffer(
    useTable ? (row.UserMonsterImage || row.OpaqueImage || row.TransparentImage) : (row.LegacyImage || row.LegacyOpaqueImage || row.LegacyTransparentImage),
    useTable ? row.ImageContentType : row.LegacyContentType
  );
}

export async function fetchUserMonsterImage(pool, userMonsterId, slot) {
  const row = await fetchUserMonsterArtRow(pool, userMonsterId);
  return pickSlot(row, slot);
}

async function persistThumbnail(pool, userMonsterId, thumbnail) {
  if (!thumbnail?.length) return;
  await pool.request()
    .input('userMonsterId', sql.Int, userMonsterId)
    .input('thumb', sql.VarBinary(sql.MAX), thumbnail)
    .query(`
      UPDATE pf2.UserMonsterImage
      SET UserMonsterThumbnail = @thumb
      WHERE UserMonsterId = @userMonsterId
        AND UserMonsterThumbnail IS NULL;
    `);
}

export async function loadUserMonsterGridThumbnail(pool, userMonsterId) {
  const row = await fetchUserMonsterArtRow(pool, userMonsterId);
  if (!row) return null;

  const stored = imageFromBuffer(row.UserMonsterThumbnail, detectImageContentType(toNodeBuffer(row.UserMonsterThumbnail)));
  if (isDisplayableImage(stored)) return stored;

  const full = pickSlot(row);
  if (!full) return null;
  const shrunk = await shrinkToThumbnail(full);
  if (shrunk?.buffer && row.HasImageRow) {
    persistThumbnail(pool, userMonsterId, shrunk.buffer).catch((err) => {
      console.warn('User monster thumbnail persist failed:', err.message);
    });
  }
  return shrunk;
}

export async function getCachedUserMonsterThumbnail(pool, cache, userMonsterId) {
  if (missingImageIds.has(userMonsterId)) return null;

  const cached = cache.get(userMonsterId);
  if (cached) return { ...cached, cacheHit: true };

  const image = await loadUserMonsterGridThumbnail(pool, userMonsterId);
  if (!image) {
    rememberMissingImage(userMonsterId);
    return null;
  }

  const entry = {
    buffer: image.buffer,
    contentType: image.contentType,
    byteLength: image.byteLength,
    cachedAt: Date.now()
  };
  cache.set(userMonsterId, entry);
  return { ...entry, cacheHit: false };
}

export async function upsertUserMonsterImage(pool, userMonsterId, { image, contentType, slot, thumbnail }) {
  const thumb = thumbnail ?? (image ? await createStoredThumbnail(image) : null);
  await pool.request()
    .input('userMonsterId', sql.Int, userMonsterId)
    .input('image', sql.VarBinary(sql.MAX), image)
    .input('thumb', sql.VarBinary(sql.MAX), thumb)
    .input('ct', sql.NVarChar(100), contentType)
    .input('slot', sql.NVarChar(20), slot || (image ? 'opaque' : null))
    .query(`
      MERGE pf2.UserMonsterImage AS target
      USING (SELECT @userMonsterId AS UserMonsterId) AS src
      ON target.UserMonsterId = src.UserMonsterId
      WHEN MATCHED THEN
        UPDATE SET
          OpaqueImage = CASE WHEN @slot = N'opaque' THEN @image ELSE OpaqueImage END,
          OpaqueContentType = CASE WHEN @slot = N'opaque' THEN @ct ELSE OpaqueContentType END,
          TransparentImage = CASE WHEN @slot = N'transparent' THEN @image ELSE TransparentImage END,
          TransparentContentType = CASE WHEN @slot = N'transparent' THEN @ct ELSE TransparentContentType END,
          UserMonsterImage = COALESCE(
            CASE WHEN @slot = N'opaque' THEN @image ELSE OpaqueImage END,
            CASE WHEN @slot = N'transparent' THEN @image ELSE TransparentImage END
          ),
          ImageContentType = COALESCE(
            CASE WHEN @slot = N'opaque' THEN @ct ELSE OpaqueContentType END,
            CASE WHEN @slot = N'transparent' THEN @ct ELSE TransparentContentType END
          ),
          UserMonsterThumbnail = @thumb
      WHEN NOT MATCHED THEN
        INSERT (
          UserMonsterId, UserMonsterImage, UserMonsterThumbnail, ImageContentType,
          OpaqueImage, OpaqueContentType, TransparentImage, TransparentContentType
        )
        VALUES (
          @userMonsterId, @image, @thumb, @ct,
          CASE WHEN @slot = N'opaque' THEN @image END,
          CASE WHEN @slot = N'opaque' THEN @ct END,
          CASE WHEN @slot = N'transparent' THEN @image END,
          CASE WHEN @slot = N'transparent' THEN @ct END
        );
    `);
}

export async function clearUserMonsterImage(pool, userMonsterId) {
  await pool.request()
    .input('userMonsterId', sql.Int, userMonsterId)
    .query(`
      DELETE FROM pf2.UserMonsterImage WHERE UserMonsterId = @userMonsterId;
      UPDATE pf2.UserMonster
      SET Image = NULL, ImageContentType = NULL,
          OpaqueImage = NULL, TransparentImage = NULL,
          OpaqueContentType = NULL, TransparentContentType = NULL,
          UpdatedAt = SYSUTCDATETIME()
      WHERE UserMonsterId = @userMonsterId;
    `);
}

export async function queryUserMonsterImageSlots(pool, ids) {
  if (!ids.length) return new Map();
  const request = pool.request();
  const placeholders = ids.map((id, index) => {
    const name = `usid${index}`;
    request.input(name, sql.Int, id);
    return `@${name}`;
  });
  const result = await request.query(`
    SELECT
      um.UserMonsterId AS Id,
      CASE WHEN DATALENGTH(COALESCE(i.OpaqueImage, CASE WHEN i.UserMonsterId IS NULL THEN um.OpaqueImage END)) > 0 THEN 1 ELSE 0 END AS HasOpaque,
      CASE WHEN DATALENGTH(COALESCE(i.TransparentImage, CASE WHEN i.UserMonsterId IS NULL THEN um.TransparentImage END)) > 0 THEN 1 ELSE 0 END AS HasTransparent
    FROM pf2.UserMonster um
    LEFT JOIN pf2.UserMonsterImage i ON i.UserMonsterId = um.UserMonsterId
    WHERE um.UserMonsterId IN (${placeholders.join(', ')})
  `);
  const flags = new Map();
  for (const row of result.recordset || []) {
    flags.set(Number(row.Id), { opaque: Boolean(row.HasOpaque), transparent: Boolean(row.HasTransparent) });
  }
  return flags;
}

export async function backfillUserMonsterThumbnails(pool) {
  const result = await pool.request().query(`
    SELECT UserMonsterId, UserMonsterImage, OpaqueImage, TransparentImage
    FROM pf2.UserMonsterImage
    WHERE UserMonsterThumbnail IS NULL
      AND (UserMonsterImage IS NOT NULL OR OpaqueImage IS NOT NULL OR TransparentImage IS NOT NULL)
    ORDER BY UserMonsterId;
  `);
  let written = 0;
  for (const row of result.recordset || []) {
    const source = toNodeBuffer(row.UserMonsterImage || row.OpaqueImage || row.TransparentImage);
    if (!source?.length) continue;
    try {
      const thumb = await createStoredThumbnail(source);
      await pool.request()
        .input('userMonsterId', sql.Int, row.UserMonsterId)
        .input('thumb', sql.VarBinary(sql.MAX), thumb)
        .query(`
          UPDATE pf2.UserMonsterImage
          SET UserMonsterThumbnail = @thumb
          WHERE UserMonsterId = @userMonsterId
            AND UserMonsterThumbnail IS NULL;
        `);
      written += 1;
    } catch (err) {
      console.warn(`User monster thumbnail backfill failed for ${row.UserMonsterId}:`, err.message);
    }
  }
  if (written) console.log(`Stored ${written} custom creature thumbnail${written === 1 ? '' : 's'}.`);
  return written;
}

export { sendMonsterImageResponse };
