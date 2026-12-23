import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {randomUUID} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {buildApp} from './app.js';

test('200 concurrent requests across ten spots preserve exclusivity and retry identity',{timeout:60000},async t=>{
 assert.ok(process.env.DATABASE_URL && process.env.API_DATABASE_URL);
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:4});
 const apiPool=new pg.Pool({connectionString:process.env.API_DATABASE_URL,max:12,connectionTimeoutMillis:10000});
 const app=buildApp({pool:apiPool,verifyToken:async x=>x});
 t.after(async()=>{await app.close();await apiPool.end();await pool.end();});
 const owner=randomUUID();
 const {rows:spots}=await pool.query("INSERT INTO parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,moderation_status) SELECT $1,'Load fixture '||i,'Bengaluru','Car',5000,'approved' FROM generate_series(1,10) i RETURNING id",[owner]);
 const start=new Date(Date.now()+86400000).toISOString();
 const requests=spots.flatMap(spot=>Array.from({length:10},()=>({spotId:spot.id,actor:randomUUID(),key:randomUUID()})));
 const latencies=[];
 const send=async q=>{const begin=performance.now();const response=await app.inject({method:'POST',url:'/v1/bookings',headers:{authorization:'Bearer '+q.actor,'idempotency-key':q.key},payload:{spotId:q.spotId,start,hours:1}});latencies.push(performance.now()-begin);return response;};
 const begin=performance.now();
 const results=await Promise.all(requests.flatMap(q=>[send(q),send(q)]));
 assert.equal(results.length,200);
 assert.equal(results.filter(r=>r.statusCode===201).length,20);
 assert.equal(results.filter(r=>r.statusCode===409).length,180);
 for(let i=0;i<results.length;i+=2){assert.equal(results[i].statusCode,results[i+1].statusCode);if(results[i].statusCode===201)assert.equal(results[i].json().id,results[i+1].json().id);}
 const {rows}=await pool.query("SELECT spot_id,count(*)::int AS n FROM bookings WHERE spot_id=ANY($1::uuid[]) AND status='reserved' GROUP BY spot_id",[spots.map(s=>s.id)]);
 assert.equal(rows.length,10);assert.ok(rows.every(r=>r.n===1));
 latencies.sort((a,b)=>a-b);
 t.diagnostic(JSON.stringify({requests:200,elapsedMs:Math.round(performance.now()-begin),p95Ms:Math.round(latencies[Math.ceil(latencies.length*.95)-1]),successfulResponses:20,conflicts:180,storedReservations:10}));
});
