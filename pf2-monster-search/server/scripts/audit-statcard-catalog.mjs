#!/usr/bin/env node
// Full official PF2 catalog audit: uses existing SQL configuration and never writes DB rows.
import {File} from 'node:buffer';
import {readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {auditCatalogRecord,CATALOG_TYPES} from '../../client/src/statcard/catalogAudit.js';
globalThis.File??=File;

const args=process.argv.slice(2);
const option=k=>{const i=args.indexOf(k);if(i<0)return null;if(!args[i+1]||args[i+1].startsWith('--'))throw Error(k+' requires a value');return args[i+1];};
const fixtureMode=args.includes('--fixtures');
const fixtureFile=option('--fixture-file');
const type=option('--type');
if(type&&!CATALOG_TYPES.includes(type))throw Error('Invalid --type');
const types=type?[type]:CATALOG_TYPES;
const output=resolve(option('--out')||join(tmpdir(),fixtureMode||fixtureFile?'pf2-statcard-fixture-audit.json':'pf2-statcard-catalog-audit.json'));
const capturePath=option('--capture-flagged');
const captureIds=new Set((option('--capture-ids')||'').split(',').filter(Boolean));
const captured=[];
if(captureIds.size&&!capturePath)throw Error('--capture-ids requires --capture-flagged');
const batch=Number(option('--batch')||200);
if(!Number.isInteger(batch)||batch<1||batch>1000)throw Error('--batch must be an integer between 1 and 1000');
const report={scope:fixtureFile?'fixture-file':fixtureMode?'checked-in-fixtures':'canonical PF2 SQL catalog',startedAt:new Date().toISOString(),complete:false,types:{},records:[],errors:[]};
const specs={
  monster:{table:'Monster',id:'MonsterId',alias:'m',select:'m.MonsterId,m.Name,m.Level,m.RawMD,m.SourcePage,r.Name AS Rarity,sz.Name AS Size,a.Name AS Alignment,f.Name AS Family,sb.Name AS SourceBook,ms.Perception,ms.Senses,ms.Languages,ms.Skills,ms.Items,ms.Immunities,ms.Resistances,ms.Weaknesses,ms.Speed,ms.StrMod,ms.DexMod,ms.ConMod,ms.IntMod,ms.WisMod,ms.ChaMod,ms.AC,ms.Fortitude,ms.Reflex,ms.Will,ms.HP',joins:'LEFT JOIN pf2.Rarity r ON m.RarityId=r.RarityId LEFT JOIN pf2.SizeCategory sz ON m.SizeId=sz.SizeId LEFT JOIN pf2.Alignment a ON m.AlignmentId=a.AlignmentId LEFT JOIN pf2.MonsterFamily f ON m.FamilyId=f.FamilyId LEFT JOIN pf2.SourceBook sb ON m.SourceBookId=sb.SourceBookId LEFT JOIN pf2.MonsterStats ms ON m.MonsterId=ms.MonsterId'},
  item:{table:'Equipment',id:'EquipmentId',alias:'e',select:'e.*,r.Name AS Rarity,CAST(NULL AS nvarchar(200)) AS Usage,traits.Traits',joins:"LEFT JOIN pf2.Rarity r ON e.RarityId=r.RarityId OUTER APPLY (SELECT STRING_AGG(t.Name, ', ') AS Traits FROM pf2.EquipmentTrait et INNER JOIN pf2.Trait t ON t.TraitId=et.TraitId WHERE et.EquipmentId=e.EquipmentId) traits"},
  spell:{table:'Spell',id:'SpellId',alias:'s',select:'s.*',joins:''},
  feat:{table:'Feat',id:'FeatId',alias:'f',select:'f.*',joins:''}
};
function init(t,total){return report.types[t]={expected:total,checked:0,passed:0,failed:0,review:0,issueCounts:{}};}
function add(t,result,stats){
  stats.checked++;
  if(result.issues.some(i=>i.severity==='failure'))stats.failed++;
  else if(result.issues.length)stats.review++;
  else stats.passed++;
  if(result.issues.length){
    report.records.push(result);
    for(const issue of result.issues)stats.issueCounts[issue.code]=(stats.issueCounts[issue.code]||0)+1;
  }
}
async function runFixtures(){
  const dir=fileURLToPath(new URL('../../client/src/statcard/fixtures/',import.meta.url));
  const groups=Object.fromEntries(types.map(t=>[t,new Map()]));
  const files=fixtureFile?[resolve(fixtureFile)]:readdirSync(dir).filter(n=>n.endsWith('.json')).map(n=>join(dir,n));
  for(const path of files){
    const data=JSON.parse(readFileSync(path,'utf8'));
    if(!Array.isArray(data))throw Error('Expected array fixture: '+path);
    for(const row of data){
      const t=row.type==='equipment'?'item':row.type||(/complex-creatures/.test(path)?'monster':/complex-equipment/.test(path)?'item':/complex-spells/.test(path)?'spell':/complex-feats/.test(path)?'feat':null);
      if(!groups[t])continue;
      const id=row[specs[t].id]??row.id;
      if(id==null)throw Error('Fixture lacks ID: '+path);
      groups[t].set(id,row);
    }
  }
  for(const t of types){
    const records=[...groups[t].values()],stats=init(t,records.length);
    if(!records.length&&!fixtureFile)throw Error('No fixtures for '+t);
    for(const row of records)add(t,await auditCatalogRecord(t,row),stats);
    console.log(t,stats);
  }
}
async function runCatalog(){
  const {getPool,sql}=await import('../src/db.js');
  const pool=await getPool();
  try{
    for(const t of types){
      const s=specs[t],q=s.alias+'.'+s.id;
      // Discover supported GameSystem column before referring to it.
      const hasSystem=(await pool.request().query("SELECT COL_LENGTH(N'pf2."+s.table+"',N'GameSystem') AS len")).recordset[0].len!=null;
      const systemFilter=hasSystem?s.alias+".GameSystem = N'PF2'":t==='monster'?"(sb.Name IS NULL OR (sb.Name NOT LIKE N'%Starfinder%' AND sb.Name NOT LIKE N'%Alien Core%'))":"1=1";
      // A Cosmic Birthday is explicitly a Starfinder 2e playtest source, even when imported as PF2.
      const filter=t==='monster'?'('+systemFilter+") AND (sb.Name IS NULL OR sb.Name <> N'A Cosmic Birthday')":systemFilter;
      const from=' FROM pf2.'+s.table+' '+s.alias+' '+s.joins;
      const where=' WHERE '+filter;
      // Freeze membership by enumerating all actual IDs, not assumed contiguous ranges.
      const ids=(await pool.request().query('SELECT '+q+' AS id'+from+where+' ORDER BY '+q)).recordset.map(r=>Number(r.id));
      if(ids.length===0||new Set(ids).size!==ids.length||ids.some(i=>!Number.isSafeInteger(i)||i<=0))throw Error('Unexpected empty/duplicate/invalid '+t+' ID set');
      const stats=init(t,ids.length);
      for(let i=0;i<ids.length;i+=batch){
        const part=ids.slice(i,i+batch);
        const req=pool.request();
        part.forEach((id,j)=>req.input('id'+j,sql.Int,id));
        const rows=(await req.query('SELECT '+s.select+from+where+' AND '+q+' IN ('+part.map((_,j)=>'@id'+j).join(',')+') ORDER BY '+q)).recordset;
        const byId=new Map(rows.map(row=>[Number(row[s.id]),row]));
        if(byId.size!==rows.length)throw Error('Duplicate detail records in '+t);
        for(const id of part){
          const row=byId.get(id);
          if(!row){add(t,{type:t,id,name:'',issues:[{severity:'failure',code:'missing-detail-record',detail:'ID enumerated but not returned in detail query'}]},stats);continue;}
          const result=await auditCatalogRecord(t,row);
          add(t,result,stats);
          if(capturePath&&(result.issues.length||captureIds.has(t+':'+id))){
            const {RawJson,Image,ImageUrl,SourcePurchaseURL,...rest}=row;
            captured.push({type:t,id,...rest});
          }
        }
        if(i===0||stats.checked===stats.expected||Math.floor(i/batch)%5===0)console.log(t+': '+stats.checked+'/'+stats.expected+'; '+stats.failed+' failed; '+stats.review+' review');
      }
      if(stats.checked!==stats.expected)throw Error('Coverage mismatch for '+t);
    }
  }finally{await pool.close();}
}
try{
  if(fixtureFile||fixtureMode)await runFixtures();else await runCatalog();
  report.complete=types.every(t=>report.types[t]?.checked===report.types[t]?.expected);
}catch(err){report.errors.push(String(err?.stack||err));console.error(err);}
finally{
  report.finishedAt=new Date().toISOString();
  report.totals=Object.values(report.types).reduce((a,s)=>({expected:a.expected+s.expected,checked:a.checked+s.checked,passed:a.passed+s.passed,failed:a.failed+s.failed,review:a.review+s.review}),{expected:0,checked:0,passed:0,failed:0,review:0});
  writeFileSync(output,JSON.stringify(report,null,2)+'\n','utf8');
  if(capturePath){writeFileSync(resolve(capturePath),JSON.stringify(captured,null,2)+'\n','utf8');console.log('Captured '+captured.length+' source rows in '+resolve(capturePath));}
  console.log(JSON.stringify({scope:report.scope,complete:report.complete,totals:report.totals,report:output},null,2));
  process.exitCode=!report.complete||report.errors.length||report.totals.failed?1:report.totals.review?2:0;
}
