import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {randomUUID} from 'node:crypto';
import {buildApp} from './app.js';

test('HTTP discovery, hold, confirmation, cancellation and rebooking',{timeout:30000},async t=>{
 assert.ok(process.env.DATABASE_URL&&process.env.API_DATABASE_URL);
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
 const apiPool=new pg.Pool({connectionString:process.env.API_DATABASE_URL});
 const app=buildApp({pool:apiPool,verifyToken:async token=>token});
 t.after(async()=>{await app.close();await apiPool.end();await pool.end();});
 const base=await app.listen({host:'127.0.0.1',port:0});
 const owner=randomUUID(),driver=randomUUID(),other=randomUUID();
 const {rows:[spot]}=await pool.query("INSERT INTO parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,moderation_status) VALUES($1,'HTTP fixture','Bengaluru','Car',5000,'approved') RETURNING id",[owner]);
 const start=new Date(Date.now()+86400000).toISOString();
 const call=async(path,actor,method='GET',body,key)=>{
  const headers={authorization:'Bearer '+actor};
  if(body)headers['content-type']='application/json';
  if(key)headers['idempotency-key']=key;
  const response=await fetch(base+path,{method,headers,body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(10000)});
  return {status:response.status,data:await response.json()};
 };
 const search=()=>call('/v1/spots?start='+encodeURIComponent(start)+'&hours=1',driver);
 const payload={spotId:spot.id,start,hours:1},key=randomUUID();
 assert.ok((await search()).data.spots.some(s=>s.id===spot.id));
 const hold=await call('/v1/holds',driver,'POST',payload,key);
 assert.equal(hold.status,201);const id=hold.data.id;
 assert.equal((await call('/v1/holds',driver,'POST',payload,key)).data.id,id);
 assert.equal((await call('/v1/bookings',other,'POST',payload,randomUUID())).status,409);
 assert.equal((await call('/v1/holds/'+id+'/confirm',other,'POST')).status,409);
 assert.equal((await call('/v1/holds/'+id+'/confirm',driver,'POST')).status,200);
 assert.equal((await call('/v1/bookings',other)).data.bookings.some(b=>b.id===id),false);
 assert.equal((await call('/v1/bookings/'+id+'/cancel',driver,'POST')).status,200);
 assert.ok((await search()).data.spots.some(s=>s.id===spot.id));
 assert.equal((await call('/v1/bookings',other,'POST',payload,randomUUID())).status,201);
 const {rows:[count]}=await pool.query("SELECT count(*)::int AS n FROM bookings WHERE spot_id=$1 AND status='reserved'",[spot.id]);
 assert.equal(count.n,1);
});
