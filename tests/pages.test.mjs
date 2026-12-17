import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync,cpSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
test("Isolated Pages collection handles timeout, recovery, and idempotent restart", t=>{
 const cwd=mkdtempSync(join(tmpdir(),"pages-test-"));
 t.after(()=>rmSync(cwd,{recursive:true,force:true}));
 cpSync("drizzle",join(cwd,"drizzle"),{recursive:true});
 const read=code=>JSON.parse(readFileSync(join(cwd,"public/data/"+code+".json"),"utf8"));
 function run(OUTAGE){
   const r=spawnSync(process.execPath,["--import",resolve("tests/fixtures/mock-feeds.mjs"),resolve("scripts/collect.mjs")],{cwd,encoding:"utf8",env:{...process.env,OUTAGE,GITHUB_STEP_SUMMARY:""},timeout:120000});
   assert.equal(r.status,0,r.stderr+r.stdout);
   return read("status").results;
 }
 const first=run("AU");
 assert.equal(first.filter(r=>r.complete).length,6,JSON.stringify(first));
 assert.equal(read("AU").bundle.held,true);
 assert.equal(read("overview").find(r=>r.code==="AU").points,0);
 for(const outage of ["","all"]){
   const audit=run(outage);
   assert.equal(audit.filter(r=>r.complete&&r.quality==="verified").length,7,JSON.stringify(audit));
   const db=new DatabaseSync(join(cwd,"state/market.sqlite"),{readOnly:true});
   assert.equal(db.prepare("select count(*) n from forecast_snapshots").get().n,7);
   assert.equal(db.prepare("select count(*) n from forecast_points").get().n,42);
   db.close();
 }
});
