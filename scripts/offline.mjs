import {readFileSync,writeFileSync,mkdirSync} from "node:fs";
const read=name=>readFileSync("dist/"+name,"utf8");
const data={};
for(const name of ["overview","events","status","AL","AU","CU","HC","NI","RB","ZN"]){
 const path="./data/"+name+".json";
 data[path]=JSON.parse(read(path));
}
const json=JSON.stringify(data).replaceAll("<","\\u003c");
const html=read("index.html")
.replace(/<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g,(_,path)=>"<style>"+read(path)+"</style>")
.replace(/<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>/,(_,path)=>
 '<script type="application/json" id="offline-data">'+json+'</script><script type="module">'+read(path).replace(/<\/script/gi,"<\\/script")+'</script>')
.replace("<body>",()=>'<body><div style="font:13px sans-serif;color:#f2d09a;background:#1e2c38;text-align:center;padding:8px">离线快照 · '+data["./data/status.json"].date.replace(/[^0-9-]/g,"")+' · 仅含下载时已发布的记录，刷新不会获取新行情</div>');
if(!html.includes('id="offline-data"')||html.includes('src="./assets/'))throw Error('Offline embedding failed');
mkdirSync("offline",{recursive:true});
writeFileSync("offline/SV-Futures.html",html);
