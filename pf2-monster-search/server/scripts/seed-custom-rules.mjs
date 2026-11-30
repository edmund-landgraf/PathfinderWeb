import 'dotenv/config';
import sharp from 'sharp';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function swatch(red, green, blue) {
  return sharp({
    create: { width: 64, height: 64, channels: 4, background: { r: red, g: green, b: blue, alpha: 1 } }
  }).png().toBuffer();
}

const featImage = await swatch(168, 62, 28);
const spellImage = await swatch(72, 96, 148);

const featText = {
  name: 'Cinder Step',
  level: 1,
  featType: 'Fighter',
  rarity: 'Uncommon',
  traits: 'Fighter, Flourish, Fire, Move',
  prerequisites: 'trained in Acrobatics',
  action: '[one-action]',
  rawMd: [
    '**Prerequisites** trained in Acrobatics',
    '**Frequency** once per round',
    '**Requirements** You are not encumbered.',
    '',
    'You Step. Sparks trail from your heels, and the space you leave behind is difficult terrain until the start of your next turn.',
    '',
    'If you begin this movement adjacent to a foe, or you end it adjacent to a foe, that foe takes 1d6 fire damage with a basic Reflex save against your class DC. A creature can take this damage only once per use of Cinder Step.',
    '',
    '**Special** If you have a reaction that lets you Step, you can use Cinder Step for that Step. The frequency still applies.'
  ].join('\n')
};

const spellText = {
  name: 'Ember Lance',
  rank: 1,
  spellType: 'Spell',
  rarity: 'Common',
  traditions: 'arcane, primal',
  traits: 'attack, evocation, fire',
  actions: '[two-actions] somatic, verbal',
  rangeText: '120 feet',
  targets: '1 creature',
  defense: 'AC',
  duration: 'until the start of your next turn',
  rawMd: [
    '**Traditions** arcane, primal',
    '**Cast** [two-actions] somatic, verbal',
    '**Range** 120 feet',
    '**Targets** 1 creature',
    '**Defense** AC',
    '**Duration** until the start of your next turn',
    '',
    'You hurl a lance of packed cinders and make a spell attack roll against the target\'s AC.',
    '',
    '**Critical Success** The target takes 4d6 fire damage and 2 persistent fire damage.',
    '**Success** The target takes 2d6 fire damage and 1 persistent fire damage.',
    '**Failure** The lance misses. It deals no damage.',
    '**Critical Failure** The lance misses. It deals no damage, and it does not travel toward the target.',
    '',
    'Whether or not the lance hits, it leaves a 5-foot-wide trail of smoke from your space out to the end of its path. The smoke lasts until the start of your next turn. Creatures in the smoke are concealed, and creatures outside the smoke are concealed to creatures in it.',
    '',
    'On a hit, the trail runs from your space to the target\'s space. On a failure, it still runs from your space toward the target, but it does not enter the target\'s space. The GM picks one side of that line at random. For each point by which your attack roll fell short of the target\'s AC, the trail\'s closest point is 5 feet farther from the target on that side. A 16 against AC 17 skims the adjacent square. A roll much lower is shifted obviously wide of the target.',
    '',
    'On a critical failure only, ignore the target. The GM rolls a direction around you, using any 360-degree method they prefer, and the trail runs that way out to the spell\'s range.',
    '',
    '**Heightened (+1)** The damage on a success increases by 1d6, and the persistent fire damage increases by 1. A critical success deals double the success damage, as usual.',
    '**Heightened (5th)** On a hit, the lance also deals 2d6 bludgeoning damage as the cinders harden into slag. This extra damage does not increase further at higher ranks.'
  ].join('\n')
};

const existingFeat = await prisma.customFeat.findFirst({ where: { name: 'Cinder Step' } });
const feat = existingFeat
  ? await prisma.customFeat.update({ where: { id: existingFeat.id }, data: featText })
  : await prisma.customFeat.create({ data: { ...featText, image: featImage, imageContentType: 'image/png' } });

const existingSpell = await prisma.customSpell.findFirst({ where: { name: 'Ember Lance' } });
const spell = existingSpell
  ? await prisma.customSpell.update({ where: { id: existingSpell.id }, data: spellText })
  : await prisma.customSpell.create({ data: { ...spellText, image: spellImage, imageContentType: 'image/png' } });

console.log(JSON.stringify({
  featId: -feat.id,
  spellId: -spell.id,
  featCard: `/feats/${-feat.id}/card2`,
  spellCard: `/spells/${-spell.id}/card2`
}, null, 2));

await prisma.$disconnect();
