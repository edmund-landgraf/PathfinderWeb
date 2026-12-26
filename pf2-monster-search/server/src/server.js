import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getPool, sql } from './db.js';
import {
  attachMonsterImageUrls,
  createMonsterImageCache,
  detectImageContentType,
  fetchMonsterImageFromDb,
  forgetMissingImage,
  getCachedMonsterThumbnail,
  sendMonsterImageResponse,
  upsertMonsterImage
} from './monsterImages.js';
import { freePort, isPortListening, sleep } from './freePort.mjs';
import { createArtGuardrails } from './art/index.js';
import { decodeUploadBody, sanitizeImage } from './art/imageCheck.js';
import { htmlStatBlockToText, looksLikeHtmlStatBlock } from '../../client/src/markdownExtract.js';
import {
  createCustomFeat,
  createCustomSpell,
  customFeatData,
  customSpellData,
  getCustomFeat,
  getCustomSpell,
  presentCustomFeat,
  presentCustomSpell,
  saveCustomFeatImage,
  saveCustomSpellImage
} from './customRules.js';
import {
  ADMIN_COOKIE,
  ART_COOKIE,
  UNLOCK_TTL_MS,
  adminAttemptLimiter,
  adminCookieSecret,
  adminUnlockConfigured,
  adminUnlockSecret,
  artAttemptLimiter,
  artCookieSecret,
  artGloballyEnabled,
  artPassword,
  clientIp,
  debugSqlEnabled,
  hideArtUrls,
  parsePage,
  passwordMatches,
  requestHasUnlock,
  searchPayload,
  signUnlock,
  trustProxySetting
} from './accessControl.js';

dotenv.config({
  path: join(dirname(fileURLToPath(import.meta.url)), '../.env')
});

const app = express();
const port = Number(process.env.PORT || 3333);
/** Keeps the HTTP listener alive for the process lifetime (see startServer). */
let httpServer = null;
const rootDir = join(dirname(fileURLToPath(import.meta.url)), '../..');
const clientDistDir = join(rootDir, 'client', 'dist');

app.set('trust proxy', trustProxySetting());
app.use(cors({ origin: true, credentials: true }));
// Art uploads are base64 JSON. Demiplane pastes are often uncompressed bitmaps
// of a ~1200×2000 illustration, which blow past a small JSON cap before Sharp runs.
app.use(express.json({ limit: process.env.JSON_BODY_LIMIT || '64mb' }));

export { app };

function artCookieOptions(req) {
  const origin = String(req.headers.origin || '');
  const requestHost = String(req.get('host') || '');
  let crossOrigin = false;
  try {
    crossOrigin = Boolean(origin) && new URL(origin).host !== requestHost;
  } catch {
    crossOrigin = Boolean(origin);
  }

  // localhost ports are the same site. SameSite=None + Secure on http://localhost
  // is dropped by the browser, so the password succeeds and art stays locked.
  const localhost = /^(localhost|127\.0\.0\.1)(:|$)/i.test(requestHost);
  const https = Boolean(req.secure) || req.get('x-forwarded-proto') === 'https';
  const crossSite = crossOrigin && !localhost;

  return {
    httpOnly: true,
    path: '/',
    maxAge: UNLOCK_TTL_MS,
    sameSite: crossSite ? 'none' : 'lax',
    secure: crossSite || https
  };
}

function parseCookies(req) {
  const header = String(req.headers.cookie || '');
  const cookies = {};
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(value);
    } catch {
      cookies[key] = value;
    }
  }
  return cookies;
}

function isArtEnabled(req) {
  if (artGloballyEnabled()) return true;
  return Boolean(art.getArtSession(req));
}

// Viewing bytes is allowed for a public art deploy, an art-password session, or an admin
// session. The art password stays a separate cookie and does not become an admin unlock.
function canViewArt(req) {
  return artGloballyEnabled() || Boolean(art.getArtSession(req)) || isAdminEnabled(req);
}

function imageCacheControl(fallback) {
  return artGloballyEnabled() ? fallback : 'private, no-store';
}

// Admin or an art-password session may upload creature and custom-item art
// while public art is off (enforced in src/art/).
function isArtUploadAllowed(req) {
  return isAdminEnabled(req) || (!artGloballyEnabled() && Boolean(art.getArtSession(req)));
}

function isAdminEnabled(req) {
  return requestHasUnlock(req, ADMIN_COOKIE, 'admin', adminCookieSecret());
}

function rejectArtIfLocked(req, res) {
  if (canViewArt(req)) return false;
  res.setHeader('Cache-Control', 'no-store');
  res.status(404).json({ error: 'Art is disabled' });
  return true;
}

function rejectArtUploadIfLocked(req, res) {
  if (!isAdminEnabled(req)) {
    res.status(401).json({ error: 'Admin unlock required.' });
    return true;
  }
  if (artGloballyEnabled()) {
    res.status(403).json({ error: 'Art upload is disabled while creature art is public.' });
    return true;
  }
  return false;
}

function rejectAdminIfLocked(req, res) {
  if (isAdminEnabled(req)) return false;
  res.status(401).json({ error: 'Admin unlock required.', code: 'AUTH_REQUIRED' });
  return true;
}

function recordUnlockFailure(res, ip, kind, limiter) {
  const result = limiter.fail(ip);
  console.warn(`[${kind}-unlock] failed ip=${ip} failures=${result.failures}`);
  res.status(401).json({ error: 'Invalid password' });
  return true;
}

const monsterImageCache = createMonsterImageCache();

// Art guardrails (versioned art passwords, audit, review queue). See src/art/.
const art = createArtGuardrails({
  env: process.env,
  sql,
  getPool,
  secret: artCookieSecret() || (process.env.ART_PASSWORDS ? `art-cookie-v2:${process.env.ART_PASSWORDS}` : ''),
  ttlMs: UNLOCK_TTL_MS,
  artCookieName: ART_COOKIE,
  parseCookies,
  isAdmin: (req) => isAdminEnabled(req),
  artUploadsEnabled: !artGloballyEnabled(),
  onImageChanged: (type, id) => {
    if (type !== 'monster') return;
    forgetMissingImage(id);
    monsterImageCache.delete(id);
  }
});


const allowedSortColumns = new Set([
  'Name',
  'Level',
  'Rarity',
  'Size',
  'Alignment',
  'Family',
  'GameSystem',
  'SourceBook',
  'HP',
  'AC',
  'Fortitude',
  'Reflex',
  'Will',
  'Perception',
  'ContentType',
  'SourceType'
]);

const allowedSpellSortColumns = new Set([
  'Name',
  'Rank',
  'SpellType',
  'Rarity',
  'SourceBook',
  'Traditions',
  'Traits',
  'Actions',
  'Defense',
  'Duration'
]);

const allowedFeatSortColumns = new Set([
  'Name',
  'Level',
  'FeatType',
  'Rarity',
  'SourceBook',
  'Traits',
  'PFS',
  'IsStandardAncestryFeat'
]);

const allowedEquipmentSortColumns = new Set([
  'Name',
  'Level',
  'EquipmentType',
  'SearchCategory',
  'ItemCategory',
  'ItemSubcategory',
  'Rarity',
  'SourceBook',
  'Traits',
  'PriceCp',
  'BulkValue',
  'WeaponCategory',
  'ArmorCategory'
]);

const USER_MONSTER_CONTENT_TYPE = 'user generated';
let userMonsterSchemaPromise;

function ensureUserMonsterSchema(pool) {
  if (!userMonsterSchemaPromise) {
    userMonsterSchemaPromise = pool.request().query(`
      IF OBJECT_ID(N'pf2.UserMonster', N'U') IS NULL
      BEGIN
        CREATE TABLE pf2.UserMonster (
          UserMonsterId int IDENTITY(1,1) NOT NULL CONSTRAINT PK_UserMonster PRIMARY KEY,
          ContentType nvarchar(30) NOT NULL CONSTRAINT DF_UserMonster_ContentType DEFAULT N'user generated',
          Name nvarchar(255) NOT NULL,
          Level int NULL,
          Rarity nvarchar(100) NULL,
          Size nvarchar(100) NULL,
          Alignment nvarchar(100) NULL,
          Family nvarchar(255) NULL,
          SourceBook nvarchar(255) NULL,
          SourcePage nvarchar(50) NULL,
          AonUrl nvarchar(2048) NULL,
          GameSystem nvarchar(3) NOT NULL CONSTRAINT DF_UserMonster_GameSystem DEFAULT N'PF2',
          IsUnique bit NULL,
          IsNPC bit NOT NULL CONSTRAINT DF_UserMonster_IsNPC DEFAULT 0,
          Perception int NULL,
          Senses nvarchar(max) NULL,
          Languages nvarchar(max) NULL,
          Skills nvarchar(max) NULL,
          Items nvarchar(max) NULL,
          StrMod int NULL,
          DexMod int NULL,
          ConMod int NULL,
          IntMod int NULL,
          WisMod int NULL,
          ChaMod int NULL,
          AC int NULL,
          Fortitude int NULL,
          Reflex int NULL,
          Will int NULL,
          HP int NULL,
          Immunities nvarchar(max) NULL,
          Resistances nvarchar(max) NULL,
          Weaknesses nvarchar(max) NULL,
          Speed nvarchar(max) NULL,
          RawMD nvarchar(max) NULL,
          Image varbinary(max) NULL,
          ImageContentType nvarchar(100) NULL,
          CreatedAt datetime2(0) NOT NULL CONSTRAINT DF_UserMonster_CreatedAt DEFAULT SYSUTCDATETIME(),
          UpdatedAt datetime2(0) NOT NULL CONSTRAINT DF_UserMonster_UpdatedAt DEFAULT SYSUTCDATETIME(),
          CONSTRAINT CK_UserMonster_ContentType CHECK (ContentType IN (N'user generated')),
          CONSTRAINT CK_UserMonster_GameSystem CHECK (GameSystem IN (N'PF2', N'SF2'))
        );
      END;

      IF COL_LENGTH(N'pf2.UserMonster', N'AonUrl') IS NULL
      BEGIN
        ALTER TABLE pf2.UserMonster ADD AonUrl nvarchar(2048) NULL;
      END;
      IF COL_LENGTH(N'pf2.UserMonster', N'OpaqueImage') IS NULL
        ALTER TABLE pf2.UserMonster ADD OpaqueImage varbinary(max) NULL;
      IF COL_LENGTH(N'pf2.UserMonster', N'TransparentImage') IS NULL
        ALTER TABLE pf2.UserMonster ADD TransparentImage varbinary(max) NULL;
      IF COL_LENGTH(N'pf2.UserMonster', N'OpaqueContentType') IS NULL
        ALTER TABLE pf2.UserMonster ADD OpaqueContentType nvarchar(100) NULL;
      IF COL_LENGTH(N'pf2.UserMonster', N'TransparentContentType') IS NULL
        ALTER TABLE pf2.UserMonster ADD TransparentContentType nvarchar(100) NULL;
    `).catch((err) => {
      userMonsterSchemaPromise = null;
      throw err;
    });
  }

  return userMonsterSchemaPromise;
}

let userEquipmentSchemaPromise;

function ensureUserEquipmentSchema(pool) {
  if (!userEquipmentSchemaPromise) {
    userEquipmentSchemaPromise = pool.request().query(`
      IF OBJECT_ID(N'pf2.UserEquipment', N'U') IS NULL
      BEGIN
        CREATE TABLE pf2.UserEquipment (
          UserEquipmentId int IDENTITY(1,1) NOT NULL CONSTRAINT PK_UserEquipment PRIMARY KEY,
          ContentType nvarchar(30) NOT NULL CONSTRAINT DF_UserEquipment_ContentType DEFAULT N'user generated',
          Name nvarchar(255) NOT NULL,
          Level int NULL,
          Rarity nvarchar(100) NULL,
          PriceText nvarchar(200) NULL,
          BulkText nvarchar(100) NULL,
          Usage nvarchar(200) NULL,
          Description nvarchar(max) NULL,
          Traits nvarchar(max) NULL,
          ItemCategory nvarchar(255) NULL,
          CreatedAt datetime2(0) NOT NULL CONSTRAINT DF_UserEquipment_CreatedAt DEFAULT SYSUTCDATETIME(),
          UpdatedAt datetime2(0) NOT NULL CONSTRAINT DF_UserEquipment_UpdatedAt DEFAULT SYSUTCDATETIME(),
          Image varbinary(max) NULL,
          ImageContentType nvarchar(100) NULL,
          CONSTRAINT CK_UserEquipment_ContentType CHECK (ContentType IN (N'user generated'))
        );
      END;
      IF COL_LENGTH(N'pf2.UserEquipment', N'Image') IS NULL
        ALTER TABLE pf2.UserEquipment ADD Image varbinary(max) NULL;
      IF COL_LENGTH(N'pf2.UserEquipment', N'ImageContentType') IS NULL
        ALTER TABLE pf2.UserEquipment ADD ImageContentType nvarchar(100) NULL;
    `).catch((err) => {
      userEquipmentSchemaPromise = null;
      throw err;
    });
  }

  return userEquipmentSchemaPromise;
}

function equipmentDetailSql(source) {
  if (source === 'user') {
    return `
      SELECT
        -ue.UserEquipmentId AS EquipmentId,
        CAST(NULL AS int) AS AonId,
        CAST(NULL AS nvarchar(255)) AS AonKey,
        CAST(NULL AS nvarchar(2048)) AS AonUrl,
        ue.Name,
        ue.Level,
        ue.ItemCategory AS EquipmentType,
        CAST(NULL AS nvarchar(255)) AS SearchCategory,
        ue.ItemCategory,
        CAST(NULL AS nvarchar(255)) AS ItemSubcategory,
        CAST(NULL AS int) AS RarityId,
        CAST(NULL AS int) AS SourceBookId,
        CAST(NULL AS int) AS SourcePage,
        CAST(NULL AS nvarchar(100)) AS PFS,
        CAST(NULL AS int) AS PriceCp,
        ue.PriceText,
        CAST(NULL AS decimal(18, 4)) AS BulkValue,
        ue.BulkText,
        ue.Description AS Summary,
        CAST(NULL AS nvarchar(255)) AS RemasterId,
        CAST(NULL AS nvarchar(max)) AS BaseItemText,
        CAST(NULL AS nvarchar(max)) AS SpellText,
        CAST(NULL AS nvarchar(max)) AS StageText,
        CAST(NULL AS nvarchar(255)) AS WeaponCategory,
        CAST(NULL AS nvarchar(255)) AS WeaponGroup,
        CAST(NULL AS nvarchar(255)) AS WeaponType,
        CAST(NULL AS nvarchar(255)) AS Damage,
        CAST(NULL AS int) AS DamageDie,
        CAST(NULL AS nvarchar(255)) AS DamageType,
        CAST(NULL AS nvarchar(50)) AS Hands,
        CAST(NULL AS nvarchar(max)) AS AmmunitionText,
        CAST(NULL AS nvarchar(255)) AS ArmorCategory,
        CAST(NULL AS nvarchar(max)) AS ArmorGroupText,
        CAST(NULL AS int) AS AC,
        CAST(NULL AS int) AS Hardness,
        CAST(NULL AS nvarchar(255)) AS HardnessText,
        CAST(NULL AS int) AS HP,
        CAST(NULL AS nvarchar(255)) AS HPText,
        CAST(NULL AS nvarchar(max)) AS RawHtml,
        ue.Description AS RawText,
        CAST(NULL AS nvarchar(max)) AS RawJson,
        ue.CreatedAt,
        ue.UpdatedAt,
        CAST(NULL AS datetime2(0)) AS LastScraped,
        CAST(NULL AS nvarchar(50)) AS ScrapeVersion,
        ue.Description AS RawMD,
        ue.ContentType,
        ue.Rarity,
        ue.Usage,
        ue.Traits,
        CASE WHEN ue.Image IS NULL THEN NULL ELSE CONCAT(N'/api/user-equipment/', ue.UserEquipmentId, N'/image/thumb') END AS ImageUrl
      FROM pf2.UserEquipment ue
      WHERE ue.UserEquipmentId = @userEquipmentId
    `;
  }

  return `
    SELECT
      e.*,
      N'canon' AS ContentType,
      r.Name AS Rarity,
      CAST(NULL AS nvarchar(200)) AS Usage,
      traits.Traits
    FROM pf2.Equipment e
    LEFT JOIN pf2.Rarity r
      ON r.RarityId = e.RarityId
    OUTER APPLY (
      SELECT STRING_AGG(t.Name, ', ') AS Traits
      FROM pf2.EquipmentTrait et
      INNER JOIN pf2.Trait t
        ON t.TraitId = et.TraitId
      WHERE et.EquipmentId = e.EquipmentId
    ) traits
    WHERE e.EquipmentId = @equipmentId
  `;
}

async function fetchEquipmentById(pool, equipmentId) {
  if (equipmentId < 0) {
    await ensureUserEquipmentSchema(pool);
    const result = await pool.request()
      .input('userEquipmentId', sql.Int, -equipmentId)
      .query(equipmentDetailSql('user'));
    return result.recordset?.[0] || null;
  }

  const result = await pool.request()
    .input('equipmentId', sql.Int, equipmentId)
    .query(equipmentDetailSql('canon'));
  return result.recordset?.[0] || null;
}

async function buildUserEquipmentPayload(body) {
  const name = cleanString(body?.name ?? body?.Name, 255);
  if (!name) {
    const err = new Error('Name is required.');
    err.statusCode = 400;
    throw err;
  }

  return {
    name,
    level: cleanInt(body?.level ?? body?.Level, 'Level'),
    rarity: cleanString(body?.rarity ?? body?.Rarity, 100),
    priceText: cleanString(body?.price ?? body?.priceText ?? body?.Price ?? body?.PriceText, 200),
    bulkText: cleanString(body?.bulk ?? body?.bulkText ?? body?.Bulk ?? body?.BulkText, 100),
    usage: cleanString(body?.usage ?? body?.Usage, 200),
    description: cleanString(body?.description ?? body?.Description ?? body?.summary ?? body?.Summary ?? body?.rawMD ?? body?.RawMD, 100000),
    traits: cleanString(body?.traits ?? body?.Traits, 8000),
    itemCategory: cleanString(body?.category ?? body?.itemCategory ?? body?.Category ?? body?.ItemCategory, 255),
    image: await parseImagePayload(body)
  };
}

async function insertUserEquipment(pool, payload) {
  const result = await pool.request()
    .input('name', sql.NVarChar(255), payload.name)
    .input('level', sql.Int, payload.level)
    .input('rarity', sql.NVarChar(100), payload.rarity)
    .input('priceText', sql.NVarChar(200), payload.priceText)
    .input('bulkText', sql.NVarChar(100), payload.bulkText)
    .input('usage', sql.NVarChar(200), payload.usage)
    .input('description', sql.NVarChar(sql.MAX), payload.description)
    .input('traits', sql.NVarChar(sql.MAX), payload.traits)
    .input('itemCategory', sql.NVarChar(255), payload.itemCategory)
    .input('image', sql.VarBinary(sql.MAX), payload.image.buffer)
    .input('imageContentType', sql.NVarChar(100), payload.image.contentType)
    .query(`
      INSERT INTO pf2.UserEquipment (
        Name, Level, Rarity, PriceText, BulkText, Usage, Description, Traits, ItemCategory,
        Image, ImageContentType
      )
      OUTPUT INSERTED.UserEquipmentId
      VALUES (
        @name, @level, @rarity, @priceText, @bulkText, @usage, @description, @traits, @itemCategory,
        @image, @imageContentType
      );
    `);

  return result.recordset?.[0]?.UserEquipmentId;
}

function cleanString(value, maxLength = 4000) {
  if (value === undefined || value === null) return null;
  const clean = String(value).trim();
  if (!clean) return null;
  return clean.slice(0, maxLength);
}

function cleanInt(value, fieldName) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isInteger(n)) {
    const err = new Error(`${fieldName} must be an integer.`);
    err.statusCode = 400;
    throw err;
  }
  return n;
}

function cleanBool(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  const normalized = String(value).trim().toLowerCase();
  if (['true', '1', 'yes'].includes(normalized)) return 1;
  if (['false', '0', 'no'].includes(normalized)) return 0;
  const err = new Error('Boolean fields must be true or false.');
  err.statusCode = 400;
  throw err;
}

function imageFieldPresent(body) {
  return Object.prototype.hasOwnProperty.call(body || {}, 'imageDataUrl')
    || Object.prototype.hasOwnProperty.call(body || {}, 'imageBase64');
}

// Same intake as PUT /image: magic-byte sniff, re-encode, and no GIF/SVG.
async function parseImagePayload(body) {
  if (!imageFieldPresent(body)) return { buffer: null, contentType: null };
  const raw = body.imageBase64 ?? body.imageDataUrl;
  if (raw == null || String(raw).trim() === '') return { buffer: null, contentType: null };
  const decoded = decodeUploadBody({ imageDataUrl: String(raw) }, art.config.intakeBytes);
  return sanitizeImage(decoded, art.config);
}

function formatUserMonsterRawMD(rawMD, name) {
  let text = String(rawMD || '').replace(/\r\n/g, '\n').trim();
  if (!text) return null;
  if (looksLikeHtmlStatBlock(text)) text = htmlStatBlockToText(text);
  if (!text) return null;
  if (!/^#\s+\S/m.test(text)) {
    text = `# ${name || 'Creature'}\n\n${text}`;
  }

  const lines = text.split('\n');
  const structured = lines.findIndex((line, index) => {
    if (index === 0 && line.trim().startsWith('# ')) return false;
    const trimmed = line.trim();
    return trimmed === '---'
      || trimmed.startsWith('## ')
      || trimmed.startsWith('**Source**')
      || trimmed.startsWith('![')
      || trimmed.startsWith('|')
      || /^\*\*(?:Perception|Languages|Skills|Str|Dex|Con|Int|Wis|Cha|AC|HP|Immunities|Weaknesses|Resistances|Speed|Melee|Ranged)\*\*/i.test(trimmed);
  });

  if (structured !== -1) {
    const marker = lines[structured].trim();
    const alreadyMarked = marker === '---'
      || marker.startsWith('## ')
      || marker.startsWith('**Source**')
      || marker.startsWith('![')
      || marker.startsWith('|');
    if (!alreadyMarked) lines.splice(structured, 0, '---');
  }

  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

async function buildUserMonsterPayload(body) {
  const name = cleanString(body?.name ?? body?.Name, 255);
  if (!name) {
    const err = new Error('Name is required.');
    err.statusCode = 400;
    throw err;
  }

  const gameSystem = (cleanString(body?.gameSystem ?? body?.GameSystem, 3) || 'PF2').toUpperCase();
  if (gameSystem !== 'PF2' && gameSystem !== 'SF2') {
    const err = new Error('GameSystem must be PF2 or SF2.');
    err.statusCode = 400;
    throw err;
  }

  return {
    name,
    level: cleanInt(body?.level ?? body?.Level, 'Level'),
    rarity: cleanString(body?.rarity ?? body?.Rarity, 100),
    size: cleanString(body?.size ?? body?.Size, 100),
    alignment: cleanString(body?.alignment ?? body?.Alignment, 100),
    family: cleanString(body?.family ?? body?.Family, 255),
    sourceBook: cleanString(body?.sourceBook ?? body?.SourceBook, 255) || USER_MONSTER_CONTENT_TYPE,
    sourcePage: cleanString(body?.sourcePage ?? body?.SourcePage, 50),
    aonUrl: cleanString(body?.aonUrl ?? body?.AonUrl, 2048),
    gameSystem,
    isUnique: cleanBool(body?.isUnique ?? body?.IsUnique),
    isNpc: cleanBool(body?.isNpc ?? body?.isNPC ?? body?.IsNPC) ?? 0,
    perception: cleanInt(body?.perception ?? body?.Perception, 'Perception'),
    senses: cleanString(body?.senses ?? body?.Senses, 8000),
    languages: cleanString(body?.languages ?? body?.Languages, 8000),
    skills: cleanString(body?.skills ?? body?.Skills, 8000),
    items: cleanString(body?.items ?? body?.Items, 8000),
    strMod: cleanInt(body?.strMod ?? body?.StrMod, 'StrMod'),
    dexMod: cleanInt(body?.dexMod ?? body?.DexMod, 'DexMod'),
    conMod: cleanInt(body?.conMod ?? body?.ConMod, 'ConMod'),
    intMod: cleanInt(body?.intMod ?? body?.IntMod, 'IntMod'),
    wisMod: cleanInt(body?.wisMod ?? body?.WisMod, 'WisMod'),
    chaMod: cleanInt(body?.chaMod ?? body?.ChaMod, 'ChaMod'),
    ac: cleanInt(body?.ac ?? body?.AC, 'AC'),
    fortitude: cleanInt(body?.fortitude ?? body?.Fortitude, 'Fortitude'),
    reflex: cleanInt(body?.reflex ?? body?.Reflex, 'Reflex'),
    will: cleanInt(body?.will ?? body?.Will, 'Will'),
    hp: cleanInt(body?.hp ?? body?.HP, 'HP'),
    immunities: cleanString(body?.immunities ?? body?.Immunities, 8000),
    resistances: cleanString(body?.resistances ?? body?.Resistances, 8000),
    weaknesses: cleanString(body?.weaknesses ?? body?.Weaknesses, 8000),
    speed: cleanString(body?.speed ?? body?.Speed, 8000),
    rawMD: formatUserMonsterRawMD(
      cleanString(body?.rawMD ?? body?.rawMd ?? body?.RawMD ?? body?.description ?? body?.Description, 100000),
      name
    ),
    image: await parseImagePayload(body)
  };
}

function parseUserMonsterId(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n === 0) return null;
  return Math.abs(n);
}

function bindUserMonsterInputs(request, payload, { includeImage = true } = {}) {
  request
    .input('name', sql.NVarChar(255), payload.name)
    .input('level', sql.Int, payload.level)
    .input('rarity', sql.NVarChar(100), payload.rarity)
    .input('size', sql.NVarChar(100), payload.size)
    .input('alignment', sql.NVarChar(100), payload.alignment)
    .input('family', sql.NVarChar(255), payload.family)
    .input('sourceBook', sql.NVarChar(255), payload.sourceBook)
    .input('sourcePage', sql.NVarChar(50), payload.sourcePage)
    .input('aonUrl', sql.NVarChar(2048), payload.aonUrl)
    .input('gameSystem', sql.NVarChar(3), payload.gameSystem)
    .input('isUnique', sql.Bit, payload.isUnique)
    .input('isNpc', sql.Bit, payload.isNpc)
    .input('perception', sql.Int, payload.perception)
    .input('senses', sql.NVarChar(sql.MAX), payload.senses)
    .input('languages', sql.NVarChar(sql.MAX), payload.languages)
    .input('skills', sql.NVarChar(sql.MAX), payload.skills)
    .input('items', sql.NVarChar(sql.MAX), payload.items)
    .input('strMod', sql.Int, payload.strMod)
    .input('dexMod', sql.Int, payload.dexMod)
    .input('conMod', sql.Int, payload.conMod)
    .input('intMod', sql.Int, payload.intMod)
    .input('wisMod', sql.Int, payload.wisMod)
    .input('chaMod', sql.Int, payload.chaMod)
    .input('ac', sql.Int, payload.ac)
    .input('fortitude', sql.Int, payload.fortitude)
    .input('reflex', sql.Int, payload.reflex)
    .input('will', sql.Int, payload.will)
    .input('hp', sql.Int, payload.hp)
    .input('immunities', sql.NVarChar(sql.MAX), payload.immunities)
    .input('resistances', sql.NVarChar(sql.MAX), payload.resistances)
    .input('weaknesses', sql.NVarChar(sql.MAX), payload.weaknesses)
    .input('speed', sql.NVarChar(sql.MAX), payload.speed)
    .input('rawMD', sql.NVarChar(sql.MAX), payload.rawMD);

  if (includeImage) {
    request
      .input('image', sql.VarBinary(sql.MAX), payload.image.buffer)
      .input('imageContentType', sql.NVarChar(100), payload.image.contentType)
      .input('imageSlot', sql.NVarChar(20), payload.image.transparent ? 'transparent' : 'opaque');
  }

  return request;
}

async function insertUserMonster(pool, payload) {
  const result = await bindUserMonsterInputs(pool.request(), payload).query(`
    INSERT INTO pf2.UserMonster (
      Name, Level, Rarity, Size, Alignment, Family, SourceBook, SourcePage, AonUrl, GameSystem,
      IsUnique, IsNPC, Perception, Senses, Languages, Skills, Items,
      StrMod, DexMod, ConMod, IntMod, WisMod, ChaMod,
      AC, Fortitude, Reflex, Will, HP,
      Immunities, Resistances, Weaknesses, Speed, RawMD, Image, ImageContentType,
      OpaqueImage, OpaqueContentType, TransparentImage, TransparentContentType
    )
    OUTPUT INSERTED.UserMonsterId
    VALUES (
      @name, @level, @rarity, @size, @alignment, @family, @sourceBook, @sourcePage, @aonUrl, @gameSystem,
      @isUnique, @isNpc, @perception, @senses, @languages, @skills, @items,
      @strMod, @dexMod, @conMod, @intMod, @wisMod, @chaMod,
      @ac, @fortitude, @reflex, @will, @hp,
      @immunities, @resistances, @weaknesses, @speed, @rawMD, @image, @imageContentType,
      CASE WHEN @imageSlot = N'opaque' THEN @image END,
      CASE WHEN @imageSlot = N'opaque' THEN @imageContentType END,
      CASE WHEN @imageSlot = N'transparent' THEN @image END,
      CASE WHEN @imageSlot = N'transparent' THEN @imageContentType END
    );
  `);
  return result.recordset?.[0]?.UserMonsterId;
}

async function updateUserMonster(pool, userMonsterId, payload) {
  const includeImage = Boolean(payload.image?.buffer);
  const request = bindUserMonsterInputs(pool.request(), payload, { includeImage });
  request.input('userMonsterId', sql.Int, userMonsterId);
  const imageSql = includeImage
    ? `,
        OpaqueImage = CASE WHEN @imageSlot = N'opaque' THEN @image ELSE OpaqueImage END,
        OpaqueContentType = CASE WHEN @imageSlot = N'opaque' THEN @imageContentType ELSE OpaqueContentType END,
        TransparentImage = CASE WHEN @imageSlot = N'transparent' THEN @image ELSE TransparentImage END,
        TransparentContentType = CASE WHEN @imageSlot = N'transparent' THEN @imageContentType ELSE TransparentContentType END,
        Image = COALESCE(
          CASE WHEN @imageSlot = N'opaque' THEN @image ELSE OpaqueImage END,
          CASE WHEN @imageSlot = N'transparent' THEN @image ELSE TransparentImage END),
        ImageContentType = COALESCE(
          CASE WHEN @imageSlot = N'opaque' THEN @imageContentType ELSE OpaqueContentType END,
          CASE WHEN @imageSlot = N'transparent' THEN @imageContentType ELSE TransparentContentType END)`
    : '';

  const result = await request.query(`
    UPDATE pf2.UserMonster
    SET
      Name = @name,
      Level = @level,
      Rarity = @rarity,
      Size = @size,
      Alignment = @alignment,
      Family = @family,
      SourceBook = @sourceBook,
      SourcePage = @sourcePage,
      AonUrl = @aonUrl,
      GameSystem = @gameSystem,
      IsUnique = @isUnique,
      IsNPC = @isNpc,
      Perception = @perception,
      Senses = @senses,
      Languages = @languages,
      Skills = @skills,
      Items = @items,
      StrMod = @strMod,
      DexMod = @dexMod,
      ConMod = @conMod,
      IntMod = @intMod,
      WisMod = @wisMod,
      ChaMod = @chaMod,
      AC = @ac,
      Fortitude = @fortitude,
      Reflex = @reflex,
      Will = @will,
      HP = @hp,
      Immunities = @immunities,
      Resistances = @resistances,
      Weaknesses = @weaknesses,
      Speed = @speed,
      RawMD = @rawMD,
      UpdatedAt = SYSUTCDATETIME()${imageSql}
    WHERE UserMonsterId = @userMonsterId;
  `);

  return Boolean(result.rowsAffected?.[0]);
}

async function userMonsterExists(pool, userMonsterId) {
  const result = await pool.request()
    .input('userMonsterId', sql.Int, userMonsterId)
    .query(`
      SELECT UserMonsterId
      FROM pf2.UserMonster
      WHERE UserMonsterId = @userMonsterId;
    `);
  return Boolean(result.recordset?.[0]);
}

function logSection(title) {
  if (!debugSqlEnabled()) return;
  console.log('\n' + '='.repeat(100));
  console.log(title);
  console.log('='.repeat(100));
}

function logValue(label, value) {
  if (!debugSqlEnabled()) return;
  console.log(label, value);
}

function logError(err) {
  console.error('\n' + '!'.repeat(100));
  console.error('ERROR');
  console.error('!'.repeat(100));
  console.error('Message:', getErrorMessage(err));
  console.error('Name:', err.name);
  console.error('Code:', err.code);
  console.error('Number:', err.number);
  console.error('State:', err.state);
  console.error('Class:', err.class);
  console.error('LineNumber:', err.lineNumber);
  console.error('ServerName:', err.serverName);
  console.error('ProcName:', err.procName);

  if (err.originalError) {
    console.error('OriginalError:', err.originalError);
  }

  if (err.precedingErrors) {
    console.error('PrecedingErrors:', err.precedingErrors);
  }

  console.error('Stack:', err.stack);
}

function getErrorMessage(err) {
  if (!err) return 'Unknown error';

  const candidates = [
    err.message,
    err.originalError?.message,
    err.originalError?.info?.message,
    err.precedingErrors?.[0]?.message,
    err.info?.message,
    err.code
  ];

  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate && candidate !== '[object Object]') {
      return candidate;
    }
  }

  if (typeof err.originalError === 'string' && err.originalError) {
    return err.originalError;
  }

  if (typeof err.message === 'object' && err.message) {
    try {
      return JSON.stringify(err.message);
    } catch {
      return 'Database error';
    }
  }

  if (
    !String(process.env.SQL_USER || '').trim() &&
    String(process.env.SQL_TRUSTED_CONNECTION || '').toLowerCase() !== 'true' &&
    process.platform !== 'win32'
  ) {
    return 'Database login failed. Set SQL_TRUSTED_CONNECTION=true or provide SQL_USER and SQL_PASSWORD in server/.env';
  }

  try {
    const serialized = JSON.stringify(err, Object.getOwnPropertyNames(err));
    if (serialized && serialized !== '{}' && serialized !== '[object Object]') {
      return serialized;
    }
  } catch {
    // fall through
  }

  return 'Database error';
}

let sourcePurchaseUrlByNamePromise;

async function getSourcePurchaseUrlMap(pool) {
  if (!sourcePurchaseUrlByNamePromise) {
    sourcePurchaseUrlByNamePromise = pool.request().query(`
      SELECT sb.Name, sbp.StoreUrl
      FROM pf2.SourceBook sb
      INNER JOIN pf2.SourceBookPurchase sbp
        ON sbp.SourceBookPurchaseId = sb.SourcePurchaseID
    `).then((result) => {
      const map = new Map();
      for (const row of result.recordset || []) {
        map.set(row.Name, row.StoreUrl);
      }
      return map;
    }).catch((err) => {
      sourcePurchaseUrlByNamePromise = null;
      throw err;
    });
  }

  return sourcePurchaseUrlByNamePromise;
}

function buildSourcePurchaseUrl(sourceBook, urlMap) {
  if (!sourceBook) return null;

  const names = String(sourceBook).split(',').map((part) => part.trim()).filter(Boolean);
  const urls = names.map((name) => urlMap.get(name) || '');

  if (urls.every((url) => !url)) return null;
  return urls.join(', ');
}

async function attachSourcePurchaseUrls(pool, rows) {
  if (!rows.length) return rows;

  const urlMap = await getSourcePurchaseUrlMap(pool);
  for (const row of rows) {
    row.SourcePurchaseURL = buildSourcePurchaseUrl(row.SourceBook, urlMap);
  }

  return rows;
}

function sourcesOuterApplySql(entityAlias, linkTable, entityIdColumn) {
  const linkSortColumn = {
    EquipmentSourceLink: 'EquipmentSourceLinkId',
    FeatSourceLink: 'FeatSourceLinkId',
    SpellSourceLink: 'SpellSourceLinkId'
  }[linkTable];

  return `
      OUTER APPLY (
        SELECT
          STRING_AGG(src.Name, ', ') WITHIN GROUP (ORDER BY src.SortOrder, src.Name) AS SourceBook,
          NULLIF(
            STRING_AGG(CAST(ISNULL(src.StoreUrl, '') AS NVARCHAR(MAX)), ', ') WITHIN GROUP (ORDER BY src.SortOrder, src.Name),
            ''
          ) AS SourcePurchaseURL
        FROM (
          SELECT sourceRows.Name, MAX(sourceRows.StoreUrl) AS StoreUrl, MIN(sourceRows.SortOrder) AS SortOrder
          FROM (
            SELECT sb.Name, sbp.StoreUrl, 0 AS SortOrder
            WHERE sb.Name IS NOT NULL
            UNION ALL
            SELECT lsb.Name, lsbp.StoreUrl, link.${linkSortColumn} AS SortOrder
            FROM pf2.${linkTable} link
            INNER JOIN pf2.SourceBook lsb
              ON lsb.SourceBookId = link.SourceBookId
            LEFT JOIN pf2.SourceBookPurchase lsbp
              ON lsbp.SourceBookPurchaseId = lsb.SourcePurchaseID
            WHERE link.${entityIdColumn} = ${entityAlias}.${entityIdColumn}
          ) sourceRows
          GROUP BY sourceRows.Name
        ) src
      ) sources`;
}

function normalizeSortBy(value) {
  if (!value) return 'Name';
  const clean = String(value).trim();
  return allowedSortColumns.has(clean) ? clean : 'Name';
}

function normalizeSpellSortBy(value) {
  if (!value) return 'Name';
  const clean = String(value).trim();
  return allowedSpellSortColumns.has(clean) ? clean : 'Name';
}

function normalizeFeatSortBy(value) {
  if (!value) return 'Name';
  const clean = String(value).trim();
  return allowedFeatSortColumns.has(clean) ? clean : 'Name';
}

function normalizeEquipmentSortBy(value) {
  if (!value) return 'Name';
  const clean = String(value).trim();
  return allowedEquipmentSortColumns.has(clean) ? clean : 'Name';
}

function normalizeSortDir(value) {
  return String(value || 'asc').toLowerCase() === 'desc' ? 'DESC' : 'ASC';
}

function buildOrderBy(sortBy, sortDir) {
  const parts = [];

  parts.push(`${sortBy} ${sortDir}`);

  // Tie-breaker. Do not duplicate the selected sort column.
  if (sortBy !== 'Name') {
    parts.push('Name ASC');
  }

  // Final deterministic tie-breaker.
  if (sortBy !== 'MonsterId') {
    parts.push('MonsterId ASC');
  }

  return parts.join(', ');
}

function buildSpellOrderBy(sortBy, sortDir) {
  const sortExpressions = {
    Name: 's.Name',
    Rank: 's.Rank',
    SpellType: 's.SpellType',
    Rarity: 'r.Name',
    SourceBook: 'sources.SourceBook',
    Traditions: 'traditions.Traditions',
    Traits: 'traits.Traits',
    Actions: 's.Actions',
    Defense: 's.Defense',
    Duration: 's.Duration'
  };

  const expression = sortExpressions[sortBy] || 's.Name';
  const parts = [`${expression} ${sortDir}`];

  if (sortBy !== 'Name') {
    parts.push('s.Name ASC');
  }

  parts.push('s.SpellId ASC');

  return parts.join(', ');
}

function buildFeatOrderBy(sortBy, sortDir) {
  const sortExpressions = {
    Name: 'f.Name',
    Level: 'f.Level',
    FeatType: 'f.FeatType',
    Rarity: 'f.Rarity',
    SourceBook: 'sources.SourceBook',
    Traits: 'traits.Traits',
    PFS: 'f.PFS',
    IsStandardAncestryFeat: 'f.IsStandardAncestryFeat'
  };

  const expression = sortExpressions[sortBy] || 'f.Name';
  const parts = [`${expression} ${sortDir}`];

  if (sortBy !== 'Name') {
    parts.push('f.Name ASC');
  }

  parts.push('f.FeatId ASC');

  return parts.join(', ');
}

function buildEquipmentOrderBy(sortBy, sortDir) {
  const sortExpressions = {
    Name: 'e.Name',
    Level: 'e.Level',
    EquipmentType: 'e.EquipmentType',
    SearchCategory: 'e.SearchCategory',
    ItemCategory: 'e.ItemCategory',
    ItemSubcategory: 'e.ItemSubcategory',
    Rarity: 'r.Name',
    SourceBook: 'sources.SourceBook',
    Traits: 'traits.Traits',
    PriceCp: 'e.PriceCp',
    BulkValue: 'e.BulkValue',
    WeaponCategory: 'e.WeaponCategory',
    ArmorCategory: 'e.ArmorCategory'
  };

  const expression = sortExpressions[sortBy] || 'e.Name';
  const parts = [`${expression} ${sortDir}`];

  if (sortBy !== 'Name') {
    parts.push('e.Name ASC');
  }

  parts.push('e.EquipmentId ASC');

  return parts.join(', ');
}

function addNameStartsWithFilter(request, where, debugParams, column, value) {
  if (value === undefined || value === null || String(value).trim() === '') return;

  const letter = String(value).trim().slice(0, 1).toUpperCase();
  if (!/^[A-Z]$/.test(letter)) {
    debugParams.nameStartsWith = {
      skipped: true,
      reason: 'expected A-Z',
      value
    };
    return;
  }

  const sqlValue = `${letter}%`;
  request.input('nameStartsWith', sql.NVarChar(2), sqlValue);
  where.push(`${column} LIKE @nameStartsWith`);

  debugParams.nameStartsWith = {
    type: 'NVarChar',
    value: sqlValue,
    original: letter,
    column
  };
}

function addStringFilter(request, where, debugParams, column, paramName, value, exact = false) {
  if (value === undefined || value === null || String(value).trim() === '') return;

  const clean = String(value).trim();
  const sqlValue = exact ? clean : `%${clean}%`;

  request.input(paramName, sql.NVarChar, sqlValue);

  where.push(exact ? `${column} = @${paramName}` : `${column} LIKE @${paramName}`);

  debugParams[paramName] = {
    type: 'NVarChar',
    value: sqlValue,
    original: clean,
    column,
    exact
  };
}

function addIntFilter(request, where, debugParams, column, paramName, value, operator) {
  if (value === undefined || value === null || String(value).trim() === '') return;

  const n = Number(value);

  if (!Number.isInteger(n)) {
    debugParams[paramName] = {
      skipped: true,
      reason: 'not an integer',
      value
    };
    return;
  }

  request.input(paramName, sql.Int, n);
  where.push(`${column} ${operator} @${paramName}`);

  debugParams[paramName] = {
    type: 'Int',
    value: n,
    column,
    operator
  };
}

function isMissingArtQuery(value) {
  const normalized = String(value ?? '').toLowerCase();
  return normalized === 'true' || normalized === '1';
}

function addMissingArtFilter(where, debugParams, value) {
  if (value === undefined || value === null || value === '') return;

  const normalized = String(value).toLowerCase();
  if (!['true', '1'].includes(normalized)) {
    debugParams.missingArt = {
      skipped: true,
      reason: 'not enabled',
      value
    };
    return;
  }

  where.push(`(
    (ContentType = N'canon' AND NOT EXISTS (
      SELECT 1
      FROM pf2.vwMonsterImagePresent img
      WHERE img.MonsterID = creatures.MonsterId
    ))
    OR (ContentType = N'user generated' AND ImageUrl IS NULL)
  )`);
  debugParams.missingArt = {
    type: 'exists',
    value: true,
    column: 'vwMonsterImagePresent / UserMonster.Image'
  };
}

function addBoolFilter(request, where, debugParams, column, paramName, value) {
  if (value === undefined || value === null || value === '') return;

  const normalized = String(value).toLowerCase();

  if (!['true', 'false', '1', '0'].includes(normalized)) {
    debugParams[paramName] = {
      skipped: true,
      reason: 'not a boolean',
      value
    };
    return;
  }

  const bit = normalized === 'true' || normalized === '1' ? 1 : 0;

  request.input(paramName, sql.Bit, bit);
  where.push(`${column} = @${paramName}`);

  debugParams[paramName] = {
    type: 'Bit',
    value: bit,
    column
  };
}

function addFullTextFilter(request, where, debugParams, {
  paramName,
  table,
  idColumn,
  columns,
  value,
  outerColumn
}) {
  if (value === undefined || value === null || String(value).trim() === '') return;

  const clean = String(value).trim();
  const ft = `"${clean.replace(/"/g, '""')}*"`;
  const columnList = columns.join(', ');

  request.input(paramName, sql.NVarChar(4000), ft);

  where.push(`
    ${outerColumn} IN (
      SELECT ${idColumn}
      FROM ${table}
      WHERE CONTAINS((${columnList}), @${paramName})
    )
  `);

  debugParams[paramName] = {
    type: 'FullText',
    value: ft,
    table,
    columns: columnList
  };
}

app.get('/api/config', (req, res) => {
  res.json({
    enableArt: artGloballyEnabled(),
    artUnlocked: isArtEnabled(req),
    artUpload: isArtUploadAllowed(req),
    adminUnlocked: isAdminEnabled(req)
  });
});

app.post('/api/art/unlock', (req, res) => {
  const ip = clientIp(req);
  if (artGloballyEnabled()) {
    res.json({ ok: true, enableArt: true, artUnlocked: true });
    return;
  }

  if (!art.hasSecret()) {
    console.warn(`[art-unlock] rejected ip=${ip} reason=not_configured`);
    res.status(503).json({ error: 'Art unlock is not configured.' });
    return;
  }

  const artMatch = art.matchPassword(req.body?.password);
  if (!artMatch) {
    recordUnlockFailure(res, ip, 'art', artAttemptLimiter);
    return;
  }

  artAttemptLimiter.succeed(ip);
  res.cookie(ART_COOKIE, art.signCookie(artMatch), artCookieOptions(req));
  res.json({ ok: true, enableArt: false, artUnlocked: true });
});

app.post('/api/admin/unlock', (req, res) => {
  const ip = clientIp(req);
  if (!adminUnlockConfigured()) {
    console.warn(`[admin-unlock] rejected ip=${ip} reason=not_configured`);
    res.status(503).json({ error: 'Admin unlock is not configured.' });
    return;
  }

  if (!passwordMatches(req.body?.password, adminUnlockSecret())) {
    recordUnlockFailure(res, ip, 'admin', adminAttemptLimiter);
    return;
  }

  adminAttemptLimiter.succeed(ip);
  res.cookie(ADMIN_COOKIE, signUnlock('admin', adminCookieSecret()), artCookieOptions(req));
  res.json({ ok: true, adminUnlocked: true });
});

app.post('/api/admin/lock', (req, res) => {
  res.clearCookie(ADMIN_COOKIE, artCookieOptions(req));
  res.json({ ok: true, adminUnlocked: false });
});

app.get('/api/health', async (_req, res) => {
  const started = Date.now();

  try {
    logSection('GET /api/health');

    const pool = await getPool();
    const result = await pool.request().query('SELECT 1 AS ok');

    logValue('Health result:', result.recordset);

    res.json({
      ok: true,
      db: result.recordset[0].ok === 1,
      elapsedMs: Date.now() - started
    });
  } catch (err) {
    logError(err);
    res.status(500).json({
      ok: false,
      error: getErrorMessage(err)
    });
  }
});

app.get('/api/lookups', async (_req, res) => {
  const started = Date.now();

  try {
    logSection('GET /api/lookups');

    const pool = await getPool();

    const lookupSql = `
      SELECT 'rarity' AS Type, RarityId AS Id, Name FROM pf2.Rarity
      UNION ALL SELECT 'size', SizeId, Name FROM pf2.SizeCategory
      UNION ALL SELECT 'alignment', AlignmentId, Name FROM pf2.Alignment
      UNION ALL SELECT 'family', FamilyId, Name FROM pf2.MonsterFamily
      UNION ALL SELECT 'sourceBook', SourceBookId, Name FROM pf2.SourceBook
      ORDER BY Type, Name;
    `;

    logValue('SQL:', lookupSql);

    const result = await pool.request().query(lookupSql);

    const lookups = {
      rarity: [],
      size: [],
      alignment: [],
      family: [],
      sourceBook: []
    };

    for (const row of result.recordset) {
      lookups[row.Type].push({
        id: row.Id,
        name: row.Name
      });
    }

    logValue('Lookup row count:', result.recordset.length);
    logValue('Elapsed ms:', Date.now() - started);

    res.json(lookups);
  } catch (err) {
    logError(err);
    res.status(500).json({
      error: getErrorMessage(err)
    });
  }
});

app.get('/api/spell-lookups', async (_req, res) => {
  const started = Date.now();

  try {
    logSection('GET /api/spell-lookups');

    const pool = await getPool();

    const lookupSql = `
      SELECT 'rarity' AS Type, RarityId AS Id, Name FROM pf2.Rarity
      UNION ALL SELECT 'sourceBook', SourceBookId, Name FROM pf2.SourceBook
      UNION ALL SELECT 'tradition', TraditionId, Name FROM pf2.Tradition
      UNION ALL SELECT 'trait', TraitId, Name FROM pf2.Trait
      ORDER BY Type, Name;
    `;

    logValue('SQL:', lookupSql);

    const result = await pool.request().query(lookupSql);

    const lookups = {
      rarity: [],
      sourceBook: [],
      tradition: [],
      trait: []
    };

    for (const row of result.recordset) {
      lookups[row.Type].push({
        id: row.Id,
        name: row.Name
      });
    }

    logValue('Lookup row count:', result.recordset.length);
    logValue('Elapsed ms:', Date.now() - started);

    res.json(lookups);
  } catch (err) {
    logError(err);
    res.status(500).json({
      error: getErrorMessage(err)
    });
  }
});

app.get('/api/feat-lookups', async (_req, res) => {
  const started = Date.now();

  try {
    logSection('GET /api/feat-lookups');

    const pool = await getPool();

    const lookupSql = `
      SELECT 'rarity' AS Type, RarityId AS Id, Name FROM pf2.Rarity
      UNION ALL SELECT 'sourceBook', SourceBookId, Name FROM pf2.SourceBook
      UNION ALL SELECT 'trait', TraitId, Name FROM pf2.Trait
      ORDER BY Type, Name;
    `;

    logValue('SQL:', lookupSql);

    const result = await pool.request().query(lookupSql);

    const lookups = {
      rarity: [],
      sourceBook: [],
      trait: []
    };

    for (const row of result.recordset) {
      lookups[row.Type].push({
        id: row.Id,
        name: row.Name
      });
    }

    logValue('Lookup row count:', result.recordset.length);
    logValue('Elapsed ms:', Date.now() - started);

    res.json(lookups);
  } catch (err) {
    logError(err);
    res.status(500).json({
      error: getErrorMessage(err)
    });
  }
});

app.get('/api/equipment-lookups', async (_req, res) => {
  const started = Date.now();

  try {
    logSection('GET /api/equipment-lookups');

    const pool = await getPool();

    const lookupSql = `
      SELECT 'rarity' AS Type, RarityId AS Id, Name FROM pf2.Rarity
      UNION ALL SELECT 'sourceBook', SourceBookId, Name FROM pf2.SourceBook
      UNION ALL SELECT 'trait', TraitId, Name FROM pf2.Trait
      ORDER BY Type, Name;
    `;

    logValue('SQL:', lookupSql);

    const result = await pool.request().query(lookupSql);

    const lookups = {
      rarity: [],
      sourceBook: [],
      trait: []
    };

    for (const row of result.recordset) {
      lookups[row.Type].push({
        id: row.Id,
        name: row.Name
      });
    }

    logValue('Lookup row count:', result.recordset.length);
    logValue('Elapsed ms:', Date.now() - started);

    res.json(lookups);
  } catch (err) {
    logError(err);
    res.status(500).json({
      error: getErrorMessage(err)
    });
  }
});

async function sendUserEquipmentSearch(req, res, pool, started) {
  await ensureUserEquipmentSchema(pool);
  const request = pool.request();
  const where = [];
  const debugParams = {};

  addStringFilter(request, where, debugParams, 'ue.Name', 'name', req.query.name);
  addNameStartsWithFilter(request, where, debugParams, 'ue.Name', req.query.nameStartsWith);
  addIntFilter(request, where, debugParams, 'ue.Level', 'levelMin', req.query.levelMin, '>=');
  addIntFilter(request, where, debugParams, 'ue.Level', 'levelMax', req.query.levelMax, '<=');
  addStringFilter(request, where, debugParams, 'ue.ItemCategory', 'equipmentType', req.query.equipmentType);
  addStringFilter(request, where, debugParams, 'ue.ItemCategory', 'searchCategory', req.query.searchCategory);
  addStringFilter(request, where, debugParams, 'ue.ItemCategory', 'itemCategory', req.query.itemCategory);
  addStringFilter(request, where, debugParams, 'ue.Rarity', 'rarity', req.query.rarity, true);
  addStringFilter(request, where, debugParams, 'ue.PriceText', 'price', req.query.price);
  addStringFilter(request, where, debugParams, 'ue.BulkText', 'bulk', req.query.bulk);
  addStringFilter(request, where, debugParams, 'ue.Traits', 'trait', req.query.trait);

  if (req.query.text !== undefined && req.query.text !== null && String(req.query.text).trim() !== '') {
    const clean = String(req.query.text).trim();
    request.input('textLike', sql.NVarChar, `%${clean}%`);
    where.push('(ue.Name LIKE @textLike OR ue.Description LIKE @textLike OR ue.Traits LIKE @textLike)');
    debugParams.text = { type: 'NVarChar', value: `%${clean}%`, column: 'Name, Description, Traits' };
  }

  const canonOnly = [
    'itemSubcategory', 'sourceBook', 'pfs', 'weaponCategory', 'weaponGroup', 'weaponType',
    'damageType', 'armorCategory', 'priceMin', 'priceMax'
  ];
  if (canonOnly.some((key) => String(req.query[key] ?? '').trim() !== '')) {
    where.push('1 = 0');
  }

  const { limit, offset } = parsePage(req.query);
  const sortBy = normalizeEquipmentSortBy(req.query.sortBy);
  const sortDir = normalizeSortDir(req.query.sortDir);
  const sortExpressions = {
    Name: 'ue.Name',
    Level: 'ue.Level',
    EquipmentType: 'ue.ItemCategory',
    SearchCategory: 'ue.ItemCategory',
    ItemCategory: 'ue.ItemCategory',
    ItemSubcategory: 'ue.Name',
    Rarity: 'ue.Rarity',
    SourceBook: 'ue.Name',
    Traits: 'ue.Traits',
    PriceCp: 'ue.PriceText',
    BulkValue: 'ue.BulkText',
    WeaponCategory: 'ue.Name',
    ArmorCategory: 'ue.Name'
  };
  const expression = sortExpressions[sortBy] || 'ue.Name';
  const orderBySql = sortBy === 'Name'
    ? `${expression} ${sortDir}, ue.UserEquipmentId ASC`
    : `${expression} ${sortDir}, ue.Name ASC, ue.UserEquipmentId ASC`;

  request.input('limit', sql.Int, limit);
  request.input('offset', sql.Int, offset);
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const query = `
    SELECT
      -ue.UserEquipmentId AS EquipmentId,
      CAST(NULL AS int) AS AonId,
      CAST(NULL AS nvarchar(255)) AS AonKey,
      CAST(NULL AS nvarchar(2048)) AS AonUrl,
      ue.Name,
      ue.Level,
      ue.ItemCategory AS EquipmentType,
      CAST(NULL AS nvarchar(255)) AS SearchCategory,
      ue.ItemCategory,
      CAST(NULL AS nvarchar(255)) AS ItemSubcategory,
      ue.Rarity,
      CAST(NULL AS nvarchar(255)) AS SourceBook,
      CAST(NULL AS nvarchar(2048)) AS SourcePurchaseURL,
      CAST(NULL AS int) AS SourcePage,
      ue.Traits,
      CAST(NULL AS nvarchar(100)) AS PFS,
      CAST(NULL AS int) AS PriceCp,
      ue.PriceText,
      CAST(NULL AS decimal(18, 4)) AS BulkValue,
      ue.BulkText,
      ue.Description AS Summary,
      CAST(NULL AS nvarchar(255)) AS RemasterId,
      CAST(NULL AS nvarchar(max)) AS BaseItemText,
      CAST(NULL AS nvarchar(max)) AS SpellText,
      CAST(NULL AS nvarchar(max)) AS StageText,
      CAST(NULL AS nvarchar(255)) AS WeaponCategory,
      CAST(NULL AS nvarchar(255)) AS WeaponGroup,
      CAST(NULL AS nvarchar(255)) AS WeaponType,
      CAST(NULL AS nvarchar(255)) AS Damage,
      CAST(NULL AS int) AS DamageDie,
      CAST(NULL AS nvarchar(255)) AS DamageType,
      CAST(NULL AS nvarchar(50)) AS Hands,
      CAST(NULL AS nvarchar(max)) AS AmmunitionText,
      CAST(NULL AS nvarchar(255)) AS ArmorCategory,
      CAST(NULL AS nvarchar(max)) AS ArmorGroupText,
      CAST(NULL AS int) AS AC,
      CAST(NULL AS int) AS Hardness,
      CAST(NULL AS nvarchar(255)) AS HardnessText,
      CAST(NULL AS int) AS HP,
      CAST(NULL AS nvarchar(255)) AS HPText,
      ue.ContentType,
      CASE WHEN ue.Image IS NULL THEN NULL ELSE CONCAT(N'/api/user-equipment/', ue.UserEquipmentId, N'/image/thumb') END AS ImageUrl
    FROM pf2.UserEquipment ue
    ${whereSql}
    ORDER BY ${orderBySql}
    OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY;

    SELECT COUNT(*) AS Total
    FROM pf2.UserEquipment ue
    ${whereSql};
  `;

  const result = await request.query(query);
  const rows = result.recordsets?.[0] || [];
  const total = result.recordsets?.[1]?.[0]?.Total || 0;
  if (isArtEnabled(req)) art.filterRows(req, rows);
  else {
    hideArtUrls(rows);
    art.filterRows(req, rows);
  }
  logValue('Rows returned:', rows.length);
  logValue('Total:', total);
  logValue('Elapsed ms:', Date.now() - started);
  res.json({
    rows,
    total,
    limit,
    offset,
    debug: debugSqlEnabled()
      ? { where, params: debugParams, sortBy, sortDir, orderBySql, elapsedMs: Date.now() - started }
      : undefined
  });
}

async function hydrateEquipmentPage(pool, ids) {
  const canonIds = ids.filter((id) => id > 0);
  const userIds = ids.filter((id) => id < 0).map((id) => -id);
  const request = pool.request();
  canonIds.forEach((id, index) => request.input(`canonEquip${index}`, sql.Int, id));
  userIds.forEach((id, index) => request.input(`userEquip${index}`, sql.Int, id));
  const canonIn = canonIds.length
    ? `e.EquipmentId IN (${canonIds.map((_, index) => `@canonEquip${index}`).join(', ')})`
    : '1 = 0';
  const userIn = userIds.length
    ? `ue.UserEquipmentId IN (${userIds.map((_, index) => `@userEquip${index}`).join(', ')})`
    : '1 = 0';
  const result = await request.query(`
    SELECT
      e.EquipmentId,
      e.AonId,
      e.AonKey,
      e.AonUrl,
      e.Name,
      e.Level,
      e.EquipmentType,
      e.SearchCategory,
      e.ItemCategory,
      e.ItemSubcategory,
      r.Name AS Rarity,
      sources.SourceBook,
      sources.SourcePurchaseURL,
      e.SourcePage,
      traits.Traits,
      e.PFS,
      e.PriceCp,
      e.PriceText,
      e.BulkValue,
      e.BulkText,
      e.Summary,
      e.RemasterId,
      e.BaseItemText,
      e.SpellText,
      e.StageText,
      e.WeaponCategory,
      e.WeaponGroup,
      e.WeaponType,
      e.Damage,
      e.DamageDie,
      e.DamageType,
      e.Hands,
      e.AmmunitionText,
      e.ArmorCategory,
      e.ArmorGroupText,
      e.AC,
      e.Hardness,
      e.HardnessText,
      e.HP,
      e.HPText,
      N'canon' AS ContentType,
      CAST(NULL AS nvarchar(200)) AS ImageUrl
    FROM pf2.Equipment e
    LEFT JOIN pf2.Rarity r ON r.RarityId = e.RarityId
    LEFT JOIN pf2.SourceBook sb ON sb.SourceBookId = e.SourceBookId
    LEFT JOIN pf2.SourceBookPurchase sbp ON sbp.SourceBookPurchaseId = sb.SourcePurchaseID
    OUTER APPLY (
      SELECT STRING_AGG(t.Name, ', ') AS Traits
      FROM pf2.EquipmentTrait et
      INNER JOIN pf2.Trait t ON t.TraitId = et.TraitId
      WHERE et.EquipmentId = e.EquipmentId
    ) traits
    ${sourcesOuterApplySql('e', 'EquipmentSourceLink', 'EquipmentId')}
    WHERE ${canonIn}

    UNION ALL

    SELECT
      -ue.UserEquipmentId AS EquipmentId,
      CAST(NULL AS int),
      CAST(NULL AS nvarchar(255)),
      CAST(NULL AS nvarchar(2048)),
      ue.Name,
      ue.Level,
      ue.ItemCategory,
      CAST(NULL AS nvarchar(255)),
      ue.ItemCategory,
      CAST(NULL AS nvarchar(255)),
      ue.Rarity,
      CAST(NULL AS nvarchar(255)),
      CAST(NULL AS nvarchar(2048)),
      CAST(NULL AS int),
      ue.Traits,
      CAST(NULL AS nvarchar(100)),
      CAST(NULL AS int),
      ue.PriceText,
      CAST(NULL AS decimal(18, 4)),
      ue.BulkText,
      ue.Description,
      CAST(NULL AS nvarchar(255)),
      CAST(NULL AS nvarchar(max)),
      CAST(NULL AS nvarchar(max)),
      CAST(NULL AS nvarchar(max)),
      CAST(NULL AS nvarchar(255)),
      CAST(NULL AS nvarchar(255)),
      CAST(NULL AS nvarchar(255)),
      CAST(NULL AS nvarchar(255)),
      CAST(NULL AS int),
      CAST(NULL AS nvarchar(255)),
      CAST(NULL AS nvarchar(50)),
      CAST(NULL AS nvarchar(max)),
      CAST(NULL AS nvarchar(255)),
      CAST(NULL AS nvarchar(max)),
      CAST(NULL AS int),
      CAST(NULL AS int),
      CAST(NULL AS nvarchar(255)),
      CAST(NULL AS int),
      CAST(NULL AS nvarchar(255)),
      ue.ContentType,
      CASE WHEN ue.Image IS NULL THEN NULL ELSE CONCAT(N'/api/user-equipment/', ue.UserEquipmentId, N'/image/thumb') END
    FROM pf2.UserEquipment ue
    WHERE ${userIn};
  `);
  const byId = new Map((result.recordset || []).map((row) => [row.EquipmentId, row]));
  return ids.map((id) => byId.get(id)).filter(Boolean);
}

app.get('/api/equipment', async (req, res) => {
  const started = Date.now();

  try {
    logSection('GET /api/equipment');
    logValue('Raw query params:', req.query);

    const pool = await getPool();
    const requestedContentType = String(req.query.contentType ?? '').trim().toLowerCase();
    if (requestedContentType === USER_MONSTER_CONTENT_TYPE) {
      await sendUserEquipmentSearch(req, res, pool, started);
      return;
    }
    const includeUserEquipment = requestedContentType !== 'canon';
    if (includeUserEquipment) await ensureUserEquipmentSchema(pool);

    const request = pool.request();

    const where = [];
    const debugParams = {};

    addStringFilter(request, where, debugParams, 'e.Name', 'name', req.query.name);
    addNameStartsWithFilter(request, where, debugParams, 'e.Name', req.query.nameStartsWith);
    addIntFilter(request, where, debugParams, 'e.Level', 'levelMin', req.query.levelMin, '>=');
    addIntFilter(request, where, debugParams, 'e.Level', 'levelMax', req.query.levelMax, '<=');
    addStringFilter(request, where, debugParams, 'e.EquipmentType', 'equipmentType', req.query.equipmentType);
    addStringFilter(request, where, debugParams, 'e.SearchCategory', 'searchCategory', req.query.searchCategory);
    addStringFilter(request, where, debugParams, 'e.ItemCategory', 'itemCategory', req.query.itemCategory);
    addStringFilter(request, where, debugParams, 'e.ItemSubcategory', 'itemSubcategory', req.query.itemSubcategory);
    addStringFilter(request, where, debugParams, 'r.Name', 'rarity', req.query.rarity, true);
    addStringFilter(request, where, debugParams, 'sources.SourceBook', 'sourceBook', req.query.sourceBook);
    addStringFilter(request, where, debugParams, 'e.PFS', 'pfs', req.query.pfs);
    addStringFilter(request, where, debugParams, 'e.PriceText', 'price', req.query.price);
    addStringFilter(request, where, debugParams, 'e.BulkText', 'bulk', req.query.bulk);
    addStringFilter(request, where, debugParams, 'e.WeaponCategory', 'weaponCategory', req.query.weaponCategory);
    addStringFilter(request, where, debugParams, 'e.WeaponGroup', 'weaponGroup', req.query.weaponGroup);
    addStringFilter(request, where, debugParams, 'e.WeaponType', 'weaponType', req.query.weaponType);
    addStringFilter(request, where, debugParams, 'e.DamageType', 'damageType', req.query.damageType);
    addStringFilter(request, where, debugParams, 'e.ArmorCategory', 'armorCategory', req.query.armorCategory);
    addIntFilter(request, where, debugParams, 'e.PriceCp', 'priceMin', req.query.priceMin, '>=');
    addIntFilter(request, where, debugParams, 'e.PriceCp', 'priceMax', req.query.priceMax, '<=');

    if (req.query.trait && String(req.query.trait).trim() !== '') {
      const clean = String(req.query.trait).trim();
      request.input('trait', sql.NVarChar, clean);
      where.push(`
        EXISTS (
          SELECT 1
          FROM pf2.EquipmentTrait etFilter
          INNER JOIN pf2.Trait tFilter
            ON tFilter.TraitId = etFilter.TraitId
          WHERE etFilter.EquipmentId = e.EquipmentId
            AND tFilter.Name = @trait
        )
      `);
      debugParams.trait = {
        type: 'NVarChar',
        value: clean,
        table: 'pf2.EquipmentTrait',
        exact: true
      };
    }

    addFullTextFilter(request, where, debugParams, {
      paramName: 'text',
      table: 'pf2.Equipment',
      idColumn: 'EquipmentId',
      columns: ['Name', 'Summary', 'RawText', 'BaseItemText', 'SpellText', 'StageText'],
      value: req.query.text,
      outerColumn: 'e.EquipmentId'
    });

    const { limit, offset } = parsePage(req.query);

    const sortBy = normalizeEquipmentSortBy(req.query.sortBy);
    const sortDir = normalizeSortDir(req.query.sortDir);
    const orderBySql = buildEquipmentOrderBy(sortBy, sortDir);

    request.input('limit', sql.Int, limit);
    request.input('offset', sql.Int, offset);

    debugParams.limit = {
      type: 'Int',
      value: limit
    };

    debugParams.offset = {
      type: 'Int',
      value: offset
    };

    const equipmentSortNeeds = {
      traits: sortBy === 'Traits',
      sources: sortBy === 'SourceBook'
    };
    const traitApplySql = equipmentSortNeeds.traits ? `
      OUTER APPLY (
        SELECT STRING_AGG(t.Name, ', ') AS Traits
        FROM pf2.EquipmentTrait et
        INNER JOIN pf2.Trait t ON t.TraitId = et.TraitId
        WHERE et.EquipmentId = e.EquipmentId
      ) traits` : '';
    const sourceApplySql = equipmentSortNeeds.sources || where.some((clause) => clause.includes('sources.'))
      ? sourcesOuterApplySql('e', 'EquipmentSourceLink', 'EquipmentId')
      : '';

    const fromSql = `
      FROM pf2.Equipment e
      LEFT JOIN pf2.Rarity r
        ON r.RarityId = e.RarityId
      ${traitApplySql}
      ${sourceApplySql}
    `;

    const countFromSql = `
      FROM pf2.Equipment e
      ${where.some((clause) => clause.includes('r.')) ? `LEFT JOIN pf2.Rarity r ON r.RarityId = e.RarityId` : ''}
      ${where.some((clause) => clause.includes('sources.')) ? sourcesOuterApplySql('e', 'EquipmentSourceLink', 'EquipmentId') : ''}
    `;

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const userWhere = [];
    const appliedFilter = (key) => debugParams[key] && !debugParams[key].skipped;
    if (includeUserEquipment) {
      if (appliedFilter('name')) userWhere.push('ue.Name LIKE @name');
      if (appliedFilter('nameStartsWith')) userWhere.push('ue.Name LIKE @nameStartsWith');
      if (appliedFilter('levelMin')) userWhere.push('ue.Level >= @levelMin');
      if (appliedFilter('levelMax')) userWhere.push('ue.Level <= @levelMax');
      if (appliedFilter('equipmentType')) userWhere.push('ue.ItemCategory LIKE @equipmentType');
      if (appliedFilter('searchCategory')) userWhere.push('ue.ItemCategory LIKE @searchCategory');
      if (appliedFilter('itemCategory')) userWhere.push('ue.ItemCategory LIKE @itemCategory');
      if (appliedFilter('rarity')) userWhere.push('ue.Rarity = @rarity');
      if (appliedFilter('price')) userWhere.push('ue.PriceText LIKE @price');
      if (appliedFilter('bulk')) userWhere.push('ue.BulkText LIKE @bulk');
      if (appliedFilter('trait')) userWhere.push(`ue.Traits LIKE N'%' + @trait + N'%'`);
      if (appliedFilter('text')) {
        const textLike = `%${String(req.query.text).trim()}%`;
        request.input('textLike', sql.NVarChar, textLike);
        userWhere.push('(ue.Name LIKE @textLike OR ue.Description LIKE @textLike OR ue.Traits LIKE @textLike)');
      }
      const canonOnly = [
        'itemSubcategory', 'sourceBook', 'pfs', 'weaponCategory', 'weaponGroup', 'weaponType',
        'damageType', 'armorCategory', 'priceMin', 'priceMax'
      ];
      if (canonOnly.some((key) => appliedFilter(key))) userWhere.push('1 = 0');
    }
    const userWhereSql = userWhere.length ? `WHERE ${userWhere.join(' AND ')}` : '';
    const includeSortColumn = {
      Name: 'Name',
      Level: 'Level',
      EquipmentType: 'EquipmentType',
      SearchCategory: 'SearchCategory',
      ItemCategory: 'ItemCategory',
      ItemSubcategory: 'ItemSubcategory',
      Rarity: 'Rarity',
      SourceBook: 'SourceBook',
      Traits: 'Traits',
      PriceCp: 'PriceCp',
      BulkValue: 'BulkValue',
      WeaponCategory: 'WeaponCategory',
      ArmorCategory: 'ArmorCategory'
    }[sortBy] || 'Name';
    const pagedOrderSql = includeUserEquipment
      ? (includeSortColumn === 'Name'
        ? `Name ${sortDir}, EquipmentId ASC`
        : `${includeSortColumn} ${sortDir}, Name ASC, EquipmentId ASC`)
      : orderBySql;

    const userListSql = `
      SELECT
        -ue.UserEquipmentId AS EquipmentId,
        ue.Name,
        ue.Level,
        ue.ItemCategory AS EquipmentType,
        CAST(NULL AS nvarchar(255)) AS SearchCategory,
        ue.ItemCategory,
        CAST(NULL AS nvarchar(255)) AS ItemSubcategory,
        ue.Rarity,
        CAST(NULL AS nvarchar(255)) AS SourceBook,
        ${sortBy === 'Traits' ? 'ue.Traits' : 'CAST(NULL AS nvarchar(max))'} AS Traits,
        CAST(NULL AS int) AS PriceCp,
        CAST(NULL AS decimal(18, 4)) AS BulkValue,
        CAST(NULL AS nvarchar(255)) AS WeaponCategory,
        CAST(NULL AS nvarchar(255)) AS ArmorCategory
      FROM pf2.UserEquipment ue
      ${userWhereSql}
    `;

    const query = includeUserEquipment ? `
      SELECT EquipmentId
      FROM (
        SELECT
          e.EquipmentId,
          e.Name,
          e.Level,
          e.EquipmentType,
          e.SearchCategory,
          e.ItemCategory,
          e.ItemSubcategory,
          r.Name AS Rarity,
          ${equipmentSortNeeds.sources ? 'sources.SourceBook' : 'CAST(NULL AS nvarchar(255)) AS SourceBook'},
          ${equipmentSortNeeds.traits ? 'traits.Traits' : 'CAST(NULL AS nvarchar(max)) AS Traits'},
          e.PriceCp,
          e.BulkValue,
          e.WeaponCategory,
          e.ArmorCategory
        ${fromSql}
        ${whereSql}

        UNION ALL

        ${userListSql}
      ) equipment
      ORDER BY ${pagedOrderSql}
      OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY;

      SELECT
        (SELECT COUNT(*) ${countFromSql} ${whereSql})
        + (SELECT COUNT(*) FROM pf2.UserEquipment ue ${userWhereSql}) AS Total;
    ` : `
      SELECT e.EquipmentId
      ${fromSql}
      ${whereSql}
      ORDER BY ${orderBySql}
      OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY;

      SELECT COUNT(*) AS Total
      ${countFromSql}
      ${whereSql};
    `;

    logValue('WHERE:', where);
    logValue('Params:', debugParams);
    logValue('Sort:', { sortBy, sortDir, orderBySql });
    logValue('SQL:', query);

    const result = await request.query(query);

    const pageIds = (result.recordsets?.[0] || []).map((row) => row.EquipmentId);
    const total = result.recordsets?.[1]?.[0]?.Total || 0;
    const rows = pageIds.length ? await hydrateEquipmentPage(pool, pageIds) : [];
    if (isArtEnabled(req)) art.filterRows(req, rows);
    else {
      hideArtUrls(rows);
      art.filterRows(req, rows);
    }

    logValue('Rows returned:', rows.length);
    logValue('Total:', total);
    logValue('Elapsed ms:', Date.now() - started);

    res.json({
      rows,
      total,
      limit,
      offset,
      debug: debugSqlEnabled()
        ? {
            where,
            params: debugParams,
            sortBy,
            sortDir,
            orderBySql,
            elapsedMs: Date.now() - started
          }
        : undefined
    });
  } catch (err) {
    logError(err);

    res.status(500).json({
      error: getErrorMessage(err),
      debug: debugSqlEnabled()
        ? {
            query: req.query
          }
        : undefined
    });
  }
});

app.get('/api/feats', async (req, res) => {
  const started = Date.now();

  try {
    logSection('GET /api/feats');
    logValue('Raw query params:', req.query);

    const pool = await getPool();
    const request = pool.request();

    const where = [];
    const debugParams = {};

    addStringFilter(request, where, debugParams, 'f.Name', 'name', req.query.name);
    addNameStartsWithFilter(request, where, debugParams, 'f.Name', req.query.nameStartsWith);
    addIntFilter(request, where, debugParams, 'f.Level', 'levelMin', req.query.levelMin, '>=');
    addIntFilter(request, where, debugParams, 'f.Level', 'levelMax', req.query.levelMax, '<=');
    addStringFilter(request, where, debugParams, 'f.FeatType', 'featType', req.query.featType);
    addStringFilter(request, where, debugParams, 'f.Rarity', 'rarity', req.query.rarity, true);
    addStringFilter(request, where, debugParams, 'sources.SourceBook', 'sourceBook', req.query.sourceBook);
    addStringFilter(request, where, debugParams, 'f.PFS', 'pfs', req.query.pfs);
    addBoolFilter(request, where, debugParams, 'f.IsStandardAncestryFeat', 'isStandardAncestryFeat', req.query.isStandardAncestryFeat);

    if (req.query.trait && String(req.query.trait).trim() !== '') {
      const clean = String(req.query.trait).trim();
      request.input('trait', sql.NVarChar, clean);
      where.push(`
        EXISTS (
          SELECT 1
          FROM pf2.FeatTrait ftFilter
          INNER JOIN pf2.Trait tFilter
            ON tFilter.TraitId = ftFilter.TraitId
          WHERE ftFilter.FeatId = f.FeatId
            AND tFilter.Name = @trait
        )
      `);
      debugParams.trait = {
        type: 'NVarChar',
        value: clean,
        table: 'pf2.FeatTrait',
        exact: true
      };
    }

    addFullTextFilter(request, where, debugParams, {
      paramName: 'text',
      table: 'pf2.Feat',
      idColumn: 'FeatId',
      columns: ['Name', 'Summary', 'RawText'],
      value: req.query.text,
      outerColumn: 'f.FeatId'
    });

    const { limit, offset } = parsePage(req.query);

    const sortBy = normalizeFeatSortBy(req.query.sortBy);
    const sortDir = normalizeSortDir(req.query.sortDir);
    const orderBySql = buildFeatOrderBy(sortBy, sortDir);

    request.input('limit', sql.Int, limit);
    request.input('offset', sql.Int, offset);

    debugParams.limit = {
      type: 'Int',
      value: limit
    };

    debugParams.offset = {
      type: 'Int',
      value: offset
    };

    const featDedupCteSql = `
      WITH feat_base AS (
        SELECT
          f.FeatId,
          f.AonId,
          f.AonUrl,
          f.Name,
          f.Level,
          f.FeatType,
          f.RarityId,
          r.Name AS Rarity,
          f.SourceBookId,
          sb.Name AS PrimarySourceBook,
          sbp.StoreUrl AS PrimarySourcePurchaseURL,
          f.SourcePage,
          f.PFS,
          f.IsStandardAncestryFeat,
          f.Summary,
          f.RemasterId,
          MIN(f.FeatId) OVER (
            PARTITION BY
              f.Name,
              ISNULL(f.Level, -2147483648),
              ISNULL(f.FeatType, N''),
              ISNULL(f.RarityId, -2147483648),
              ISNULL(f.PFS, N''),
              ISNULL(CAST(f.IsStandardAncestryFeat AS int), -1)
          ) AS DuplicateGroupId,
          ROW_NUMBER() OVER (
            PARTITION BY
              f.Name,
              ISNULL(f.Level, -2147483648),
              ISNULL(f.FeatType, N''),
              ISNULL(f.RarityId, -2147483648),
              ISNULL(f.PFS, N''),
              ISNULL(CAST(f.IsStandardAncestryFeat AS int), -1)
            ORDER BY f.FeatId
          ) AS DuplicateRank
        FROM pf2.Feat f
        LEFT JOIN pf2.Rarity r
          ON r.RarityId = f.RarityId
        LEFT JOIN pf2.SourceBook sb
          ON sb.SourceBookId = f.SourceBookId
        LEFT JOIN pf2.SourceBookPurchase sbp
          ON sbp.SourceBookPurchaseId = sb.SourcePurchaseID
      ),
      feat_dedup AS (
        SELECT *
        FROM feat_base
        WHERE DuplicateRank = 1
      )
    `;

    const featSourcesOuterApplySql = `
      OUTER APPLY (
        SELECT
          STRING_AGG(src.Name, ', ') WITHIN GROUP (ORDER BY src.SortOrder, src.Name) AS SourceBook,
          NULLIF(
            STRING_AGG(CAST(ISNULL(src.StoreUrl, '') AS NVARCHAR(MAX)), ', ') WITHIN GROUP (ORDER BY src.SortOrder, src.Name),
            ''
          ) AS SourcePurchaseURL
        FROM (
          SELECT sourceRows.Name, MAX(sourceRows.StoreUrl) AS StoreUrl, MIN(sourceRows.SortOrder) AS SortOrder
          FROM (
            SELECT
              x.PrimarySourceBook AS Name,
              x.PrimarySourcePurchaseURL AS StoreUrl,
              x.FeatId AS SortOrder
            FROM feat_base x
            WHERE x.DuplicateGroupId = f.DuplicateGroupId
              AND x.PrimarySourceBook IS NOT NULL
            UNION ALL
            SELECT
              lsb.Name,
              lsbp.StoreUrl,
              link.FeatSourceLinkId AS SortOrder
            FROM feat_base x
            INNER JOIN pf2.FeatSourceLink link
              ON link.FeatId = x.FeatId
            INNER JOIN pf2.SourceBook lsb
              ON lsb.SourceBookId = link.SourceBookId
            LEFT JOIN pf2.SourceBookPurchase lsbp
              ON lsbp.SourceBookPurchaseId = lsb.SourcePurchaseID
            WHERE x.DuplicateGroupId = f.DuplicateGroupId
          ) sourceRows
          WHERE sourceRows.Name IS NOT NULL
          GROUP BY sourceRows.Name
        ) src
      ) sources
    `;

    const fromSql = `
      FROM feat_dedup f
      OUTER APPLY (
        SELECT STRING_AGG(t.Name, ', ') AS Traits
        FROM pf2.FeatTrait ft
        INNER JOIN pf2.Trait t
          ON t.TraitId = ft.TraitId
        WHERE ft.FeatId = f.FeatId
      ) traits
      ${featSourcesOuterApplySql}
    `;

    const countFromSql = `
      FROM feat_dedup f
      ${where.some((clause) => clause.includes('sources.')) ? featSourcesOuterApplySql : ''}
    `;

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const query = `
      ${featDedupCteSql}
      SELECT
        f.FeatId,
        f.AonId,
        f.AonUrl,
        f.Name,
        f.Level,
        f.FeatType,
        f.Rarity,
        sources.SourceBook,
        sources.SourcePurchaseURL,
        f.SourcePage,
        traits.Traits,
        f.PFS,
        f.IsStandardAncestryFeat,
        f.Summary,
        f.RemasterId
      ${fromSql}
      ${whereSql}
      ORDER BY ${orderBySql}
      OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY;

      ${featDedupCteSql}
      SELECT COUNT(*) AS Total
      ${countFromSql}
      ${whereSql};
    `;

    logValue('WHERE:', where);
    logValue('Params:', debugParams);
    logValue('Sort:', { sortBy, sortDir, orderBySql });
    logValue('SQL:', query);

    const result = await request.query(query);

    const rows = result.recordsets?.[0] || [];
    const total = result.recordsets?.[1]?.[0]?.Total || 0;

    logValue('Rows returned:', rows.length);
    logValue('Total:', total);
    logValue('Elapsed ms:', Date.now() - started);

    res.json({
      rows,
      total,
      limit,
      offset,
      debug: debugSqlEnabled()
        ? {
            where,
            params: debugParams,
            sortBy,
            sortDir,
            orderBySql,
            elapsedMs: Date.now() - started
          }
        : undefined
    });
  } catch (err) {
    logError(err);

    res.status(500).json({
      error: getErrorMessage(err),
      debug: debugSqlEnabled()
        ? {
            query: req.query
          }
        : undefined
    });
  }
});

app.get('/api/spells', async (req, res) => {
  const started = Date.now();

  try {
    logSection('GET /api/spells');
    logValue('Raw query params:', req.query);

    const pool = await getPool();
    const request = pool.request();

    const where = [];
    const debugParams = {};

    addStringFilter(request, where, debugParams, 's.Name', 'name', req.query.name);
    addNameStartsWithFilter(request, where, debugParams, 's.Name', req.query.nameStartsWith);
    addIntFilter(request, where, debugParams, 's.Rank', 'rankMin', req.query.rankMin, '>=');
    addIntFilter(request, where, debugParams, 's.Rank', 'rankMax', req.query.rankMax, '<=');
    addStringFilter(request, where, debugParams, 's.SpellType', 'spellType', req.query.spellType);
    addStringFilter(request, where, debugParams, 'r.Name', 'rarity', req.query.rarity, true);
    addStringFilter(request, where, debugParams, 'sources.SourceBook', 'sourceBook', req.query.sourceBook);
    addStringFilter(request, where, debugParams, 's.Actions', 'actions', req.query.actions);
    addStringFilter(request, where, debugParams, 's.Defense', 'defense', req.query.defense);
    addStringFilter(request, where, debugParams, 's.Duration', 'duration', req.query.duration);

    if (req.query.tradition && String(req.query.tradition).trim() !== '') {
      const clean = String(req.query.tradition).trim();
      request.input('tradition', sql.NVarChar, clean);
      where.push(`
        EXISTS (
          SELECT 1
          FROM pf2.SpellTradition stFilter
          INNER JOIN pf2.Tradition trFilter
            ON trFilter.TraditionId = stFilter.TraditionId
          WHERE stFilter.SpellId = s.SpellId
            AND trFilter.Name = @tradition
        )
      `);
      debugParams.tradition = {
        type: 'NVarChar',
        value: clean,
        table: 'pf2.SpellTradition',
        exact: true
      };
    }

    if (req.query.trait && String(req.query.trait).trim() !== '') {
      const clean = String(req.query.trait).trim();
      request.input('trait', sql.NVarChar, clean);
      where.push(`
        EXISTS (
          SELECT 1
          FROM pf2.SpellTrait stFilter
          INNER JOIN pf2.Trait tFilter
            ON tFilter.TraitId = stFilter.TraitId
          WHERE stFilter.SpellId = s.SpellId
            AND tFilter.Name = @trait
        )
      `);
      debugParams.trait = {
        type: 'NVarChar',
        value: clean,
        table: 'pf2.SpellTrait',
        exact: true
      };
    }

    addFullTextFilter(request, where, debugParams, {
      paramName: 'text',
      table: 'pf2.Spell',
      idColumn: 'SpellId',
      columns: ['Name', 'Summary', 'RawText'],
      value: req.query.text,
      outerColumn: 's.SpellId'
    });

    const { limit, offset } = parsePage(req.query);

    const sortBy = normalizeSpellSortBy(req.query.sortBy);
    const sortDir = normalizeSortDir(req.query.sortDir);
    const orderBySql = buildSpellOrderBy(sortBy, sortDir);

    request.input('limit', sql.Int, limit);
    request.input('offset', sql.Int, offset);

    debugParams.limit = {
      type: 'Int',
      value: limit
    };

    debugParams.offset = {
      type: 'Int',
      value: offset
    };

    const fromSql = `
      FROM pf2.Spell s
      LEFT JOIN pf2.Rarity r
        ON r.RarityId = s.RarityId
      LEFT JOIN pf2.SourceBook sb
        ON sb.SourceBookId = s.SourceBookId
      LEFT JOIN pf2.SourceBookPurchase sbp
        ON sbp.SourceBookPurchaseId = sb.SourcePurchaseID
      OUTER APPLY (
        SELECT STRING_AGG(tr.Name, ', ') AS Traditions
        FROM pf2.SpellTradition st
        INNER JOIN pf2.Tradition tr
          ON tr.TraditionId = st.TraditionId
        WHERE st.SpellId = s.SpellId
      ) traditions
      OUTER APPLY (
        SELECT STRING_AGG(t.Name, ', ') AS Traits
        FROM pf2.SpellTrait st
        INNER JOIN pf2.Trait t
          ON t.TraitId = st.TraitId
        WHERE st.SpellId = s.SpellId
      ) traits
      ${sourcesOuterApplySql('s', 'SpellSourceLink', 'SpellId')}
    `;

    const countFromSql = `
      FROM pf2.Spell s
      ${where.some((clause) => clause.includes('r.')) ? 'LEFT JOIN pf2.Rarity r ON r.RarityId = s.RarityId' : ''}
      ${where.some((clause) => clause.includes('traditions.')) ? `OUTER APPLY (
        SELECT STRING_AGG(tr.Name, ', ') AS Traditions
        FROM pf2.SpellTradition st
        INNER JOIN pf2.Tradition tr ON tr.TraditionId = st.TraditionId
        WHERE st.SpellId = s.SpellId
      ) traditions` : ''}
      ${where.some((clause) => clause.includes('sources.')) ? sourcesOuterApplySql('s', 'SpellSourceLink', 'SpellId') : ''}
    `;

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const query = `
      SELECT
        s.SpellId,
        s.AonId,
        s.AonUrl,
        s.Name,
        s.Rank,
        s.SpellType,
        r.Name AS Rarity,
        sources.SourceBook,
        sources.SourcePurchaseURL,
        s.SourcePage,
        traditions.Traditions,
        traits.Traits,
        s.Actions,
        s.TriggerText,
        s.Target,
        s.RangeText,
        s.Area,
        s.Duration,
        s.Defense,
        s.Heighten,
        s.Summary,
        s.PFS,
        s.Components,
        s.School,
        s.Bloodline,
        s.DomainText,
        s.RemasterId,
        s.RemasterName
      ${fromSql}
      ${whereSql}
      ORDER BY ${orderBySql}
      OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY;

      SELECT COUNT(*) AS Total
      ${countFromSql}
      ${whereSql};
    `;

    logValue('WHERE:', where);
    logValue('Params:', debugParams);
    logValue('Sort:', { sortBy, sortDir, orderBySql });
    logValue('SQL:', query);

    const result = await request.query(query);

    const rows = result.recordsets?.[0] || [];
    const total = result.recordsets?.[1]?.[0]?.Total || 0;

    logValue('Rows returned:', rows.length);
    logValue('Total:', total);
    logValue('Elapsed ms:', Date.now() - started);

    res.json({
      rows,
      total,
      limit,
      offset,
      debug: debugSqlEnabled()
        ? {
            where,
            params: debugParams,
            sortBy,
            sortDir,
            orderBySql,
            elapsedMs: Date.now() - started
          }
        : undefined
    });
  } catch (err) {
    logError(err);

    res.status(500).json({
      error: getErrorMessage(err),
      debug: debugSqlEnabled()
        ? {
            query: req.query
          }
        : undefined
    });
  }
});

const CREATURE_TEXT_COLUMNS = [
  'Senses',
  'Languages',
  'Skills',
  'Items',
  'Immunities',
  'Resistances',
  'Weaknesses',
  'Speed'
];

const CANON_GAME_SYSTEM_EXPR = `
  CASE
    WHEN sb.Name = N'A Cosmic Birthday'
      OR sb.Name = N'Alien Core'
      OR sb.Name LIKE N'Alien Core,%'
      OR sb.Name LIKE N'%, Alien Core'
      OR sb.Name LIKE N'%, Alien Core,%'
      OR sb.Name LIKE N'%Starfinder%'
    THEN N'SF2'
    ELSE N'PF2'
  END`;

let canonGameSystemExprPromise;

function canonGameSystemExpr(pool) {
  if (!canonGameSystemExprPromise) {
    canonGameSystemExprPromise = pool.request().query(`
      SELECT COL_LENGTH(N'pf2.Monster', N'GameSystem') AS len;
    `).then((result) => (
      result.recordset?.[0]?.len == null ? CANON_GAME_SYSTEM_EXPR : "CASE WHEN sb.Name = N'A Cosmic Birthday' THEN N'SF2' ELSE m.GameSystem END"
    ));
  }
  return canonGameSystemExprPromise;
}

function creatureTextSelect(alias, columns) {
  return columns.map((column) => `${alias}.${column},`).join('\n        ');
}

function buildCreatureSourceSql({
  includeRaw = true,
  textColumns = CREATURE_TEXT_COLUMNS,
  canonWhere = [],
  userWhere = [],
  gameSystemExpr = CANON_GAME_SYSTEM_EXPR,
  touchUserImage = true
} = {}) {
  const canonRawSql = includeRaw ? 'm.RawMD,' : '';
  const userRawSql = includeRaw ? 'um.RawMD,' : '';
  const canonTextSql = creatureTextSelect('ms', textColumns);
  const userTextSql = creatureTextSelect('um', textColumns);
  const userImageSql = touchUserImage
    ? `CASE WHEN um.Image IS NULL THEN NULL ELSE CONCAT(N'/api/user-monsters/', um.UserMonsterId, N'/image/thumb') END`
    : 'CAST(NULL AS nvarchar(400))';
  const canonWhereSql = canonWhere.length ? `WHERE ${canonWhere.join(' AND ')}` : '';
  const userWhereSql = userWhere.length ? `WHERE ${userWhere.join(' AND ')}` : '';

  return `
      SELECT
        m.MonsterId,
        m.AonId,
        m.AonUrl,
        m.Name,
        m.Level,
        m.RarityId,
        r.Name AS Rarity,
        m.SizeId,
        sz.Name AS Size,
        m.AlignmentId,
        a.Name AS Alignment,
        m.FamilyId,
        f.Name AS Family,
        m.SourceBookId,
        sb.Name AS SourceBook,
        m.SourcePage,
        m.IsUnique,
        m.IsNPC,
        m.ImageUrl,
        ms.Perception,
        ${canonTextSql}
        ms.StrMod,
        ms.DexMod,
        ms.ConMod,
        ms.IntMod,
        ms.WisMod,
        ms.ChaMod,
        ms.AC,
        ms.Fortitude,
        ms.Reflex,
        ms.Will,
        ms.HP,
        ${canonRawSql}
        ${gameSystemExpr} AS GameSystem,
        N'canon' AS ContentType,
        N'canon' AS SourceType,
        CAST(NULL AS int) AS UserMonsterId
      FROM pf2.Monster m
      LEFT JOIN pf2.Rarity r
        ON m.RarityId = r.RarityId
      LEFT JOIN pf2.SizeCategory sz
        ON m.SizeId = sz.SizeId
      LEFT JOIN pf2.Alignment a
        ON m.AlignmentId = a.AlignmentId
      LEFT JOIN pf2.MonsterFamily f
        ON m.FamilyId = f.FamilyId
      LEFT JOIN pf2.SourceBook sb
        ON m.SourceBookId = sb.SourceBookId
      LEFT JOIN pf2.MonsterStats ms
        ON m.MonsterId = ms.MonsterId
      ${canonWhereSql}

      UNION ALL

      SELECT
        -um.UserMonsterId AS MonsterId,
        CAST(NULL AS int) AS AonId,
        um.AonUrl,
        um.Name,
        um.Level,
        CAST(NULL AS int) AS RarityId,
        um.Rarity,
        CAST(NULL AS int) AS SizeId,
        um.Size,
        CAST(NULL AS int) AS AlignmentId,
        um.Alignment,
        CAST(NULL AS int) AS FamilyId,
        um.Family,
        CAST(NULL AS int) AS SourceBookId,
        um.SourceBook,
        um.SourcePage,
        um.IsUnique,
        um.IsNPC,
        ${userImageSql} AS ImageUrl,
        um.Perception,
        ${userTextSql}
        um.StrMod,
        um.DexMod,
        um.ConMod,
        um.IntMod,
        um.WisMod,
        um.ChaMod,
        um.AC,
        um.Fortitude,
        um.Reflex,
        um.Will,
        um.HP,
        ${userRawSql}
        um.GameSystem,
        um.ContentType,
        N'my monsters' AS SourceType,
        um.UserMonsterId
      FROM pf2.UserMonster um
      ${userWhereSql}
  `;
}

async function hydrateCreaturePage(request, keys, gameSystemExpr) {
  const canonIds = [];
  const userIds = [];
  for (const key of keys) {
    const id = Number(key.MonsterId);
    if (id > 0) canonIds.push(id);
    else if (id < 0) userIds.push(-id);
  }
  canonIds.forEach((id, index) => request.input(`canonPageId${index}`, sql.Int, id));
  userIds.forEach((id, index) => request.input(`userPageId${index}`, sql.Int, id));
  const canonIn = canonIds.length
    ? `m.MonsterId IN (${canonIds.map((_, index) => `@canonPageId${index}`).join(', ')})`
    : '1 = 0';
  const userIn = userIds.length
    ? `um.UserMonsterId IN (${userIds.map((_, index) => `@userPageId${index}`).join(', ')})`
    : '1 = 0';
  const hydrated = await request.query(`
    SELECT *
    FROM (
      ${buildCreatureSourceSql({
        includeRaw: false,
        gameSystemExpr,
        canonWhere: [canonIn],
        userWhere: [userIn]
      })}
    ) creatures;
  `);
  const byId = new Map((hydrated.recordset || []).map((row) => [row.MonsterId, row]));
  return keys.map((key) => byId.get(key.MonsterId)).filter(Boolean);
}

async function fetchCreatureByMonsterId(pool, monsterId) {
  await ensureUserMonsterSchema(pool);
  const gameSystemExpr = await canonGameSystemExpr(pool);
  const result = await pool.request()
    .input('monsterId', sql.Int, monsterId)
    .query(`
      SELECT TOP 1 *
      FROM (
        ${buildCreatureSourceSql({ gameSystemExpr })}
      ) creatures
      WHERE MonsterId = @monsterId;
    `);

  const row = result.recordset?.[0] || null;
  if (row) {
    await attachSourcePurchaseUrls(pool, [row]);
  }
  return row;
}

async function queryCreatures(req, res, { routeLabel, npcMode }) {
  const started = Date.now();

  try {
    logSection(routeLabel);
    logValue('Raw query params:', req.query);

    const pool = await getPool();
    await ensureUserMonsterSchema(pool);
    const request = pool.request();

    const where = [];
    const debugParams = {};

    addStringFilter(request, where, debugParams, 'Name', 'name', req.query.name);
    addNameStartsWithFilter(request, where, debugParams, 'Name', req.query.nameStartsWith);
    addIntFilter(request, where, debugParams, 'Level', 'levelMin', req.query.levelMin, '>=');
    addIntFilter(request, where, debugParams, 'Level', 'levelMax', req.query.levelMax, '<=');

    addStringFilter(request, where, debugParams, 'Rarity', 'rarity', req.query.rarity, true);
    addStringFilter(request, where, debugParams, 'Size', 'size', req.query.size, true);
    addStringFilter(request, where, debugParams, 'Alignment', 'alignment', req.query.alignment, true);

    addStringFilter(request, where, debugParams, 'Family', 'family', req.query.family);
    addStringFilter(request, where, debugParams, 'SourceBook', 'sourceBook', req.query.sourceBook);

    if (req.query.gameSystem !== undefined && req.query.gameSystem !== null && String(req.query.gameSystem).trim() !== '') {
      const gameSystem = String(req.query.gameSystem).trim().toUpperCase();

      if (gameSystem === 'PF2' || gameSystem === 'SF2') {
        request.input('gameSystem', sql.NVarChar(3), gameSystem);
        where.push('GameSystem = @gameSystem');
        debugParams.gameSystem = {
          type: 'NVarChar',
          value: gameSystem,
          column: 'GameSystem',
          calculatedFrom: 'SourceBook'
        };
      } else {
        debugParams.gameSystem = {
          skipped: true,
          reason: 'expected PF2 or SF2',
          value: req.query.gameSystem
        };
      }
    }

    if (req.query.text !== undefined && req.query.text !== null && String(req.query.text).trim() !== '') {
      const clean = String(req.query.text).trim();
      const ft = `"${clean.replace(/"/g, '""')}*"`;
      const textLike = `%${clean}%`;
      request.input('text', sql.NVarChar(4000), ft);
      request.input('textLike', sql.NVarChar, textLike);
      where.push(`
        (
          (ContentType = N'canon' AND MonsterId IN (
            SELECT MonsterId
            FROM pf2.Monster
            WHERE CONTAINS((Name, RawText), @text)
          ))
          OR
          (ContentType = N'user generated' AND (
            Name LIKE @textLike
            OR UserMonsterId IN (
              SELECT UserMonsterId
              FROM pf2.UserMonster
              WHERE RawMD LIKE @textLike
            )
          ))
        )
      `);
      debugParams.text = {
        type: 'FullTextOrLike',
        value: ft,
        userGeneratedValue: textLike
      };
    }
    addStringFilter(request, where, debugParams, 'Languages', 'languages', req.query.languages);
    addStringFilter(request, where, debugParams, 'Skills', 'skills', req.query.skills);
    addStringFilter(request, where, debugParams, 'Senses', 'senses', req.query.senses);
    addStringFilter(request, where, debugParams, 'Speed', 'speed', req.query.speed);

    const npcBit = npcMode === 'only' ? 1 : 0;
    request.input('isNpcFilter', sql.Bit, npcBit);
    where.push('IsNPC = @isNpcFilter');
    debugParams.isNpcFilter = {
      type: 'Bit',
      value: npcBit,
      column: 'IsNPC',
      mode: npcMode
    };

    if (req.query.contentType !== undefined && req.query.contentType !== null && String(req.query.contentType).trim() !== '') {
      const contentType = String(req.query.contentType).trim().toLowerCase();
      if (contentType === 'canon' || contentType === USER_MONSTER_CONTENT_TYPE) {
        request.input('contentType', sql.NVarChar(30), contentType);
        where.push('ContentType = @contentType');
        debugParams.contentType = {
          type: 'NVarChar',
          value: contentType,
          column: 'ContentType',
          exact: true
        };
      } else {
        debugParams.contentType = {
          skipped: true,
          reason: 'expected canon or user generated',
          value: req.query.contentType
        };
      }
    }
    addBoolFilter(request, where, debugParams, 'IsUnique', 'isUnique', req.query.isUnique);
    addMissingArtFilter(where, debugParams, req.query.missingArt);

    addIntFilter(request, where, debugParams, 'HP', 'hpMin', req.query.hpMin, '>=');
    addIntFilter(request, where, debugParams, 'HP', 'hpMax', req.query.hpMax, '<=');
    addIntFilter(request, where, debugParams, 'AC', 'acMin', req.query.acMin, '>=');
    addIntFilter(request, where, debugParams, 'AC', 'acMax', req.query.acMax, '<=');

    const { limit, offset } = parsePage(req.query);
    const missingArt = isMissingArtQuery(req.query.missingArt);

    const sortBy = normalizeSortBy(req.query.sortBy);
    const sortDir = normalizeSortDir(req.query.sortDir);
    const orderBySql = buildOrderBy(sortBy, sortDir);

    if (!missingArt) {
      request.input('limit', sql.Int, limit);
      request.input('offset', sql.Int, offset);
    }

    debugParams.limit = {
      type: 'Int',
      value: limit
    };

    debugParams.offset = {
      type: 'Int',
      value: offset
    };

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const gameSystemExpr = await canonGameSystemExpr(pool);
    const applied = (key) => debugParams[key] && !debugParams[key].skipped;
    const canonWhere = ['m.IsNPC = @isNpcFilter'];
    const userWhere = ['um.IsNPC = @isNpcFilter'];
    if (applied('name')) {
      canonWhere.push('m.Name LIKE @name');
      userWhere.push('um.Name LIKE @name');
    }
    if (applied('nameStartsWith')) {
      canonWhere.push('m.Name LIKE @nameStartsWith');
      userWhere.push('um.Name LIKE @nameStartsWith');
    }
    if (applied('levelMin')) {
      canonWhere.push('m.Level >= @levelMin');
      userWhere.push('um.Level >= @levelMin');
    }
    if (applied('levelMax')) {
      canonWhere.push('m.Level <= @levelMax');
      userWhere.push('um.Level <= @levelMax');
    }
    if (applied('rarity')) {
      canonWhere.push('r.Name = @rarity');
      userWhere.push('um.Rarity = @rarity');
    }
    if (applied('size')) {
      canonWhere.push('sz.Name = @size');
      userWhere.push('um.Size = @size');
    }
    if (applied('alignment')) {
      canonWhere.push('a.Name = @alignment');
      userWhere.push('um.Alignment = @alignment');
    }
    if (applied('family')) {
      canonWhere.push('f.Name LIKE @family');
      userWhere.push('um.Family LIKE @family');
    }
    if (applied('sourceBook')) {
      canonWhere.push('sb.Name LIKE @sourceBook');
      userWhere.push('um.SourceBook LIKE @sourceBook');
    }
    if (applied('gameSystem')) {
      canonWhere.push(`${gameSystemExpr} = @gameSystem`);
      userWhere.push('um.GameSystem = @gameSystem');
    }
    if (applied('text')) {
      canonWhere.push(`m.MonsterId IN (
        SELECT MonsterId FROM pf2.Monster WHERE CONTAINS((Name, RawText), @text)
      )`);
      userWhere.push(`(
        um.Name LIKE @textLike
        OR um.UserMonsterId IN (
          SELECT UserMonsterId FROM pf2.UserMonster WHERE RawMD LIKE @textLike
        )
      )`);
    }
    if (applied('isUnique')) {
      canonWhere.push('m.IsUnique = @isUnique');
      userWhere.push('um.IsUnique = @isUnique');
    }
    if (applied('hpMin')) {
      canonWhere.push('ms.HP >= @hpMin');
      userWhere.push('um.HP >= @hpMin');
    }
    if (applied('hpMax')) {
      canonWhere.push('ms.HP <= @hpMax');
      userWhere.push('um.HP <= @hpMax');
    }
    if (applied('acMin')) {
      canonWhere.push('ms.AC >= @acMin');
      userWhere.push('um.AC >= @acMin');
    }
    if (applied('acMax')) {
      canonWhere.push('ms.AC <= @acMax');
      userWhere.push('um.AC <= @acMax');
    }
    if (applied('contentType')) {
      if (debugParams.contentType.value === 'canon') userWhere.push('1 = 0');
      else canonWhere.push('1 = 0');
    }
    for (const column of CREATURE_TEXT_COLUMNS) {
      const key = column.charAt(0).toLowerCase() + column.slice(1);
      if (!applied(key)) continue;
      canonWhere.push(`ms.${column} LIKE @${key}`);
      userWhere.push(`um.${column} LIKE @${key}`);
    }
    const textColumns = CREATURE_TEXT_COLUMNS.filter((column) => {
      const key = column.charAt(0).toLowerCase() + column.slice(1);
      return applied(key);
    });
    const sourceSystemSql = buildCreatureSourceSql({
      includeRaw: false,
      textColumns: missingArt ? CREATURE_TEXT_COLUMNS : textColumns,
      canonWhere,
      userWhere,
      gameSystemExpr,
      touchUserImage: missingArt
    });

    const query = missingArt
      ? `
      SELECT *
      FROM (
        ${sourceSystemSql}
      ) creatures
      ${whereSql}
      ORDER BY ${orderBySql};
    `
      : `
      SELECT *
      FROM (
        SELECT creatures.*, COUNT(*) OVER() AS TotalCount
        FROM (
          ${sourceSystemSql}
        ) creatures
        ${whereSql}
      ) counted
      ORDER BY ${orderBySql}
      OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY;
    `;

    logValue('WHERE:', where);
    logValue('Params:', debugParams);
    logValue('Sort:', { sortBy, sortDir, orderBySql });
    logValue('SQL:', query);

    const result = await request.query(query);

    let rows = result.recordsets?.[0] || [];
    let total = Number(rows[0]?.TotalCount) || 0;
    if (!missingArt && rows.length === 0 && offset > 0) {
      const countResult = await request.query(`
        SELECT COUNT(*) AS Total
        FROM (
          ${sourceSystemSql}
        ) creatures
        ${whereSql};
      `);
      total = countResult.recordset?.[0]?.Total || 0;
    }
    rows = rows.map(({ TotalCount, ...row }) => row);
    if (!missingArt && rows.length) {
      rows = await hydrateCreaturePage(request, rows, gameSystemExpr);
    }

    if (missingArt) {
      // Own-image rows are already excluded in SQL. Drop creatures that still
      // display a related creature's art, then page the remainder.
      await attachMonsterImageUrls(pool, rows);
      rows = rows.filter((row) => !row.ImageUrl);
      total = rows.length;
      rows = rows.slice(offset, offset + limit);
    }

    if (isArtEnabled(req)) {
      if (!missingArt) await attachMonsterImageUrls(pool, rows);
      art.filterRows(req, rows);
    } else {
      hideArtUrls(rows);
      art.filterRows(req, rows);
    }
    await attachSourcePurchaseUrls(pool, rows);

    logValue('Rows returned:', rows.length);
    logValue('Total:', total);
    logValue('Elapsed ms:', Date.now() - started);

    res.json({
      rows: rows.map(presentCreature),
      total,
      limit,
      offset,
      debug: debugSqlEnabled()
        ? {
            where,
            params: debugParams,
            sortBy,
            sortDir,
            orderBySql,
            elapsedMs: Date.now() - started
          }
        : undefined
    });
  } catch (err) {
    logError(err);

    res.status(500).json({
      error: getErrorMessage(err),
      debug: debugSqlEnabled()
        ? {
            query: req.query
          }
        : undefined
    });
  }
}

async function fetchUserMonsterById(pool, userMonsterId) {
  await ensureUserMonsterSchema(pool);
  const result = await pool.request()
    .input('userMonsterId', sql.Int, userMonsterId)
    .query(`
      SELECT
        -UserMonsterId AS MonsterId,
        UserMonsterId,
        CAST(NULL AS int) AS AonId,
        AonUrl,
        Name,
        Level,
        CAST(NULL AS int) AS RarityId,
        Rarity,
        CAST(NULL AS int) AS SizeId,
        Size,
        CAST(NULL AS int) AS AlignmentId,
        Alignment,
        CAST(NULL AS int) AS FamilyId,
        Family,
        CAST(NULL AS int) AS SourceBookId,
        SourceBook,
        SourcePage,
        IsUnique,
        IsNPC,
        CASE WHEN Image IS NULL THEN NULL ELSE CONCAT(N'/api/user-monsters/', UserMonsterId, N'/image/thumb') END AS ImageUrl,
        Perception,
        Senses,
        Languages,
        Skills,
        Items,
        StrMod,
        DexMod,
        ConMod,
        IntMod,
        WisMod,
        ChaMod,
        AC,
        Fortitude,
        Reflex,
        Will,
        HP,
        Immunities,
        Resistances,
        Weaknesses,
        Speed,
        RawMD,
        GameSystem,
        ContentType,
        N'my monsters' AS SourceType,
        CreatedAt,
        UpdatedAt
      FROM pf2.UserMonster
      WHERE UserMonsterId = @userMonsterId;
    `);

  const row = result.recordset?.[0] || null;
  if (row) {
    await attachSourcePurchaseUrls(pool, [row]);
  }
  return row;
}

async function upsertUserMonster(req, res, { routeLabel, userMonsterIdFromRoute = null } = {}) {
  if (rejectAdminIfLocked(req, res)) return;

  const started = Date.now();

  try {
    logSection(routeLabel);

    const body = req.body || {};
    const payload = await buildUserMonsterPayload(body);
    const pool = await getPool();
    await ensureUserMonsterSchema(pool);
    const requestedId = userMonsterIdFromRoute
      ?? parseUserMonsterId(body.userMonsterId ?? body.UserMonsterId ?? body.monsterId ?? body.MonsterId);

    let userMonsterId = requestedId;
    let created = false;

    if (requestedId && await userMonsterExists(pool, requestedId)) {
      await updateUserMonster(pool, requestedId, payload);
    } else {
      userMonsterId = await insertUserMonster(pool, payload);
      created = true;
    }

    if (payload.image?.buffer) await art.recordImageAudit(req, 'user-monster', userMonsterId, payload.image);

    const row = await fetchUserMonsterById(pool, userMonsterId);
    if (rawMdRequested(body) && (row?.RawMD ?? null) !== (payload.rawMD ?? null)) {
      res.status(409).json({ error: 'RawMD was not saved.', code: 'NOT_PERSISTED' });
      return;
    }
    logValue(created ? 'Created user monster:' : 'Updated user monster:', userMonsterId);
    logValue('Elapsed ms:', Date.now() - started);
    res.status(created ? 201 : 200).json(presentCreature(row));
  } catch (err) {
    if ((err.statusCode || 500) >= 500) logError(err);
    res.status(err.statusCode || 500).json({ error: getErrorMessage(err) });
  }
}

function formatSignedMod(value, fieldName) {
  const n = cleanInt(value, fieldName);
  if (n === null) return null;
  return n >= 0 ? `+${n}` : String(n);
}

function joinList(value) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item ?? '').trim()).filter(Boolean).join(', ') || null;
  }
  return cleanString(value, 8000);
}

function buildImportedStatBlock(body, name) {
  const explicit = cleanString(body?.rawMD ?? body?.RawMD, 100000);
  if (explicit && /^(?:---|## |\*\*Source\*\*)/m.test(explicit)) {
    return formatUserMonsterRawMD(explicit, name);
  }

  const lines = [`# ${name}`, ''];
  const flavor = cleanString(body?.description ?? body?.flavor ?? explicit, 20000);
  if (flavor) lines.push(flavor, '');
  lines.push('---');

  const push = (label, value) => {
    const text = value == null ? '' : String(value).trim();
    if (text) lines.push(`**${label}** ${text}`);
  };

  push('Source', body.sourceBook ?? body.SourceBook);
  push('Traits', joinList(body.traits ?? body.Traits));

  const perception = formatSignedMod(body.perception ?? body.Perception, 'Perception');
  const senses = cleanString(body.senses ?? body.Senses, 8000);
  if (perception || senses) push('Perception', [perception, senses].filter(Boolean).join('; '));
  push('Languages', body.languages ?? body.Languages);
  push('Skills', body.skills ?? body.Skills);

  const mods = ['Str', 'Dex', 'Con', 'Int', 'Wis', 'Cha'].map((label) => {
    const raw = body[`${label.toLowerCase()}Mod`] ?? body[`${label}Mod`];
    const mod = formatSignedMod(raw, label);
    return mod ? `**${label}** ${mod}` : null;
  }).filter(Boolean);
  if (mods.length) lines.push(mods.join(', '));

  const fort = formatSignedMod(body.fortitude ?? body.Fortitude, 'Fortitude');
  const reflex = formatSignedMod(body.reflex ?? body.Reflex, 'Reflex');
  const will = formatSignedMod(body.will ?? body.Will, 'Will');
  const ac = cleanInt(body.ac ?? body.AC, 'AC');
  const saves = [
    ac === null ? null : `**AC** ${ac}`,
    fort ? `**Fort** ${fort}` : null,
    reflex ? `**Ref** ${reflex}` : null,
    will ? `**Will** ${will}` : null
  ].filter(Boolean);
  if (saves.length) lines.push(saves.join('; '));

  const hp = cleanInt(body.hp ?? body.HP, 'HP');
  const hardness = cleanInt(body.hardness ?? body.Hardness, 'Hardness');
  const hpLine = [
    hp === null ? null : `**HP** ${hp}`,
    hardness === null ? null : `**Hardness** ${hardness}`
  ].filter(Boolean);
  if (hpLine.length) lines.push(hpLine.join('; '));

  push('Immunities', body.immunities ?? body.Immunities);
  push('Resistances', body.resistances ?? body.Resistances);
  push('Weaknesses', body.weaknesses ?? body.Weaknesses);
  push('Speed', body.speed ?? body.Speed);

  for (const attack of Array.isArray(body.attacks) ? body.attacks : []) {
    if (typeof attack === 'string') {
      const text = attack.trim();
      if (text) lines.push('', `**Melee** ${text}`);
      continue;
    }
    const type = cleanString(attack?.type ?? attack?.Type, 40) || 'Melee';
    const text = cleanString(attack?.text ?? attack?.Text ?? attack?.description, 4000);
    if (text) lines.push('', `**${type}** ${text}`);
  }

  for (const ability of Array.isArray(body.abilities) ? body.abilities : []) {
    const abilityName = cleanString(ability?.name ?? ability?.Name, 200);
    const text = cleanString(ability?.text ?? ability?.Text ?? ability?.description, 8000);
    if (!abilityName) continue;
    lines.push('', text ? `**${abilityName}** ${text}` : `**${abilityName}**`);
  }

  return formatUserMonsterRawMD(lines.join('\n'), name);
}

function withImportedStatBlock(body) {
  const next = { ...(body || {}) };
  const structured = next.attacks || next.abilities || next.traits || next.Traits
    || next.hardness != null || next.Hardness != null;
  if (!structured) return next;
  const name = cleanString(next.name ?? next.Name, 255) || 'Creature';
  next.rawMD = buildImportedStatBlock(next, name);
  return next;
}

app.get('/api/user-monsters', async (req, res) => {
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  if (!Number.isInteger(limit) || !Number.isInteger(offset)) {
    res.status(400).json({ error: 'limit and offset must be integers.' });
    return;
  }

  try {
    const pool = await getPool();
    await ensureUserMonsterSchema(pool);
    const result = await pool.request()
      .input('limit', sql.Int, limit)
      .input('offset', sql.Int, offset)
      .query(`
        SELECT
          -UserMonsterId AS MonsterId,
          UserMonsterId,
          Name,
          Level,
          Rarity,
          Size,
          SourceBook,
          GameSystem,
          HP,
          AC,
          Perception,
          Speed,
          CASE WHEN Image IS NULL THEN NULL ELSE CONCAT(N'/api/user-monsters/', UserMonsterId, N'/image/thumb') END AS ImageUrl,
          UpdatedAt,
          COUNT(*) OVER() AS TotalCount
        FROM pf2.UserMonster
        ORDER BY Name, UserMonsterId
        OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY;
      `);
    const rows = result.recordset || [];
    const total = rows[0]?.TotalCount ?? 0;
    const results = rows.map(({ TotalCount, ...row }) => row);
    if (isArtEnabled(req)) art.filterRows(req, results);
    else {
      hideArtUrls(results);
      art.filterRows(req, results);
    }
    res.json({
      results,
      total,
      limit,
      offset
    });
  } catch (err) {
    logError(err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

app.get('/api/user-monsters/:userMonsterId', async (req, res, next) => {
  if (['image', 'preview', 'import'].includes(String(req.params.userMonsterId).toLowerCase())) return next();
  const userMonsterId = parseUserMonsterId(req.params.userMonsterId);
  if (!userMonsterId) {
    res.status(400).json({ error: 'Invalid userMonsterId' });
    return;
  }

  try {
    const pool = await getPool();
    const row = await fetchUserMonsterById(pool, userMonsterId);
    if (!row) {
      res.status(404).json({ error: 'User monster not found' });
      return;
    }
    if (isArtEnabled(req)) art.filterRows(req, [row]);
    else {
      hideArtUrls([row]);
      art.filterRows(req, [row]);
    }
    res.json(presentCreature(row));
  } catch (err) {
    logError(err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

app.post('/api/user-monsters/preview', async (req, res) => {
  if (rejectAdminIfLocked(req, res)) return;
  try {
    const payload = await buildUserMonsterPayload(withImportedStatBlock(req.body));
    res.json({
      name: payload.name,
      level: payload.level,
      size: payload.size,
      sourceBook: payload.sourceBook,
      perception: payload.perception,
      senses: payload.senses,
      languages: payload.languages,
      skills: payload.skills,
      strMod: payload.strMod,
      dexMod: payload.dexMod,
      conMod: payload.conMod,
      intMod: payload.intMod,
      wisMod: payload.wisMod,
      chaMod: payload.chaMod,
      ac: payload.ac,
      fortitude: payload.fortitude,
      reflex: payload.reflex,
      will: payload.will,
      hp: payload.hp,
      immunities: payload.immunities,
      resistances: payload.resistances,
      weaknesses: payload.weaknesses,
      speed: payload.speed,
      rawMD: payload.rawMD
    });
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: getErrorMessage(err) });
  }
});

app.post('/api/user-monsters/import', (req, res) => {
  req.body = withImportedStatBlock(req.body);
  return upsertUserMonster(req, res, { routeLabel: 'POST /api/user-monsters/import' });
});

app.post('/api/user-monsters', (req, res) => upsertUserMonster(req, res, {
  routeLabel: 'POST /api/user-monsters'
}));

app.put('/api/user-monsters', (req, res) => upsertUserMonster(req, res, {
  routeLabel: 'PUT /api/user-monsters'
}));

app.put('/api/user-monsters/:userMonsterId', (req, res, next) => {
  if (String(req.params.userMonsterId).toLowerCase() === 'image') return next();
  if (rejectAdminIfLocked(req, res)) return;
  const userMonsterId = parseUserMonsterId(req.params.userMonsterId);
  if (!userMonsterId) {
    res.status(400).json({ error: 'Invalid userMonsterId' });
    return;
  }

  return upsertUserMonster(req, res, {
    routeLabel: 'PUT /api/user-monsters/:userMonsterId',
    userMonsterIdFromRoute: userMonsterId
  });
});

const USER_MONSTER_PATCH_FIELDS = [
  { keys: ['name', 'Name'], column: 'Name', kind: 'string', max: 255, sqlType: () => sql.NVarChar(255) },
  { keys: ['level', 'Level'], column: 'Level', kind: 'int', sqlType: () => sql.Int },
  { keys: ['rarity', 'Rarity'], column: 'Rarity', kind: 'string', max: 100, sqlType: () => sql.NVarChar(100) },
  { keys: ['size', 'Size'], column: 'Size', kind: 'string', max: 100, sqlType: () => sql.NVarChar(100) },
  { keys: ['alignment', 'Alignment'], column: 'Alignment', kind: 'string', max: 100, sqlType: () => sql.NVarChar(100) },
  { keys: ['family', 'Family'], column: 'Family', kind: 'string', max: 255, sqlType: () => sql.NVarChar(255) },
  { keys: ['sourceBook', 'SourceBook'], column: 'SourceBook', kind: 'string', max: 255, sqlType: () => sql.NVarChar(255) },
  { keys: ['sourcePage', 'SourcePage'], column: 'SourcePage', kind: 'string', max: 50, sqlType: () => sql.NVarChar(50) },
  { keys: ['aonUrl', 'AonUrl'], column: 'AonUrl', kind: 'string', max: 2048, sqlType: () => sql.NVarChar(2048) },
  { keys: ['gameSystem', 'GameSystem'], column: 'GameSystem', kind: 'gameSystem', sqlType: () => sql.NVarChar(3) },
  { keys: ['isUnique', 'IsUnique'], column: 'IsUnique', kind: 'bool', sqlType: () => sql.Bit },
  { keys: ['isNpc', 'isNPC', 'IsNPC'], column: 'IsNPC', kind: 'bool', sqlType: () => sql.Bit },
  { keys: ['perception', 'Perception'], column: 'Perception', kind: 'int', sqlType: () => sql.Int },
  { keys: ['senses', 'Senses'], column: 'Senses', kind: 'string', max: 8000, sqlType: () => sql.NVarChar(sql.MAX) },
  { keys: ['languages', 'Languages'], column: 'Languages', kind: 'string', max: 8000, sqlType: () => sql.NVarChar(sql.MAX) },
  { keys: ['skills', 'Skills'], column: 'Skills', kind: 'string', max: 8000, sqlType: () => sql.NVarChar(sql.MAX) },
  { keys: ['items', 'Items'], column: 'Items', kind: 'string', max: 8000, sqlType: () => sql.NVarChar(sql.MAX) },
  { keys: ['strMod', 'StrMod'], column: 'StrMod', kind: 'int', sqlType: () => sql.Int },
  { keys: ['dexMod', 'DexMod'], column: 'DexMod', kind: 'int', sqlType: () => sql.Int },
  { keys: ['conMod', 'ConMod'], column: 'ConMod', kind: 'int', sqlType: () => sql.Int },
  { keys: ['intMod', 'IntMod'], column: 'IntMod', kind: 'int', sqlType: () => sql.Int },
  { keys: ['wisMod', 'WisMod'], column: 'WisMod', kind: 'int', sqlType: () => sql.Int },
  { keys: ['chaMod', 'ChaMod'], column: 'ChaMod', kind: 'int', sqlType: () => sql.Int },
  { keys: ['ac', 'AC'], column: 'AC', kind: 'int', sqlType: () => sql.Int },
  { keys: ['fortitude', 'Fortitude'], column: 'Fortitude', kind: 'int', sqlType: () => sql.Int },
  { keys: ['reflex', 'Reflex'], column: 'Reflex', kind: 'int', sqlType: () => sql.Int },
  { keys: ['will', 'Will'], column: 'Will', kind: 'int', sqlType: () => sql.Int },
  { keys: ['hp', 'HP'], column: 'HP', kind: 'int', sqlType: () => sql.Int },
  { keys: ['immunities', 'Immunities'], column: 'Immunities', kind: 'string', max: 8000, sqlType: () => sql.NVarChar(sql.MAX) },
  { keys: ['resistances', 'Resistances'], column: 'Resistances', kind: 'string', max: 8000, sqlType: () => sql.NVarChar(sql.MAX) },
  { keys: ['weaknesses', 'Weaknesses'], column: 'Weaknesses', kind: 'string', max: 8000, sqlType: () => sql.NVarChar(sql.MAX) },
  { keys: ['speed', 'Speed'], column: 'Speed', kind: 'string', max: 8000, sqlType: () => sql.NVarChar(sql.MAX) },
  { keys: ['rawMD', 'rawMd', 'RawMD', 'description', 'Description'], column: 'RawMD', kind: 'string', max: 100000, sqlType: () => sql.NVarChar(sql.MAX) }
];

function rawMdRequested(body) {
  return ['rawMD', 'rawMd', 'RawMD', 'description', 'Description'].some((key) => (
    Object.prototype.hasOwnProperty.call(body || {}, key)
  ));
}

function firstBodyValue(body, keys) {
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(body, key)) return body[key];
  }
  return undefined;
}

function patchValue(field, raw) {
  if (field.kind === 'string') {
    const value = cleanString(raw, field.max);
    return field.column === 'RawMD' ? formatUserMonsterRawMD(value) : value;
  }
  if (field.kind === 'int') return cleanInt(raw, field.column);
  if (field.kind === 'bool') {
    const value = cleanBool(raw);
    if (field.column === 'IsNPC' && value === null) return 0;
    return value;
  }
  const gameSystem = (cleanString(raw, 3) || '').toUpperCase();
  if (gameSystem !== 'PF2' && gameSystem !== 'SF2') {
    const err = new Error('GameSystem must be PF2 or SF2.');
    err.statusCode = 400;
    throw err;
  }
  return gameSystem;
}

app.patch('/api/user-monsters/:userMonsterId', async (req, res) => {
  if (rejectAdminIfLocked(req, res)) return;

  const userMonsterId = parseUserMonsterId(req.params.userMonsterId);
  if (!userMonsterId) {
    res.status(400).json({ error: 'Invalid userMonsterId' });
    return;
  }

  const body = req.body || {};
  const sets = [];
  let pool;
  let request;
  let expectedRawMd;
  let storedImage = null;

  try {
    if (imageFieldPresent(body)) storedImage = await parseImagePayload(body);
    pool = await getPool();
    await ensureUserMonsterSchema(pool);
    request = pool.request().input('userMonsterId', sql.Int, userMonsterId);

    for (const field of USER_MONSTER_PATCH_FIELDS) {
      const raw = firstBodyValue(body, field.keys);
      if (raw === undefined) continue;
      const value = patchValue(field, raw);
      if (field.column === 'Name' && !value) {
        res.status(400).json({ error: 'Name is required.' });
        return;
      }
      if (field.column === 'RawMD') expectedRawMd = value;
      const param = `p${sets.length}`;
      request.input(param, field.sqlType(), value);
      sets.push(`${field.column} = @${param}`);
    }

    if (storedImage) {
      const image = storedImage;
      if (image.buffer) {
        request.input('image', sql.VarBinary(sql.MAX), image.buffer);
        request.input('imageContentType', sql.NVarChar(100), image.contentType);
        request.input('imageSlot', sql.NVarChar(20), image.transparent ? 'transparent' : 'opaque');
        sets.push(
          `OpaqueImage = CASE WHEN @imageSlot = N'opaque' THEN @image ELSE OpaqueImage END`,
          `OpaqueContentType = CASE WHEN @imageSlot = N'opaque' THEN @imageContentType ELSE OpaqueContentType END`,
          `TransparentImage = CASE WHEN @imageSlot = N'transparent' THEN @image ELSE TransparentImage END`,
          `TransparentContentType = CASE WHEN @imageSlot = N'transparent' THEN @imageContentType ELSE TransparentContentType END`,
          `Image = COALESCE(CASE WHEN @imageSlot = N'opaque' THEN @image ELSE OpaqueImage END, CASE WHEN @imageSlot = N'transparent' THEN @image ELSE TransparentImage END)`,
          `ImageContentType = COALESCE(CASE WHEN @imageSlot = N'opaque' THEN @imageContentType ELSE OpaqueContentType END, CASE WHEN @imageSlot = N'transparent' THEN @imageContentType ELSE TransparentContentType END)`
        );
      } else {
        sets.push('Image = NULL', 'ImageContentType = NULL', 'OpaqueImage = NULL', 'TransparentImage = NULL', 'OpaqueContentType = NULL', 'TransparentContentType = NULL');
      }
    }
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: getErrorMessage(err) });
    return;
  }

  if (!sets.length) {
    res.status(400).json({ error: 'No fields to update.' });
    return;
  }

  try {
    const result = await request.query(`
      UPDATE pf2.UserMonster
      SET ${sets.join(', ')}, UpdatedAt = SYSUTCDATETIME()
      WHERE UserMonsterId = @userMonsterId;
    `);
    if (!result.rowsAffected?.[0]) {
      res.status(404).json({ error: 'User monster not found' });
      return;
    }
    if (storedImage?.buffer) await art.recordImageAudit(req, 'user-monster', userMonsterId, storedImage);
    const row = await fetchUserMonsterById(pool, userMonsterId);
    if (expectedRawMd !== undefined && (row?.RawMD ?? null) !== expectedRawMd) {
      res.status(409).json({ error: 'RawMD was not saved.', code: 'NOT_PERSISTED' });
      return;
    }
    res.json(presentCreature(row));
  } catch (err) {
    logError(err);
    res.status(err.statusCode || 500).json({ error: getErrorMessage(err) });
  }
});

app.patch('/api/user-monsters/:userMonsterId/name', async (req, res) => {
  if (rejectAdminIfLocked(req, res)) return;

  const userMonsterId = parseUserMonsterId(req.params.userMonsterId);
  if (!userMonsterId) {
    res.status(400).json({ error: 'Invalid userMonsterId' });
    return;
  }

  let name;
  try {
    name = cleanString(req.body?.name ?? req.body?.Name, 255);
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: getErrorMessage(err) });
    return;
  }

  if (!name) {
    res.status(400).json({ error: 'Name is required.' });
    return;
  }

  try {
    const pool = await getPool();
    await ensureUserMonsterSchema(pool);
    const result = await pool.request()
      .input('userMonsterId', sql.Int, userMonsterId)
      .input('name', sql.NVarChar(255), name)
      .query(`
        UPDATE pf2.UserMonster
        SET Name = @name, UpdatedAt = SYSUTCDATETIME()
        WHERE UserMonsterId = @userMonsterId;
      `);

    if (!result.rowsAffected?.[0]) {
      res.status(404).json({ error: 'User monster not found' });
      return;
    }

    res.json({ UserMonsterId: userMonsterId, Name: name });
  } catch (err) {
    logError(err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

app.delete('/api/user-monsters/:userMonsterId/image', async (req, res) => {
  if (rejectAdminIfLocked(req, res)) return;

  const userMonsterId = parseUserMonsterId(req.params.userMonsterId);
  if (!userMonsterId) {
    res.status(400).json({ error: 'Invalid userMonsterId' });
    return;
  }

  try {
    const pool = await getPool();
    await ensureUserMonsterSchema(pool);
    const result = await pool.request()
      .input('userMonsterId', sql.Int, userMonsterId)
      .query(`
        UPDATE pf2.UserMonster
        SET Image = NULL, ImageContentType = NULL,
            OpaqueImage = NULL, TransparentImage = NULL,
            OpaqueContentType = NULL, TransparentContentType = NULL,
            UpdatedAt = SYSUTCDATETIME()
        WHERE UserMonsterId = @userMonsterId;
      `);
    if (!result.rowsAffected?.[0]) {
      res.status(404).json({ error: 'User monster not found' });
      return;
    }
    res.status(204).send();
  } catch (err) {
    logError(err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

app.delete('/api/user-monsters/:userMonsterId', async (req, res) => {
  if (rejectAdminIfLocked(req, res)) return;

  const started = Date.now();
  const userMonsterId = parseUserMonsterId(req.params.userMonsterId);

  try {
    logSection('DELETE /api/user-monsters/:userMonsterId');
    logValue('userMonsterId:', req.params.userMonsterId);

    if (!userMonsterId) {
      res.status(400).json({ error: 'Invalid userMonsterId' });
      return;
    }

    const pool = await getPool();
    await ensureUserMonsterSchema(pool);
    const result = await pool.request()
      .input('userMonsterId', sql.Int, userMonsterId)
      .query(`
        DELETE FROM pf2.UserMonster
        WHERE UserMonsterId = @userMonsterId;
      `);

    if (!result.rowsAffected?.[0]) {
      res.status(404).json({ error: 'User monster not found' });
      return;
    }

    logValue('Deleted user monster:', userMonsterId);
    logValue('Elapsed ms:', Date.now() - started);
    res.status(204).send();
  } catch (err) {
    logError(err);
    res.status(err.statusCode || 500).json({ error: getErrorMessage(err) });
  }
});

async function sendUserMonsterImage(req, res, { cacheControl }) {
  const userMonsterId = Number(req.params.userMonsterId);

  if (!Number.isInteger(userMonsterId) || userMonsterId <= 0) {
    res.status(400).json({ error: 'Invalid userMonsterId' });
    return;
  }
  // Custom-creature art is intentionally public for readers. Uploads remain admin/art-session gated.
  if (art.hidePending(req, 'user-monster', userMonsterId)) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).json({ error: 'User monster image not found' });
    return;
  }
  cacheControl = art.cacheControlFor('user-monster', userMonsterId, cacheControl);

  try {
    const pool = await getPool();
    await ensureUserMonsterSchema(pool);
    const slot = req.query.slot;
    if (slot !== undefined && slot !== 'opaque' && slot !== 'transparent') {
      res.status(400).json({ error: 'slot must be opaque or transparent' });
      return;
    }
    const imageColumn = slot === 'opaque' ? 'OpaqueImage' : slot === 'transparent' ? 'TransparentImage' : 'Image';
    const typeColumn = slot === 'opaque' ? 'OpaqueContentType' : slot === 'transparent' ? 'TransparentContentType' : 'ImageContentType';
    const result = await pool.request()
      .input('userMonsterId', sql.Int, userMonsterId)
      .query(`
        SELECT ${imageColumn} AS Image, ${typeColumn} AS ImageContentType
        FROM pf2.UserMonster
        WHERE UserMonsterId = @userMonsterId
          AND ${imageColumn} IS NOT NULL;
      `);

    const buffer = result.recordset?.[0]?.Image;
    if (!buffer?.length) {
      res.setHeader('Cache-Control', imageCacheControl('public, max-age=300'));
      res.status(404).json({ error: 'User monster image not found' });
      return;
    }

    sendMonsterImageResponse(res, {
      buffer,
      contentType: result.recordset[0].ImageContentType || detectImageContentType(buffer),
      byteLength: buffer.length
    }, { cacheControl });
  } catch (err) {
    logError(err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
}

// Custom-creature art reads are public; uploads remain protected by the art/admin gate.
const userMonsterImageUpload = art.uploadHandler('user-monster');
app.put('/api/user-monsters/:userMonsterId/image', (req, res) => {
  if (!isArtUploadAllowed(req)) {
    res.status(401).json({ error: 'Art or admin unlock required.' });
    return;
  }
  return userMonsterImageUpload(req, res);
});

app.get('/api/user-monsters/:userMonsterId/image/thumb', (req, res) => {
  sendUserMonsterImage(req, res, { cacheControl: imageCacheControl('public, max-age=86400') });
});

app.get('/api/user-monsters/:userMonsterId/image', (req, res) => {
  sendUserMonsterImage(req, res, { cacheControl: 'no-store' });
});

app.get('/api/monsters', (req, res) => queryCreatures(req, res, {
  routeLabel: 'GET /api/monsters',
  npcMode: 'exclude'
}));

app.get('/api/npcs', (req, res) => queryCreatures(req, res, {
  routeLabel: 'GET /api/npcs',
  npcMode: 'only'
}));

function presentCreature(row) {
  if (!row || typeof row.RawMD !== 'string' || !looksLikeHtmlStatBlock(row.RawMD)) return row;
  return { ...row, RawMD: htmlStatBlockToText(row.RawMD) };
}

function parseNonZeroId(value) {
  const id = Number(value);
  if (!Number.isInteger(id) || id === 0) return null;
  return id;
}

function parsePositiveId(value) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) return null;
  return id;
}

async function sendTableRow(res, { id, missing, sqlText, param }) {
  try {
    const pool = await getPool();
    const result = await pool.request()
      .input(param, sql.Int, id)
      .query(sqlText);
    const row = result.recordset?.[0];
    if (!row) {
      res.status(404).json({ error: missing });
      return;
    }
    res.json(row);
  } catch (err) {
    logError(err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
}

app.patch('/api/user-equipment/:userEquipmentId', async (req, res) => {
  if (rejectAdminIfLocked(req, res)) return;

  const userEquipmentId = parseUserMonsterId(req.params.userEquipmentId);
  if (!userEquipmentId) {
    res.status(400).json({ error: 'Invalid userEquipmentId' });
    return;
  }

  const fields = [
    { keys: ['name', 'Name'], column: 'Name', kind: 'string', max: 255, sqlType: () => sql.NVarChar(255) },
    { keys: ['level', 'Level'], column: 'Level', kind: 'int', sqlType: () => sql.Int },
    { keys: ['rarity', 'Rarity'], column: 'Rarity', kind: 'string', max: 100, sqlType: () => sql.NVarChar(100) },
    { keys: ['price', 'priceText', 'Price', 'PriceText'], column: 'PriceText', kind: 'string', max: 200, sqlType: () => sql.NVarChar(200) },
    { keys: ['bulk', 'bulkText', 'Bulk', 'BulkText'], column: 'BulkText', kind: 'string', max: 100, sqlType: () => sql.NVarChar(100) },
    { keys: ['usage', 'Usage'], column: 'Usage', kind: 'string', max: 200, sqlType: () => sql.NVarChar(200) },
    { keys: ['description', 'Description', 'summary', 'Summary', 'rawMD', 'RawMD'], column: 'Description', kind: 'string', max: 100000, sqlType: () => sql.NVarChar(sql.MAX) },
    { keys: ['traits', 'Traits'], column: 'Traits', kind: 'string', max: 8000, sqlType: () => sql.NVarChar(sql.MAX) },
    { keys: ['category', 'itemCategory', 'Category', 'ItemCategory'], column: 'ItemCategory', kind: 'string', max: 255, sqlType: () => sql.NVarChar(255) }
  ];

  const body = req.body || {};
  const sets = [];
  let pool;
  let request;

  try {
    pool = await getPool();
    await ensureUserEquipmentSchema(pool);
    request = pool.request().input('userEquipmentId', sql.Int, userEquipmentId);
    for (const field of fields) {
      const raw = firstBodyValue(body, field.keys);
      if (raw === undefined) continue;
      const value = field.kind === 'int' ? cleanInt(raw, field.column) : cleanString(raw, field.max);
      if (field.column === 'Name' && !value) {
        res.status(400).json({ error: 'Name is required.' });
        return;
      }
      const param = `p${sets.length}`;
      request.input(param, field.sqlType(), value);
      sets.push(`${field.column} = @${param}`);
    }
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: getErrorMessage(err) });
    return;
  }

  if (!sets.length) {
    res.status(400).json({ error: 'No fields to update.' });
    return;
  }

  try {
    const result = await request.query(`
      UPDATE pf2.UserEquipment
      SET ${sets.join(', ')}, UpdatedAt = SYSUTCDATETIME()
      WHERE UserEquipmentId = @userEquipmentId;
    `);
    if (!result.rowsAffected?.[0]) {
      res.status(404).json({ error: 'User equipment not found' });
      return;
    }
    const row = await fetchEquipmentById(pool, -userEquipmentId);
    res.json(row);
  } catch (err) {
    logError(err);
    res.status(err.statusCode || 500).json({ error: getErrorMessage(err) });
  }
});

app.post('/api/user-equipment', async (req, res) => {
  if (rejectAdminIfLocked(req, res)) return;

  try {
    logSection('POST /api/user-equipment');
    const payload = await buildUserEquipmentPayload(req.body || {});
    const pool = await getPool();
    await ensureUserEquipmentSchema(pool);
    const userEquipmentId = await insertUserEquipment(pool, payload);
    if (payload.image?.buffer) await art.recordImageAudit(req, 'user-equipment', userEquipmentId, payload.image);
    const row = await fetchEquipmentById(pool, -userEquipmentId);
    res.status(201).json(row);
  } catch (err) {
    if ((err.statusCode || 500) >= 500) logError(err);
    res.status(err.statusCode || 500).json({ error: getErrorMessage(err) });
  }
});

async function sendUserEquipmentImage(req, res, { cacheControl }) {
  const userEquipmentId = Number(req.params.userEquipmentId);
  if (!Number.isInteger(userEquipmentId) || userEquipmentId <= 0) {
    res.status(400).json({ error: 'Invalid userEquipmentId' });
    return;
  }
  if (rejectArtIfLocked(req, res)) return;
  if (art.hidePending(req, 'user-equipment', userEquipmentId)) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).json({ error: 'Item image not found' });
    return;
  }
  cacheControl = art.cacheControlFor('user-equipment', userEquipmentId, cacheControl);

  try {
    const pool = await getPool();
    await ensureUserEquipmentSchema(pool);
    const result = await pool.request()
      .input('userEquipmentId', sql.Int, userEquipmentId)
      .query(`
        SELECT Image, ImageContentType
        FROM pf2.UserEquipment
        WHERE UserEquipmentId = @userEquipmentId
          AND Image IS NOT NULL;
      `);
    const buffer = result.recordset?.[0]?.Image;
    if (!buffer?.length) {
      res.setHeader('Cache-Control', imageCacheControl('public, max-age=300'));
      res.status(404).json({ error: 'Item image not found' });
      return;
    }
    sendMonsterImageResponse(res, {
      buffer,
      contentType: result.recordset[0].ImageContentType || detectImageContentType(buffer),
      byteLength: buffer.length
    }, { cacheControl });
  } catch (err) {
    logError(err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
}

const userEquipmentImageUpload = art.uploadHandler('user-equipment');
app.put('/api/user-equipment/:userEquipmentId/image', (req, res) => {
  if (!isArtUploadAllowed(req)) {
    res.status(401).json({ error: 'Art or admin unlock required.' });
    return;
  }
  return userEquipmentImageUpload(req, res);
});

app.get('/api/user-equipment/:userEquipmentId/image/thumb', (req, res) => {
  sendUserEquipmentImage(req, res, { cacheControl: imageCacheControl('public, max-age=86400') });
});

app.get('/api/user-equipment/:userEquipmentId/image', (req, res) => {
  sendUserEquipmentImage(req, res, { cacheControl: 'no-store' });
});

app.get('/api/equipment/:equipmentId', async (req, res) => {
  const equipmentId = Number(req.params.equipmentId);
  if (!Number.isInteger(equipmentId) || equipmentId === 0) {
    res.status(400).json({ error: 'Invalid equipmentId' });
    return;
  }

  try {
    const pool = await getPool();
    const row = await fetchEquipmentById(pool, equipmentId);
    if (!row) {
      res.status(404).json({ error: 'Equipment not found' });
      return;
    }
    if (isArtEnabled(req)) art.filterRows(req, [row]);
    else {
      hideArtUrls([row]);
      art.filterRows(req, [row]);
    }
    res.json(row);
  } catch (err) {
    logError(err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

async function sendCustomImage(res, row) {
  if (!row?.image?.length) {
    res.status(404).json({ error: 'Image not found' });
    return;
  }
  const buffer = Buffer.from(row.image);
  sendMonsterImageResponse(res, {
    buffer,
    byteLength: buffer.length,
    contentType: row.imageContentType || 'image/png'
  }, { cacheControl: 'no-store' });
}

app.post('/api/custom-feats', async (req, res) => {
  if (rejectAdminIfLocked(req, res)) return;
  try {
    const image = await parseImagePayload(req.body || {});
    const row = await createCustomFeat(customFeatData(req.body || {}, image.buffer ? image : null));
    res.status(201).json(presentCustomFeat(row));
  } catch (err) {
    logError(err);
    res.status(err.statusCode || 500).json({ error: getErrorMessage(err) });
  }
});

app.put('/api/custom-feats/:id/image', async (req, res) => {
  if (rejectAdminIfLocked(req, res)) return;
  const id = parsePositiveId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid feat id' });
    return;
  }
  try {
    const image = await parseImagePayload(req.body || {});
    if (!image.buffer) {
      res.status(400).json({ error: 'Image is required.' });
      return;
    }
    const row = await saveCustomFeatImage(id, image);
    res.json(presentCustomFeat(row));
  } catch (err) {
    logError(err);
    res.status(err.code === 'P2025' ? 404 : err.statusCode || 500).json({ error: err.code === 'P2025' ? 'Feat not found' : getErrorMessage(err) });
  }
});

app.get('/api/custom-feats/:id/image/thumb', (req, res) => sendCustomRulesImage(req, res, 'feat'));
app.get('/api/custom-feats/:id/image', (req, res) => sendCustomRulesImage(req, res, 'feat'));

app.post('/api/custom-spells', async (req, res) => {
  if (rejectAdminIfLocked(req, res)) return;
  try {
    const image = await parseImagePayload(req.body || {});
    const row = await createCustomSpell(customSpellData(req.body || {}, image.buffer ? image : null));
    res.status(201).json(presentCustomSpell(row));
  } catch (err) {
    logError(err);
    res.status(err.statusCode || 500).json({ error: getErrorMessage(err) });
  }
});

app.put('/api/custom-spells/:id/image', async (req, res) => {
  if (rejectAdminIfLocked(req, res)) return;
  const id = parsePositiveId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid spell id' });
    return;
  }
  try {
    const image = await parseImagePayload(req.body || {});
    if (!image.buffer) {
      res.status(400).json({ error: 'Image is required.' });
      return;
    }
    const row = await saveCustomSpellImage(id, image);
    res.json(presentCustomSpell(row));
  } catch (err) {
    logError(err);
    res.status(err.code === 'P2025' ? 404 : err.statusCode || 500).json({ error: err.code === 'P2025' ? 'Spell not found' : getErrorMessage(err) });
  }
});

app.get('/api/custom-spells/:id/image/thumb', (req, res) => sendCustomRulesImage(req, res, 'spell'));
app.get('/api/custom-spells/:id/image', (req, res) => sendCustomRulesImage(req, res, 'spell'));

async function sendCustomRulesImage(req, res, kind) {
  const id = parsePositiveId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid id' });
    return;
  }
  try {
    const row = kind === 'feat' ? await getCustomFeat(id) : await getCustomSpell(id);
    await sendCustomImage(res, row);
  } catch (err) {
    logError(err);
    res.status(err.statusCode || 500).json({ error: getErrorMessage(err) });
  }
}

app.get('/api/feats/:featId', async (req, res) => {
  const featId = parseNonZeroId(req.params.featId);
  if (!featId) {
    res.status(400).json({ error: 'Invalid featId' });
    return;
  }
  if (featId < 0) {
    try {
      const row = await getCustomFeat(-featId);
      if (!row) {
        res.status(404).json({ error: 'Feat not found' });
        return;
      }
      res.json(presentCustomFeat(row));
    } catch (err) {
      logError(err);
      res.status(err.statusCode || 500).json({ error: getErrorMessage(err) });
    }
    return;
  }
  return sendTableRow(res, {
    id: featId,
    param: 'featId',
    missing: 'Feat not found',
    sqlText: 'SELECT * FROM pf2.Feat WHERE FeatId = @featId'
  });
});

app.get('/api/spells/:spellId', async (req, res) => {
  const spellId = parseNonZeroId(req.params.spellId);
  if (!spellId) {
    res.status(400).json({ error: 'Invalid spellId' });
    return;
  }
  if (spellId < 0) {
    try {
      const row = await getCustomSpell(-spellId);
      if (!row) {
        res.status(404).json({ error: 'Spell not found' });
        return;
      }
      res.json(presentCustomSpell(row));
    } catch (err) {
      logError(err);
      res.status(err.statusCode || 500).json({ error: getErrorMessage(err) });
    }
    return;
  }
  return sendTableRow(res, {
    id: spellId,
    param: 'spellId',
    missing: 'Spell not found',
    sqlText: 'SELECT * FROM pf2.Spell WHERE SpellId = @spellId'
  });
});

app.get('/api/monsters/:monsterId', async (req, res) => {
  const started = Date.now();
  const monsterId = Number(req.params.monsterId);

  try {
    logSection('GET /api/monsters/:monsterId');
    logValue('monsterId:', req.params.monsterId);

    if (!Number.isInteger(monsterId) || monsterId === 0) {
      res.status(400).json({ error: 'Invalid monsterId' });
      return;
    }

    const pool = await getPool();
    const row = await fetchCreatureByMonsterId(pool, monsterId);
    if (!row) {
      res.status(404).json({ error: 'Monster not found' });
      return;
    }

    if (isArtEnabled(req)) {
      await attachMonsterImageUrls(pool, [row]);
      art.filterRows(req, [row]);
    } else {
      hideArtUrls([row]);
      art.filterRows(req, [row]);
    }

    logValue('Elapsed ms:', Date.now() - started);
    res.json(presentCreature(row));
  } catch (err) {
    logError(err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

// Canon art: admin or an art-password session may upload or replace art, with file checks,
// rate limits, audit and review queue. See src/art/index.js.
const monsterImageUpload = art.uploadHandler('monster');
app.put('/api/monsters/:monsterId/image', (req, res) => {
  if (!isArtUploadAllowed(req)) {
    res.status(401).json({ error: 'Art or admin unlock required.' });
    return;
  }
  return monsterImageUpload(req, res);
});

app.get('/api/monsters/:monsterId/image/thumb', async (req, res) => {
  const started = Date.now();
  const monsterId = Number(req.params.monsterId);

  logSection('GET /api/monsters/:monsterId/image/thumb');
  logValue('monsterId:', req.params.monsterId);

  if (!Number.isInteger(monsterId) || monsterId <= 0) {
    res.status(400).json({ error: 'Invalid monsterId' });
    return;
  }

  if (rejectArtIfLocked(req, res)) return;
  if (art.hidePending(req, 'monster', monsterId)) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).json({ error: 'Monster image not found' });
    return;
  }

  try {
    const pool = await getPool();
    const image = await getCachedMonsterThumbnail(pool, monsterImageCache, monsterId);

    if (!image) {
      res.setHeader('Cache-Control', imageCacheControl('public, max-age=300'));
      res.status(404).json({ error: 'Monster image not found' });
      return;
    }

    sendMonsterImageResponse(res, image, { cacheControl: art.cacheControlFor('monster', monsterId, imageCacheControl('public, max-age=86400')) });
    logValue('Bytes:', image.byteLength);
    logValue('Content-Type:', image.contentType);
    logValue('Cache hit:', image.cacheHit);
    logValue('Elapsed ms:', Date.now() - started);
  } catch (err) {
    logError(err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

app.get('/api/monsters/:monsterId/image', async (req, res) => {
  const started = Date.now();
  const monsterId = Number(req.params.monsterId);

  logSection('GET /api/monsters/:monsterId/image');
  logValue('monsterId:', req.params.monsterId);

  if (!Number.isInteger(monsterId) || monsterId <= 0) {
    res.status(400).json({ error: 'Invalid monsterId' });
    return;
  }

  if (rejectArtIfLocked(req, res)) return;
  if (art.hidePending(req, 'monster', monsterId)) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).json({ error: 'Monster image not found' });
    return;
  }

  try {
    const pool = await getPool();
    const slot = req.query.slot;
    if (slot !== undefined && slot !== 'opaque' && slot !== 'transparent') {
      res.status(400).json({ error: 'slot must be opaque or transparent' });
      return;
    }
    const image = await fetchMonsterImageFromDb(pool, monsterId, slot);

    if (!image) {
      res.setHeader('Cache-Control', imageCacheControl('public, max-age=300'));
      res.status(404).json({ error: 'Monster image not found' });
      return;
    }

    sendMonsterImageResponse(res, image, { cacheControl: imageCacheControl('no-store') });
    logValue('Bytes:', image.byteLength);
    logValue('Content-Type:', image.contentType);
    logValue('Elapsed ms:', Date.now() - started);
  } catch (err) {
    logError(err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

art.registerRoutes(app);

const sourceSchemasDir = join(rootDir, 'schemas');
const builtSchemasDir = join(clientDistDir, 'schemas');
const schemaCandidates = process.env.npm_lifecycle_event === 'dev'
  ? [sourceSchemasDir, builtSchemasDir]
  : [builtSchemasDir, sourceSchemasDir];
const schemasDir = schemaCandidates.find(existsSync) ?? null;
if (schemasDir) {
  app.use('/schemas', express.static(schemasDir, {
    setHeaders(res, filePath) {
      if (filePath.endsWith('.yaml')) {
        res.setHeader('Content-Type', 'application/yaml; charset=utf-8');
      } else if (filePath.endsWith('.md')) {
        res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      }
    }
  }));
}

const imagesDir = [join(rootDir, 'images'), join(clientDistDir, 'images')].find(existsSync) ?? null;
if (imagesDir) {
  app.use('/images', express.static(imagesDir));
}

if (existsSync(clientDistDir)) {
  app.use(express.static(clientDistDir));

  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/schemas/') || req.path.startsWith('/images/')) {
      next();
      return;
    }

    res.sendFile(join(clientDistDir, 'index.html'), (err) => {
      if (err) next(err);
    });
  });
}

app.use((err, req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  const tooLarge = err?.type === 'entity.too.large' || err?.status === 413 || err?.statusCode === 413;
  if (tooLarge) {
    res.status(413).json({ error: 'Image is too large to accept. Try a smaller file.' });
    return;
  }
  if (String(req.path || '').startsWith('/api/')) {
    console.error(err);
    res.status(Number(err.status || err.statusCode) || 500).json({ error: 'Server error' });
    return;
  }
  next(err);
});

async function startServer() {
  const isDev = process.env.NODE_ENV !== 'production';

  if (isDev && isPortListening(port)) {
    console.log(`Port ${port} is in use — stopping the previous dev server...`);
    freePort(port, { excludePids: [process.pid] });
    await sleep(750);
  }

  try {
    await getPool();
  } catch (err) {
    console.error(
      'SQL Server is not reachable; API requests will fail until the database is available.',
      err?.message || err
    );
  }

  httpServer = await new Promise((resolve, reject) => {
    const server = app.listen(port, () => {
      console.log(`PF2 search listening on http://localhost:${port}`);
      if (existsSync(clientDistDir)) {
        console.log(`Serving client from ${clientDistDir}`);
      } else {
        console.log('Client dist not found — API only. Run "npm run build" to serve the UI from this process.');
      }
      if (schemasDir) {
        console.log(`Serving schemas from ${schemasDir}`);
      }
      if (imagesDir) {
        console.log(`Serving schema images from ${imagesDir}`);
      }
      const artOn = artGloballyEnabled();
      console.log(`DEBUG_SQL=${debugSqlEnabled()}`);
      console.log(`ENABLE_ART=${artOn}`);
      console.log(
        artOn
          ? 'Creature art: serving'
          : 'Creature art: locked (not serving until password)'
      );
      console.log(
        adminUnlockConfigured()
          ? 'Admin unlock: configured'
          : 'Admin unlock: disabled (set ADMIN_UNLOCK_SECRET, at least 8 characters, and ADMIN_COOKIE_SECRET, at least 16 characters)'
      );
      console.log(`TRUST_PROXY_HOPS=${JSON.stringify(trustProxySetting())}`);
      console.log(`MONSTER_IMAGE_CACHE_MAX=${monsterImageCache.maxEntries}`);
      resolve(server);
    });

    server.on('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        console.error(`Port ${port} is still in use after cleanup.`);
        console.error('Stop the running dev session first: npm run dev:stop');
        console.error(`Or: Get-NetTCPConnection -LocalPort ${port} -State Listen | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`);
        process.exit(1);
        return;
      }
      reject(err);
    });
  });
}

const isDirectRun = process.argv[1]
  && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  process.on('unhandledRejection', (err) => {
    console.error('Unhandled rejection:', err);
  });
  startServer().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
