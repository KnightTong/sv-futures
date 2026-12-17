import {products,tickPrice} from '../../app/instruments.ts';
import {latestExpectedTradingDate,exchangeTradingDatesBetween} from '../../app/trading-calendar.ts';
const end=latestExpectedTradingDate();
const dates=exchangeTradingDatesBetween(new Date(Date.parse(end)-730*86400000).toISOString().slice(0,10),end);
const data={};
for(const [n,code] of products.entries())data[code]=dates.map((d,i)=>{
  const c=tickPrice((code==="AU"?880:19000+n*1000)*(1+0.013*Math.sin(i/13)+i/15000),code);
  return {d,c,o:c,h:c,l:c,v:1000+i,p:1800+i};
});
globalThis.fetch=async url=>{
 const u=new URL(url);
 if(process.env.OUTAGE==="all")throw Error("timeout");
 if(u.hostname.endsWith("shfe.com.cn")){
   const date=u.pathname.match(/kx(\d{4})(\d{2})(\d{2})\.dat$/)?.slice(1).join("-");
   return Response.json({o_curinstrument:products.map(code=>{
    const c=data[code].find(r=>r.d===date)?.c;
    return {PRODUCTID:code.toLowerCase()+"_f",DELIVERYMONTH:"2702",VOLUME:1000+dates.indexOf(date),OPENINTEREST:1800+dates.indexOf(date),OPENPRICE:c,HIGHESTPRICE:c,LOWESTPRICE:c,CLOSEPRICE:c,SETTLEMENTPRICE:c};
   })});
 }
 if(u.hostname==="stock2.finance.sina.com.cn"){
   const code=u.searchParams.get("symbol").slice(0,-1);
   if(code===process.env.OUTAGE)throw Error("timeout");
   if(data[code])return Response.json(data[code]);
 }
 return new Response("",{status:503});
};
