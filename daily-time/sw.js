const CACHE_NAME="stiki-daily-time-v1";
const APP_SHELL=["./","./index.html","./styles.css?v=1","./app.js?v=1","./manifest.webmanifest","../assets/stiki-logo.svg"];
self.addEventListener("install",event=>{
  event.waitUntil(caches.open(CACHE_NAME).then(cache=>cache.addAll(APP_SHELL)).catch(error=>console.warn("Daily Time cache:",error)));
  self.skipWaiting();
});
self.addEventListener("activate",event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith("stiki-daily-time-")&&key!==CACHE_NAME).map(key=>caches.delete(key)))));
  self.clients.claim();
});
self.addEventListener("fetch",event=>{
  const request=event.request;
  const url=new URL(request.url);
  if(url.origin!==self.location.origin||request.method!=="GET")return;
  event.respondWith((async()=>{
    try{
      const response=await fetch(request);
      if(response.ok&&request.mode==="navigate"){
        const cache=await caches.open(CACHE_NAME);
        await cache.put("./",response.clone());
      }
      return response;
    }catch(error){
      const cached=await caches.match(request);
      if(cached)return cached;
      if(request.mode==="navigate")return (await caches.match("./index.html"))||new Response("Offline: resource unavailable.",{status:503});
      return new Response("Offline: resource unavailable.",{status:503});
    }
  })());
});