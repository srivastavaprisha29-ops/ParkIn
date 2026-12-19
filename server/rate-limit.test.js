import test from 'node:test';
import assert from 'node:assert/strict';
import {createLimiter} from './rate-limit.js';
import {buildApp} from './app.js';
test('bounded limiter resets and does not evict active keys',()=>{
 let t=0;const take=createLimiter({limit:2,windowMs:1000,maxKeys:2,now:()=>t});
 assert.equal(take('a').allowed,true);assert.equal(take('a').allowed,true);
 assert.deepEqual(take('a'),{allowed:false,retryAfter:1});
 assert.equal(take('b').allowed,true);assert.equal(take('c').allowed,false);
 t=1000;assert.equal(take('c').allowed,true);assert.equal(take('a').allowed,true);
});
test('API rate limits reject before database access and isolate actors',async t=>{
 let queries=0;const pool={query:async sql=>{queries++;return {rows:sql.includes('account_access')?[{access:{role:'driver',suspended:false}}]:[]};}};
 const app=buildApp({pool,verifyToken:async x=>x,rateLimits:{ip:{limit:5},actor:{limit:1}}});t.after(()=>app.close());
 const a='00000000-0000-4000-8000-000000000001',b='00000000-0000-4000-8000-000000000002';
 const call=actor=>app.inject({url:'/v1/bookings',headers:actor?{authorization:'Bearer '+actor}:{}});
 assert.equal((await call(a)).statusCode,200);const n=queries;
 const blocked=await call(a);assert.equal(blocked.statusCode,429);assert.equal(blocked.headers['retry-after'],'60');assert.equal(queries,n);
 assert.equal((await call(b)).statusCode,200);
 assert.equal((await call()).statusCode,401);assert.equal((await call()).statusCode,401);
 assert.equal((await call()).statusCode,429);
 assert.equal((await app.inject({url:'/health'})).statusCode,200);
});
