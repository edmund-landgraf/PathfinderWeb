import test from 'node:test';
import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import { equipmentModel, buildPf2EquipmentStatCardSvg } from './buildPf2EquipmentStatCard.js';

const bracelet = {
  Name: 'Bracelet of the Living Current', Level: 4, Rarity: 'Uncommon',
  Traits: 'Uncommon, Water, Invested, Magical', PriceText: '90 gp', BulkText: '—',
  RawMD: "A crystal bracelet containing a circulating ribbon of water.\n\n**Usage** worn bracelet; **Bulk** —.\n\nYou gain a +1 item bonus to Athletics checks to Swim.\n\n**Activate—Borrowed Breath** [reaction] (concentrate); **Frequency** once per day; **Trigger** You enter an environment where you can't breathe; **Effect** Cast [air bubble](https://2e.aonprd.com/Spells.aspx?ID=1438) on yourself at 1st rank."
};
test('named activation, inline fields and independent paragraphs retain order', () => {
  const m = equipmentModel(bracelet);
  assert.equal(m.creature, 'Item 4');
  assert.equal(m.rows.find(r => r.label === 'Usage').value, 'worn bracelet');
  assert.equal(m.rows.filter(r => r.kind === 'item-prose').length, 2);
  assert.deepEqual(m.rows.filter(r => r.kind.startsWith('item-') && r.label).map(r => r.label), ['Activate—Borrowed Breath', 'Frequency', 'Trigger', 'Effect']);
  assert.match(m.rows.find(r => r.label === 'Effect').value, /air bubble.*1st rank/);
  assert.ok(!m.rows.some(r => /https:/.test(r.value)));
});
test('activation rows remain separate for each custom action type', () => {
  for (const [name, action, frequency] of [
    ['Cinderburst', '[two-actions]', 'once per day'],
    ['Stone Passage', '[one-action]', 'once per 10 minutes'],
    ['Riding the Breeze', '[reaction]', 'once per day']
  ]) {
    const m = equipmentModel({ Name: name, Level: 4, RawMD: '**Activate—' + name + '** ' + action + '\n**Frequency** ' + frequency + '\n**Effect** Example effect.\n\n**Activate—Second Ability** [one-action]\n**Effect** Other effect.' });
    assert.equal(m.rows.filter(r => r.kind === 'item-activation').length, 2);
    assert.equal(m.rows.find(r => r.label === 'Frequency').value, frequency);
    assert.equal(m.rows.filter(r => r.label === 'Effect').length, 2);
  }
});
test('ordinary item fields and unnamed activation remain supported', () => {
  const m = equipmentModel({ Name: 'Test Item', Level: 3, RawMD: '# Test Item\nItem 3\n**Price** 55 gp\n**Bulk** L\n**Activate** [one-action] (concentrate)\n**Effect** Example.' });
  assert.equal(m.creature, 'Item 3');
  assert.equal(m.rows.find(r => r.label === 'Price').value, '55 gp');
  assert.equal(m.rows.find(r => r.label === 'Activate').kind, 'item-activation');
});
test('SVG includes distinct bold labels and square item artwork frame', async () => {
  globalThis.File ??= File;
  const art = new File([Uint8Array.from([137,80,78,71,13,10,26,10])], 'art.png', { type: 'image/png' });
  const svg = await (await buildPf2EquipmentStatCardSvg(bracelet, art)).text();
  assert.match(svg, /id="stat-card-art-frame"[^>]*width="224" height="224"/);
  assert.match(svg, /font-weight="700"[^>]*>Frequency/);
  assert.match(svg, /font-weight="700"[^>]*>Trigger/);
  assert.match(svg, /font-weight="700"[^>]*>Effect/);
  assert.doesNotMatch(svg, /https:\/\/2e\.aonprd/);
});
