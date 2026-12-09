const CACHE='conoscermi-v7';
const ASSETS=['./','./index.html','./style.css','./app.js','./content.js','./vault.js','./manifest.webmanifest','./icon.svg'];
self.addEventListener('install',event=>{event.waitUntil((async()=>{const cache=await caches.open(CACHE);await cache.addAll(ASSETS.map(a=>new Request(a,{cache:'reload'})));await self.skipWaiting();})());});
self.addEventListener('activate',event=>{event.waitUntil((async()=>{for(const k of await caches.keys())if(k.startsWith('conoscermi-')&&k!==CACHE)await caches.delete(k);await self.clients.claim();})());});
// L'app si apre subito dalla copia salvata (anche con poca rete); l'aggiornamento arriva in sottofondo.
// stories.json e audio restano "prima la rete", con un limite di attesa.
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  if(event.request.method!=='GET'||url.origin!==location.origin||url.pathname.includes('/push/'))return;
  event.respondWith((async()=>{
    const cache=await caches.open(CACHE);
    const network=fetch(event.request,{cache:'no-cache'}).then(r=>{if(r.ok&&!url.pathname.endsWith('.mp3'))cache.put(event.request,r.clone());return r});
    const cached=await cache.match(event.request,{ignoreSearch:true})||(event.request.mode==='navigate'?await cache.match('./index.html'):null);
    if(cached&&!url.pathname.endsWith('stories.json')){event.waitUntil(network.catch(()=>{}));return cached}
    try{return await Promise.race([network,new Promise((_,no)=>setTimeout(no,8000))])}catch{return cached||Response.error()}
  })());
});
