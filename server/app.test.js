import {test} from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {randomUUID} from 'node:crypto';
import {buildApp} from './app.js';
const A='00000000-0000-4000-8000-000000000001', B='00000000-0000-4000-8000-000000000002';
const headers=actor=>({authorization:'Bearer '+actor});
test('auth rejects missing token and client supplied actor',async t=>{
 const app=buildApp({pool:{query(){throw new Error('unexpected query');}},verifyToken:async x=>x});
 t.after(()=>app.close());
 assert.equal((await app.inject('/v1/bookings')).statusCode,401);
 assert.equal((await app.inject({method:'POST',url:'/v1/bookings',headers:headers(A),payload:{spotId:A,start:new Date(Date.now()+86400000).toISOString(),hours:1,driverId:B}})).statusCode,400);
});
test('real PostgreSQL concurrent booking, isolation and cancellation',async t=>{
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:12});
 assert.ok(process.env.API_DATABASE_URL,'Restricted API database URL required');
 const apiPool=new pg.Pool({connectionString:process.env.API_DATABASE_URL,max:12});
 const app=buildApp({pool:apiPool,verifyToken:async x=>x});
 t.after(async()=>{await app.close();await apiPool.end();await pool.end();});
 for(const sql of ['SELECT * FROM bookings','DELETE FROM bookings','UPDATE parking_spots SET active=false','SELECT * FROM booking_requests','CREATE TABLE public.forbidden(id int)','SELECT reserve_spot(NULL,NULL,NULL,NULL)']) {
   await assert.rejects(apiPool.query(sql),{code:'42501'});
 }
 const {rows:[spot]}=await pool.query("INSERT INTO parking_spots(owner_id,name,area,vehicle,hourly_rate_paise) VALUES($1,'CI fixture','Bengaluru','Car',5000) RETURNING id",[A]);
 const start=new Date(Date.now()+86400000).toISOString();
 const available=await app.inject({url:'/v1/spots?start='+encodeURIComponent(start)+'&hours=2',headers:headers(A)});
 assert.equal(available.statusCode,200);
 assert.ok(available.json().spots.some(s=>s.id===spot.id));
 const book=(actor,key=randomUUID(),hours=2)=>app.inject({method:'POST',url:'/v1/bookings',headers:{...headers(actor),'idempotency-key':key},payload:{spotId:spot.id,start,hours}});
 const results=await Promise.all(Array.from({length:10},(_,i)=>book(i%2?A:B)));
 assert.equal(results.filter(r=>r.statusCode===201).length,1);
 assert.equal(results.filter(r=>r.statusCode===409).length,9);
 const winner=results.find(r=>r.statusCode===201).json();
 assert.equal(winner.total_paise,10000);
 const loser=winner.driver_id===A?B:A;
 const list=await app.inject({url:'/v1/bookings',headers:headers(loser)});
 assert.equal(list.json().bookings.some(b=>b.id===winner.id),false);
 const cancel=actor=>app.inject({method:'POST',url:'/v1/bookings/'+winner.id+'/cancel',headers:headers(actor)});
 assert.equal((await cancel(loser)).statusCode,409);
 assert.equal((await cancel(winner.driver_id)).statusCode,200);
 const key=randomUUID();
 const retries=await Promise.all(Array.from({length:10},()=>book(loser,key)));
 assert.ok(retries.every(r=>r.statusCode===201));
 assert.equal(new Set(retries.map(r=>r.json().id)).size,1);
 assert.equal((await book(loser,key,1)).statusCode,409);
 const count=await pool.query('SELECT count(*)::int AS n FROM bookings WHERE spot_id=$1 AND status=$2',[spot.id,'reserved']);
 assert.equal(count.rows[0].n,1);
});
