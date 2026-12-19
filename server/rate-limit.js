export function createLimiter({limit,windowMs=60000,maxKeys=10000,now=()=>performance.now()}){
 if(!Number.isSafeInteger(limit)||limit<1||!Number.isSafeInteger(windowMs)||windowMs<1||!Number.isSafeInteger(maxKeys)||maxKeys<1)throw new Error('Invalid limiter configuration');
 const entries=new Map();let nextSweep=0;
 return key=>{
  const t=now();
  if(t>=nextSweep){for(const [k,v] of entries)if(v.until<=t)entries.delete(k);nextSweep=t+windowMs;}
  let e=entries.get(key);
  if(e&&e.until<=t){entries.delete(key);e=undefined;}
  if(!e){if(entries.size>=maxKeys)return {allowed:false,retryAfter:Math.max(1,Math.ceil(windowMs/1000))};e={count:0,until:t+windowMs};entries.set(key,e);}
  if(e.count>=limit)return {allowed:false,retryAfter:Math.max(1,Math.ceil((e.until-t)/1000))};
  e.count++;return {allowed:true};
 };
}
