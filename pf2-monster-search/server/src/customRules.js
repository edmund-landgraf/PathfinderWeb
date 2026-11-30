import { PrismaClient } from '@prisma/client';

let prisma;

export function customRulesDb() {
  if (!process.env.DATABASE_URL) {
    const err = new Error('DATABASE_URL is not set. Custom feats and spells use Postgres.');
    err.statusCode = 503;
    throw err;
  }
  if (!prisma) prisma = new PrismaClient();
  return prisma;
}

function imageUrl(kind, id, image) {
  if (!image) return null;
  return `/api/custom-${kind}/${id}/image/thumb`;
}

export function presentCustomFeat(row) {
  return {
    FeatId: -row.id,
    Name: row.name,
    Level: row.level,
    FeatType: row.featType,
    Rarity: row.rarity,
    Traits: row.traits,
    Prerequisites: row.prerequisites,
    Action: row.action,
    RawMD: row.rawMd,
    ContentType: 'user generated',
    ImageUrl: imageUrl('feats', row.id, row.image)
  };
}

export function presentCustomSpell(row) {
  return {
    SpellId: -row.id,
    Name: row.name,
    Rank: row.rank,
    SpellType: row.spellType,
    Rarity: row.rarity,
    Traditions: row.traditions,
    Traits: row.traits,
    Actions: row.actions,
    RangeText: row.rangeText,
    Area: row.area,
    Targets: row.targets,
    Defense: row.defense,
    Duration: row.duration,
    RawMD: row.rawMd,
    ContentType: 'user generated',
    ImageUrl: imageUrl('spells', row.id, row.image)
  };
}

export async function getCustomFeat(id) {
  return customRulesDb().customFeat.findUnique({ where: { id } });
}

export async function getCustomSpell(id) {
  return customRulesDb().customSpell.findUnique({ where: { id } });
}

function text(value, max) {
  if (value == null || value === '') return null;
  const cleaned = String(value).trim();
  if (!cleaned) return null;
  return cleaned.slice(0, max);
}

function whole(value) {
  if (value == null || value === '') return null;
  const number = Number(value);
  if (!Number.isInteger(number)) {
    const err = new Error('Level and rank must be whole numbers.');
    err.statusCode = 400;
    throw err;
  }
  return number;
}

export function customFeatData(body, image) {
  const name = text(body?.name ?? body?.Name, 255);
  if (!name) {
    const err = new Error('Name is required.');
    err.statusCode = 400;
    throw err;
  }
  return {
    name,
    level: whole(body?.level ?? body?.Level),
    featType: text(body?.featType ?? body?.FeatType, 255),
    rarity: text(body?.rarity ?? body?.Rarity, 100),
    traits: text(body?.traits ?? body?.Traits, 8000),
    prerequisites: text(body?.prerequisites ?? body?.Prerequisites, 8000),
    action: text(body?.action ?? body?.Action, 200),
    rawMd: text(body?.rawMD ?? body?.RawMD ?? body?.description ?? body?.Description, 100000),
    ...(image ? { image: image.buffer, imageContentType: image.contentType } : {})
  };
}

export function customSpellData(body, image) {
  const name = text(body?.name ?? body?.Name, 255);
  if (!name) {
    const err = new Error('Name is required.');
    err.statusCode = 400;
    throw err;
  }
  return {
    name,
    rank: whole(body?.rank ?? body?.Rank),
    spellType: text(body?.spellType ?? body?.SpellType, 255),
    rarity: text(body?.rarity ?? body?.Rarity, 100),
    traditions: text(body?.traditions ?? body?.Traditions, 8000),
    traits: text(body?.traits ?? body?.Traits, 8000),
    actions: text(body?.actions ?? body?.Actions, 200),
    rangeText: text(body?.rangeText ?? body?.RangeText ?? body?.range, 200),
    area: text(body?.area ?? body?.Area, 200),
    targets: text(body?.targets ?? body?.Targets, 200),
    defense: text(body?.defense ?? body?.Defense, 200),
    duration: text(body?.duration ?? body?.Duration, 200),
    rawMd: text(body?.rawMD ?? body?.RawMD ?? body?.description ?? body?.Description, 100000),
    ...(image ? { image: image.buffer, imageContentType: image.contentType } : {})
  };
}

export async function createCustomFeat(data) {
  return customRulesDb().customFeat.create({ data });
}

export async function createCustomSpell(data) {
  return customRulesDb().customSpell.create({ data });
}

export async function saveCustomFeatImage(id, image) {
  return customRulesDb().customFeat.update({
    where: { id },
    data: { image: image.buffer, imageContentType: image.contentType }
  });
}

export async function saveCustomSpellImage(id, image) {
  return customRulesDb().customSpell.update({
    where: { id },
    data: { image: image.buffer, imageContentType: image.contentType }
  });
}
