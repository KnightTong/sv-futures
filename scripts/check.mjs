import {readFileSync} from 'node:fs';
const audit=JSON.parse(readFileSync("public/data/status.json","utf8"));
const bad=audit.results.filter(r=>!r.complete||r.missing||r.quality!=="verified");
if(!audit.news)console.log("::warning::新闻源待核对");
if(bad.length || audit.results.length!==7){
 console.error("::error::"+audit.date+" 行情或快照待核对 "+JSON.stringify(bad));process.exitCode=1;
}
