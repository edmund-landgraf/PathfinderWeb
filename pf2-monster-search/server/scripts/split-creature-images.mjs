// Sort each existing creature portrait into OpaqueImage or TransparentImage.
// Run once from server/: node scripts/split-creature-images.mjs
// Legacy MonsterImage / UserMonster.Image columns are left in place.
import { getPool, sql } from '../src/db.js';
import { imageSlot } from '../src/art/imageCheck.js';
import { SCHEMA_SQL } from '../src/art/store.js';

const counts = { opaque: 0, transparent: 0, skipped: 0, failed: 0 };

function toBuffer(value) {
  if (!value) return null;
  const buf = Buffer.isBuffer(value) ? value : Buffer.from(value);
  return buf.length ? buf : null;
}

async function splitTable(pool, { label, idColumn, table, imageColumn, typeColumn }) {
  const ids = await pool.request().query(`
    SELECT ${idColumn} AS Id
    FROM ${table}
    WHERE ${imageColumn} IS NOT NULL
      AND OpaqueImage IS NULL
      AND TransparentImage IS NULL
  `);
  for (const row of ids.recordset || []) {
    const id = Number(row.Id);
    try {
      const loaded = await pool.request()
        .input('id', sql.Int, id)
        .query(`SELECT ${imageColumn} AS Image${typeColumn ? `, ${typeColumn} AS ContentType` : ''} FROM ${table} WHERE ${idColumn} = @id`);
      const image = toBuffer(loaded.recordset?.[0]?.Image);
      if (!image) {
        counts.skipped += 1;
        continue;
      }
      const slot = await imageSlot(image);
      const request = pool.request()
        .input('id', sql.Int, id)
        .input('image', sql.VarBinary(sql.MAX), image)
        .input('transparent', sql.Bit, slot === 'transparent' ? 1 : 0)
        .input('ct', sql.NVarChar(100), loaded.recordset[0].ContentType || null);
      const typeSql = typeColumn
        ? `,
            OpaqueContentType = CASE WHEN @transparent = 0 THEN COALESCE(@ct, OpaqueContentType) END,
            TransparentContentType = CASE WHEN @transparent = 1 THEN COALESCE(@ct, TransparentContentType) END`
        : '';
      await request.query(`
        UPDATE ${table}
        SET OpaqueImage = CASE WHEN @transparent = 0 THEN @image END,
            TransparentImage = CASE WHEN @transparent = 1 THEN @image END
            ${typeSql}
        WHERE ${idColumn} = @id
          AND OpaqueImage IS NULL
          AND TransparentImage IS NULL
      `);
      counts[slot] += 1;
      const done = counts.opaque + counts.transparent;
      if (done % 100 === 0) console.log(`${label}: ${counts.opaque} opaque, ${counts.transparent} transparent`);
    } catch (err) {
      counts.failed += 1;
      console.warn(`${label} ${id} failed: ${err.message}`);
    }
  }
}

const pool = await getPool();
await pool.request().query(SCHEMA_SQL);
await splitTable(pool, {
  label: 'monster',
  idColumn: 'MonsterID',
  table: 'pf2.MonsterImage',
  imageColumn: 'MonsterImage'
});
await splitTable(pool, {
  label: 'user-monster',
  idColumn: 'UserMonsterId',
  table: 'pf2.UserMonsterImage',
  imageColumn: 'UserMonsterImage',
  typeColumn: 'ImageContentType'
});
console.log(counts);
await pool.close();
