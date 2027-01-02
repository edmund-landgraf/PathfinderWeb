import { getPool } from '../src/db.js';
import { backfillUserMonsterThumbnails } from '../src/userMonsterImages.js';

const pool = await getPool();
const written = await backfillUserMonsterThumbnails(pool);
const result = await pool.request().query(`
  SELECT
    UserMonsterId,
    DATALENGTH(UserMonsterImage) AS ImageBytes,
    DATALENGTH(UserMonsterThumbnail) AS ThumbBytes
  FROM pf2.UserMonsterImage
  ORDER BY UserMonsterId
`);
console.log(JSON.stringify({ written, rows: result.recordset }, null, 2));
await pool.close();
