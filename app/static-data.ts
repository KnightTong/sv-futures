export function readPublished(path:string,options?:RequestInit):Promise<Response> {
  const inline=document.getElementById("offline-data");
  if(!inline)return fetch(path,options);
  const data:Record<string,unknown>=JSON.parse(inline.textContent||"{}");
  return Promise.resolve(Object.hasOwn(data,path)?Response.json(data[path]):new Response(null,{status:404}));
}
