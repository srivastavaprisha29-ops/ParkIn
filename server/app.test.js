import {PNG} from 'pngjs';
import jsQR from 'jsqr';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {randomUUID} from 'node:crypto';
import {buildApp} from './app.js';
const A='00000000-0000-4000-8000-000000000001', B='00000000-0000-4000-8000-000000000002';
const headers=actor=>({authorization:'Bearer '+actor});
test('seed approved owner fixtures',async()=>{const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});try{await pool.query("INSERT INTO account_roles(actor_id,role) VALUES($1,'owner'),($2,'owner') ON CONFLICT(actor_id) DO NOTHING",[A,B]);}finally{await pool.end();}});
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
 const {rows:[spot]}=await pool.query("INSERT INTO parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,moderation_status) VALUES($1,'CI fixture','Bengaluru','Car',5000 ,'approved') RETURNING id",[A]);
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
 const id=retries[0].json().id;
 const extend=(actor,hours,key=randomUUID())=>app.inject({method:'POST',url:'/v1/bookings/'+id+'/extend',headers:{...headers(actor),'idempotency-key':key},payload:{hours}});
 assert.equal((await extend(winner.driver_id,1)).statusCode,409);
 const extensionKey=randomUUID();
 const extensions=await Promise.all(Array.from({length:10},()=>extend(loser,1,extensionKey)));
 assert.ok(extensions.every(x=>x.statusCode===200));
 assert.ok(extensions.every(x=>x.json().total_paise===15000));
 assert.equal((await extend(loser,2,extensionKey)).statusCode,409);
 const extension=extensions[0];
 assert.equal(extension.statusCode,200);
 assert.equal(extension.json().total_paise,15000);
 assert.equal((await extend(loser,2)).statusCode,409);
 const history=await app.inject({url:'/v1/bookings',headers:headers(loser)});
 assert.equal(history.json().bookings.find(b=>b.id===id).lifecycle,'upcoming');
});

test('holds exclude competing reservations, expire and confirm only for owner',async t=>{
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
 const apiPool=new pg.Pool({connectionString:process.env.API_DATABASE_URL});
 const app=buildApp({pool:apiPool,verifyToken:async x=>x});
 t.after(async()=>{await app.close();await apiPool.end();await pool.end();});
 const {rows:[spot]}=await pool.query("INSERT INTO parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,moderation_status) VALUES($1,'Hold fixture','Bengaluru','Car',5000 ,'approved') RETURNING id",[A]);
 const start=new Date(Date.now()+86400000).toISOString();
 const request=(url,actor,key=randomUUID())=>app.inject({method:'POST',url,headers:{...headers(actor),'idempotency-key':key},payload:{spotId:spot.id,start,hours:1}});
 const key=randomUUID();
 const hold=await request('/v1/holds',A,key);
 assert.equal(hold.statusCode,201);
 assert.ok(hold.json().hold_expires_at);
 assert.equal((await request('/v1/holds',A,key)).json().id,hold.json().id);
 assert.equal((await request('/v1/bookings',B)).statusCode,409);
 const confirm=(id,actor)=>app.inject({method:'POST',url:'/v1/holds/'+id+'/confirm',headers:headers(actor)});
 assert.equal((await confirm(hold.json().id,B)).statusCode,409);
 await pool.query("UPDATE bookings SET hold_expires_at=now()-interval '1 second' WHERE id=$1",[hold.json().id]);
 assert.equal((await confirm(hold.json().id,A)).statusCode,409);
 const next=await request('/v1/holds',B);
 assert.equal(next.statusCode,201);
 const confirmed=await confirm(next.json().id,B);
 assert.equal(confirmed.statusCode,200);
 assert.equal(confirmed.json().hold_expires_at,null);
 const retries=await Promise.all(Array.from({length:10},()=>confirm(next.json().id,B)));
 assert.ok(retries.every(x=>x.statusCode===200&&x.json().id===next.json().id));
 const otherStart=new Date(Date.parse(start)+7200000).toISOString();
 const direct=await app.inject({method:'POST',url:'/v1/bookings',headers:{...headers(A),'idempotency-key':key},payload:{spotId:spot.id,start:otherStart,hours:1}});
 assert.equal(direct.statusCode,201);
 assert.notEqual(direct.json().id,hold.json().id);
 assert.equal(direct.json().hold_expires_at,null);
 await assert.rejects(apiPool.query('SELECT * FROM hold_requests'),{code:'42501'});
});

test('owner attendance decisions are exclusive and retry safe',async t=>{
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
 const apiPool=new pg.Pool({connectionString:process.env.API_DATABASE_URL});
 const app=buildApp({pool:apiPool,verifyToken:async x=>x});
 t.after(async()=>{await app.close();await apiPool.end();await pool.end();});
 const {rows:[spot]}=await pool.query("INSERT INTO parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,moderation_status) VALUES($1,'Attendance fixture','Bengaluru','Car',5000 ,'approved') RETURNING id",[A]);
 const {rows:[b]}=await pool.query("INSERT INTO bookings(spot_id,driver_id,starts_at,ends_at,total_paise) VALUES($1,$2,now()-interval '20 minutes',now()+interval '40 minutes',5000) RETURNING id",[spot.id,B]);
 const record=(actor,decision)=>app.inject({method:'POST',url:'/v1/operator/bookings/'+b.id+'/attendance',headers:headers(actor),payload:{decision}});
 assert.equal((await record(B,'no_show')).statusCode,409);
 const results=await Promise.all([record(A,'checked_in'),record(A,'no_show')]);
 assert.equal(results.filter(x=>x.statusCode===200).length,1);
 assert.equal(results.filter(x=>x.statusCode===409).length,1);
 const event=results.find(x=>x.statusCode===200).json();
 assert.equal((await record(A,event.decision)).statusCode,200);
 const stored=await pool.query('SELECT status FROM bookings WHERE id=$1',[b.id]);
 assert.equal(stored.rows[0].status,event.decision==='no_show'?'cancelled':'reserved');
 await assert.rejects(apiPool.query('SELECT * FROM attendance_events'),{code:'42501'});
});

test('parking passes rotate and redeem only once by owner',async t=>{
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
 const apiPool=new pg.Pool({connectionString:process.env.API_DATABASE_URL});
 const app=buildApp({pool:apiPool,verifyToken:async x=>x});
 t.after(async()=>{await app.close();await apiPool.end();await pool.end();});
 const {rows:[spot]}=await pool.query("INSERT INTO parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,moderation_status) VALUES($1,'Pass fixture','Bengaluru','Car',5000 ,'approved') RETURNING id",[A]);
 const {rows:[b]}=await pool.query("INSERT INTO bookings(spot_id,driver_id,starts_at,ends_at,total_paise) VALUES($1,$2,now()-interval '1 minute',now()+interval '59 minutes',5000) RETURNING id",[spot.id,B]);
 const issue=actor=>app.inject({method:'POST',url:'/v1/bookings/'+b.id+'/pass',headers:headers(actor)});
 assert.equal((await issue(A)).statusCode,409);
 const first=await issue(B), second=await issue(B);
 assert.equal(first.statusCode,200); assert.equal(second.statusCode,200);
 const redeem=(actor,token)=>app.inject({method:'POST',url:'/v1/operator/pass/redeem',headers:headers(actor),payload:{token}});
 assert.equal((await redeem(A,first.json().token)).statusCode,409);
 assert.equal((await redeem(B,second.json().token)).statusCode,409);
 const revoke=actor=>app.inject({method:'DELETE',url:'/v1/bookings/'+b.id+'/pass',headers:headers(actor)});
 assert.equal((await revoke(A)).statusCode,409);
 assert.equal((await revoke(B)).statusCode,200);
 assert.equal((await revoke(B)).statusCode,200);
 assert.equal((await redeem(A,second.json().token)).statusCode,409);
 const expired=await issue(B);
 await pool.query("UPDATE parking_passes SET expires_at=now()-interval '1 second' WHERE booking_id=$1",[b.id]);
 assert.equal((await redeem(A,expired.json().token)).statusCode,409);
 const fresh=await issue(B);
 assert.equal(fresh.headers['cache-control'],'no-store');
 const png=PNG.sync.read(Buffer.from(fresh.json().qr.split(',')[1],'base64'));
 assert.equal(jsQR(new Uint8ClampedArray(png.data),png.width,png.height)?.data,fresh.json().token);
 const results=await Promise.all(Array.from({length:10},()=>redeem(A,fresh.json().token)));
 assert.equal(results.filter(x=>x.statusCode===200).length,1);
 assert.equal(results.filter(x=>x.statusCode===409).length,9);
 assert.equal((await issue(B)).statusCode,409);
 await assert.rejects(apiPool.query('SELECT * FROM parking_passes'),{code:'42501'});
});

test('checkout requires owner and check-in, and concurrent retries preserve history',async t=>{
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
 const apiPool=new pg.Pool({connectionString:process.env.API_DATABASE_URL});
 const app=buildApp({pool:apiPool,verifyToken:async x=>x});
 t.after(async()=>{await app.close();await apiPool.end();await pool.end();});
 const {rows:[spot]}=await pool.query("INSERT INTO parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,moderation_status) VALUES($1,'Checkout fixture','Bengaluru','Car',5000 ,'approved') RETURNING id",[A]);
 const {rows:[b]}=await pool.query("INSERT INTO bookings(spot_id,driver_id,starts_at,ends_at,total_paise) VALUES($1,$2,now()-interval '20 minutes',now()+interval '40 minutes',5000) RETURNING id",[spot.id,B]);
 const checkout=actor=>app.inject({method:'POST',url:'/v1/operator/bookings/'+b.id+'/checkout',headers:headers(actor)});
 assert.equal((await checkout(A)).statusCode,409);
 await pool.query("SELECT record_attendance($1,$2,'checked_in')",[b.id,A]);
 assert.equal((await checkout(B)).statusCode,409);
 const results=await Promise.all(Array.from({length:10},()=>checkout(A)));
 assert.ok(results.every(x=>x.statusCode===200));
 assert.equal(new Set(results.map(x=>x.json().checked_out_at)).size,1);
 const history=actor=>app.inject({url:'/v1/visits',headers:headers(actor)});
 assert.ok((await history(B)).json().visits.some(x=>x.booking_id===b.id));
 assert.ok(!(await history(A)).json().visits.some(x=>x.booking_id===b.id));
 await assert.rejects(apiPool.query('SELECT * FROM checkout_events'),{code:'42501'});
});

test('pass view is served with restricted content policy',async t=>{
 const app=buildApp({pool:{},verifyToken:async x=>x});
 t.after(()=>app.close());
 const page=await app.inject({url:'/pass'});
 assert.equal(page.statusCode,200);
 assert.equal(page.headers['cache-control'],'no-store');
 assert.match(page.headers['content-security-policy'],/frame-ancestors 'none'/);
 assert.match(page.body,/Digital parking pass/);
 assert.equal((await app.inject({url:'/pass-view.js'})).statusCode,200);
});

test('owner inventory is isolated and new listings start inactive',async t=>{
 const apiPool=new pg.Pool({connectionString:process.env.API_DATABASE_URL});
 const app=buildApp({pool:apiPool,verifyToken:async x=>x});
 t.after(async()=>{await app.close();await apiPool.end();});
 const created=await app.inject({method:'POST',url:'/v1/owner/spots',headers:headers(A),payload:{name:'Owner fixture',area:'Bengaluru',vehicle:'Car',hourlyRatePaise:5000}});
 assert.equal(created.statusCode,201);
 const spot=created.json();assert.equal(spot.active,false);assert.equal(spot.owner_id,A);
 const update=actor=>app.inject({method:'PUT',url:'/v1/owner/spots/'+spot.id,headers:headers(actor),payload:{hourlyRatePaise:6000,active:true}});
 assert.equal((await update(B)).statusCode,409);
 assert.equal((await update(A)).json().hourly_rate_paise,6000);
 const list=actor=>app.inject({url:'/v1/owner/spots',headers:headers(actor)});
 assert.ok((await list(A)).json().spots.some(s=>s.id===spot.id));
 assert.ok(!(await list(B)).json().spots.some(s=>s.id===spot.id));
 assert.equal((await app.inject({url:'/v1/owner/spots'})).statusCode,401);
});

test('facility capacity and hours are owner scoped',async t=>{
 const apiPool=new pg.Pool({connectionString:process.env.API_DATABASE_URL});
 const app=buildApp({pool:apiPool,verifyToken:async x=>x});
 t.after(async()=>{await app.close();await apiPool.end();});
 const call=(actor,method,url,payload)=>app.inject({method,url,headers:headers(actor),...(payload?{payload}:{})});
 const facility=await call(A,'POST','/v1/owner/facilities',{name:'Facility fixture',address:'Bengaluru demo address',amenities:['covered','ev']});
 assert.equal(facility.statusCode,201);
 const id=facility.json().id;
 const spot=await call(A,'POST','/v1/owner/spots',{name:'Facility bay',area:'Bengaluru',vehicle:'Car',hourlyRatePaise:5000});
 assert.equal(spot.statusCode,201);
 const assign='/v1/owner/spots/'+spot.json().id+'/facility';
 assert.equal((await call(B,'PUT',assign,{facilityId:id})).statusCode,409);
 assert.equal((await call(A,'PUT',assign,{facilityId:id})).statusCode,200);
 const hours='/v1/owner/facilities/'+id+'/hours';
 assert.equal((await call(B,'PUT',hours,{weekday:1,opensMinute:480,closesMinute:1200})).statusCode,409);
 assert.equal((await call(A,'PUT',hours,{weekday:1,opensMinute:1200,closesMinute:480})).statusCode,400);
 assert.equal((await call(A,'PUT',hours,{weekday:1,opensMinute:480,closesMinute:1200})).statusCode,200);
 const list=(await call(A,'GET','/v1/owner/facilities')).json().facilities.find(f=>f.id===id);
 assert.equal(Number(list.capacity),1);assert.equal(list.hours[0].opens_minute,480);
 assert.ok(!(await call(B,'GET','/v1/owner/facilities')).json().facilities.some(f=>f.id===id));
 await assert.rejects(apiPool.query('SELECT * FROM facilities'),{code:'42501'});
});

test('facility schedule blocks discovery and reservations outside IST hours',async t=>{
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
 const apiPool=new pg.Pool({connectionString:process.env.API_DATABASE_URL});
 const app=buildApp({pool:apiPool,verifyToken:async x=>x});
 t.after(async()=>{await app.close();await apiPool.end();await pool.end();});
 const {rows:[f]}=await pool.query("INSERT INTO facilities(owner_id,name,address,moderation_status) VALUES($1,'Schedule fixture','Demo address' ,'approved') RETURNING id",[A]);
 const {rows:[s]}=await pool.query("INSERT INTO parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,facility_id,moderation_status) VALUES($1,'Schedule bay','Bengaluru','Car',5000,$2 ,'approved') RETURNING id",[A,f.id]);
 const {rows:[d]}=await pool.query("SELECT ((date_trunc('day',now() AT TIME ZONE 'Asia/Kolkata')+interval '2 days 8 hours') AT TIME ZONE 'Asia/Kolkata') AS start");
 const start=new Date(d.start), early=new Date(start.getTime()-3600000);
 await pool.query("INSERT INTO facility_hours SELECT $1,extract(isodow FROM $2::timestamptz AT TIME ZONE 'Asia/Kolkata'),480,600",[f.id,start]);
 const available=async at=>(await app.inject({url:'/v1/spots?start='+encodeURIComponent(at.toISOString())+'&hours=1',headers:headers(B)})).json().spots.some(x=>x.id===s.id);
 assert.equal(await available(early),false);assert.equal(await available(start),true);
 const reserve=at=>app.inject({method:'POST',url:'/v1/bookings',headers:{...headers(B),'idempotency-key':randomUUID()},payload:{spotId:s.id,start:at.toISOString(),hours:1}});
 assert.equal((await reserve(early)).statusCode,409);
 assert.equal((await reserve(start)).statusCode,201);
});

test('closures and schedule changes protect existing reservations',async t=>{
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
 const apiPool=new pg.Pool({connectionString:process.env.API_DATABASE_URL});
 const app=buildApp({pool:apiPool,verifyToken:async x=>x});
 t.after(async()=>{await app.close();await apiPool.end();await pool.end();});
 const {rows:[f]}=await pool.query("INSERT INTO facilities(owner_id,name,address,moderation_status) VALUES($1,'Closure fixture','Demo address' ,'approved') RETURNING id",[A]);
 const {rows:[s]}=await pool.query("INSERT INTO parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,facility_id,moderation_status) VALUES($1,'Closure bay','Bengaluru','Car',5000,$2 ,'approved') RETURNING id",[A,f.id]);
 const {rows:[d]}=await pool.query("SELECT ((date_trunc('day',now() AT TIME ZONE 'Asia/Kolkata')+interval '3 days 8 hours') AT TIME ZONE 'Asia/Kolkata') AS start");
 const start=new Date(d.start), at=h=>new Date(start.getTime()+h*3600000).toISOString();
 const day=Number((await pool.query("SELECT extract(isodow FROM $1::timestamptz AT TIME ZONE 'Asia/Kolkata') AS day",[start])).rows[0].day);
 await pool.query("INSERT INTO facility_hours VALUES($1,$2,480,1200)",[f.id,day]);
 const reserve=h=>app.inject({method:'POST',url:'/v1/bookings',headers:{...headers(B),'idempotency-key':randomUUID()},payload:{spotId:s.id,start:at(h),hours:1}});
 const close=(actor,h)=>app.inject({method:'POST',url:'/v1/owner/facilities/'+f.id+'/closures',headers:headers(actor),payload:{start:at(h),end:at(h+1),reason:'Maintenance'}});
 assert.equal((await reserve(0)).statusCode,201);
 assert.equal((await close(A,0)).statusCode,409);
 assert.equal((await close(B,2)).statusCode,409);
 assert.equal((await close(A,2)).statusCode,201);
 assert.equal((await reserve(2)).statusCode,409);
 const edit=await app.inject({method:'PUT',url:'/v1/owner/facilities/'+f.id+'/hours',headers:headers(A),payload:{weekday:day,opensMinute:540,closesMinute:1200}});
 assert.equal(edit.statusCode,409);
 const race=await Promise.all([reserve(4),close(A,4)]);
 assert.deepEqual(race.map(x=>x.statusCode).sort(),[201,409]);
});

test('closure removal and reassignment preserve ownership and reservations',async t=>{
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
 const apiPool=new pg.Pool({connectionString:process.env.API_DATABASE_URL});
 const app=buildApp({pool:apiPool,verifyToken:async x=>x});
 t.after(async()=>{await app.close();await apiPool.end();await pool.end();});
 const {rows:[f,g]}=await pool.query("INSERT INTO facilities(owner_id,name,address,moderation_status) VALUES($1,'Closure management A','Demo','approved'),($1,'Closure management B','Demo' ,'approved') RETURNING id",[A]);
 const {rows:[s]}=await pool.query("INSERT INTO parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,facility_id,moderation_status) VALUES($1,'Managed bay','Bengaluru','Car',5000,$2 ,'approved') RETURNING id",[A,f.id]);
 const {rows:[d]}=await pool.query("SELECT ((date_trunc('day',now() AT TIME ZONE 'Asia/Kolkata')+interval '4 days 8 hours') AT TIME ZONE 'Asia/Kolkata') AS start");
 const start=new Date(d.start), at=h=>new Date(start.getTime()+h*3600000).toISOString();
 const day=Number((await pool.query("SELECT extract(isodow FROM $1::timestamptz AT TIME ZONE 'Asia/Kolkata') AS day",[start])).rows[0].day);
 await pool.query("INSERT INTO facility_hours VALUES($1,$2,480,1200)",[f.id,day]);
 const base='/v1/owner/facilities/'+f.id;
 const call=(actor,method,url,payload)=>app.inject({method,url,headers:headers(actor),...(payload?{payload}:{})});
 const closure=await call(A,'POST',base+'/closures',{start:at(2),end:at(3),reason:'Maintenance'});
 assert.equal(closure.statusCode,201);
 const url=base+'/closures/'+closure.json().id;
 assert.equal((await call(B,'GET',base+'/closures')).json().closures.length,0);
 assert.equal((await call(A,'GET',base+'/closures')).json().closures.length,1);
 assert.equal((await call(B,'DELETE',url)).statusCode,409);
 assert.equal((await call(A,'DELETE',url)).statusCode,200);
 assert.equal((await call(A,'GET',base+'/closures')).json().closures.length,0);
 const booking=await app.inject({method:'POST',url:'/v1/bookings',headers:{...headers(B),'idempotency-key':randomUUID()},payload:{spotId:s.id,start:at(2),hours:1}});
 assert.equal(booking.statusCode,201);
 assert.equal((await call(A,'DELETE',base+'/hours/'+day)).statusCode,409);
 assert.equal((await call(A,'PUT','/v1/owner/spots/'+s.id+'/facility',{facilityId:g.id})).statusCode,409);
 assert.equal((await call(B,'DELETE',base+'/hours/'+day)).statusCode,409);
 assert.equal((await call(B,'POST','/v1/bookings/'+booking.json().id+'/cancel')).statusCode,200);
 assert.equal((await call(A,'DELETE',base+'/hours/'+day)).statusCode,200);
 assert.equal((await call(A,'PUT','/v1/owner/spots/'+s.id+'/facility',{facilityId:g.id})).statusCode,200);
});

test('owner reservations are scoped, paginated and omit driver identity',async t=>{
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
 const apiPool=new pg.Pool({connectionString:process.env.API_DATABASE_URL});
 const app=buildApp({pool:apiPool,verifyToken:async x=>x});
 t.after(async()=>{await app.close();await apiPool.end();await pool.end();});
 const {rows:[s]}=await pool.query("INSERT INTO parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,moderation_status) VALUES($1,'Owner history fixture','Bengaluru','Car',5000 ,'approved') RETURNING id",[A]);
 const start=new Date(Date.now()+86400000), end=new Date(start.getTime()+3600000);
 const {rows:[b]}=await pool.query("INSERT INTO bookings(spot_id,driver_id,starts_at,ends_at,total_paise) VALUES($1,$2,$3,$4,5000) RETURNING id",[s.id,B,start,end]);
 const q=new URLSearchParams({from:new Date(start.getTime()-3600000).toISOString(),to:new Date(end.getTime()+3600000).toISOString(),spotId:s.id,status:'upcoming',limit:'1'});
 const url='/v1/owner/reservations?'+q;
 const own=await app.inject({url,headers:headers(A)});
 assert.equal(own.statusCode,200);
 const row=own.json().reservations[0];
 assert.equal(row.booking_id,b.id);assert.equal(row.total_paise,5000);
 assert.ok(!('driver_id' in row));assert.ok(!('token' in row));
 assert.equal((await app.inject({url,headers:headers(B)})).json().reservations.length,0);
 assert.equal((await app.inject({url:url+'&offset=1',headers:headers(A)})).json().reservations.length,0);
 assert.equal((await app.inject({url})).statusCode,401);
 assert.equal((await app.inject({url:'/v1/owner/reservations?from='+encodeURIComponent(end.toISOString())+'&to='+encodeURIComponent(start.toISOString()),headers:headers(A)})).statusCode,400);
});

test('operator console is served with no-store and external script',async t=>{
 const app=buildApp({pool:{},verifyToken:async()=>null});
 t.after(()=>app.close());
 const page=await app.inject({url:'/operator'});
 assert.equal(page.statusCode,200);
 assert.equal(page.headers['cache-control'],'no-store');
 assert.ok(page.headers['content-security-policy'].includes("frame-ancestors 'none'"));
 assert.ok(page.body.includes('ParkIn operator console'));
 const script=await app.inject({url:'/operator-view.js'});
 assert.equal(script.statusCode,200);
 assert.equal(script.headers['cache-control'],'no-store');
 assert.doesNotThrow(()=>new Function(script.body));
 assert.equal((await app.inject({method:'POST',url:'/v1/operator/pass/redeem',payload:{token:'a'.repeat(43)}})).statusCode,401);
});

test('occupancy separates reserved capacity and recorded attendance and isolates owners',async t=>{
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
 const apiPool=new pg.Pool({connectionString:process.env.API_DATABASE_URL});
 const app=buildApp({pool:apiPool,verifyToken:async x=>x});
 t.after(async()=>{await app.close();await apiPool.end();await pool.end();});
 const {rows:[f]}=await pool.query("INSERT INTO facilities(owner_id,name,address,moderation_status) VALUES($1,'Occupancy fixture','Demo' ,'approved') RETURNING id",[A]);
 await pool.query("INSERT INTO facility_hours SELECT $1,d,0,1440 FROM generate_series(1,7) d",[f.id]);
 const {rows:[s]}=await pool.query("INSERT INTO parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,facility_id,moderation_status) VALUES($1,'Occupancy bay','Bengaluru','Car',5000,$2 ,'approved') RETURNING id",[A,f.id]);
 const start=new Date(Date.now()-60000),end=new Date(start.getTime()+3600000);
 const {rows:[b]}=await pool.query("INSERT INTO bookings(spot_id,driver_id,starts_at,ends_at,total_paise) VALUES($1,$2,$3,$4,5000) RETURNING id",[s.id,B,start,end]);
 const url='/v1/owner/occupancy?'+new URLSearchParams({facilityId:f.id,from:start.toISOString(),to:end.toISOString()});
 const get=async actor=>(await app.inject({url,headers:headers(actor)})).json();
 let a=await get(A);
 assert.equal(a.current.active_capacity,1);assert.equal(a.current.reserved_now,1);assert.equal(a.current.recorded_occupied_now,0);assert.equal(a.current.available_now,0);
 await pool.query("SELECT public.record_attendance($1,$2,'checked_in')",[b.id,A]);
 a=await get(A);assert.equal(a.current.recorded_occupied_now,1);
 await pool.query("SELECT public.checkout_booking($1,$2)",[b.id,A]);
 a=await get(A);assert.equal(a.current.recorded_occupied_now,0);assert.equal(a.period.completed_visits,1);
 assert.equal((await get(B)).current.active_capacity,0);
 assert.equal((await app.inject({url})).statusCode,401);
});

test('booking value excludes holds and cancelled bookings and never claims settlement',async t=>{
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
 const apiPool=new pg.Pool({connectionString:process.env.API_DATABASE_URL});
 const app=buildApp({pool:apiPool,verifyToken:async x=>x});
 t.after(async()=>{await app.close();await apiPool.end();await pool.end();});
 const {rows:[f]}=await pool.query("INSERT INTO facilities(owner_id,name,address,moderation_status) VALUES($1,'Value fixture','Demo' ,'approved') RETURNING id",[A]);
 await pool.query("INSERT INTO facility_hours SELECT $1,d,0,1440 FROM generate_series(1,7) d",[f.id]);
 const {rows:[s]}=await pool.query("INSERT INTO parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,facility_id,moderation_status) VALUES($1,'Value bay','Bengaluru','Car',5000,$2 ,'approved') RETURNING id",[A,f.id]);
 const {rows:[d]}=await pool.query("SELECT ((date_trunc('day',now() AT TIME ZONE 'Asia/Kolkata')+interval '5 days 8 hours') AT TIME ZONE 'Asia/Kolkata') AS start");
 const at=h=>new Date(new Date(d.start).getTime()+h*3600000).toISOString();
 const reserve=(h,hold=false)=>app.inject({method:'POST',url:hold?'/v1/holds':'/v1/bookings',headers:{...headers(B),'idempotency-key':randomUUID()},payload:{spotId:s.id,start:at(h),hours:1}});
 assert.equal((await reserve(0)).statusCode,201);
 const cancelled=await reserve(1);assert.equal(cancelled.statusCode,201);
 assert.equal((await app.inject({method:'POST',url:'/v1/bookings/'+cancelled.json().id+'/cancel',headers:headers(B)})).statusCode,200);
 assert.equal((await reserve(2,true)).statusCode,201);
 const url='/v1/owner/booking-value?'+new URLSearchParams({facilityId:f.id,from:at(0),to:at(4)});
 const result=await app.inject({url,headers:headers(A)});assert.equal(result.statusCode,200);
 const report=result.json();assert.equal(report.summary.booking_value_paise,5000);assert.equal(report.summary.cancelled_value_paise,5000);assert.equal(report.summary.booking_count,1);assert.equal(report.summary.settled_revenue_paise,null);
 assert.equal((await app.inject({url,headers:headers(B)})).json().summary.booking_value_paise,0);
 const csv=await app.inject({url:url+'&format=csv',headers:headers(A)});assert.equal(csv.statusCode,200);assert.ok(csv.body.includes('booking_value_paise_not_payments'));assert.ok(csv.body.includes(',1,5000'));
 assert.equal((await app.inject({url})).statusCode,401);
});

test('owner dashboard delivery uses restrictive headers and valid script',async t=>{
 const app=buildApp({pool:{},verifyToken:async()=>null});t.after(()=>app.close());
 const page=await app.inject({url:'/owner'});assert.equal(page.statusCode,200);assert.equal(page.headers['cache-control'],'no-store');assert.ok(page.headers['content-security-policy'].includes("frame-ancestors 'none'"));assert.ok(page.body.includes('ParkIn owner dashboard'));
 const script=await app.inject({url:'/owner-view.js'});assert.equal(script.statusCode,200);assert.doesNotThrow(()=>new Function(script.body));
});

test('administrator registry prevents self promotion and audits account changes',async t=>{
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
 const apiPool=new pg.Pool({connectionString:process.env.API_DATABASE_URL});
 const app=buildApp({pool:apiPool,verifyToken:async x=>x});
 t.after(async()=>{await app.close();await apiPool.end();await pool.end();});
 const admin=randomUUID(),target=randomUUID();
 await pool.query("INSERT INTO account_roles(actor_id,role) VALUES($1,'admin')",[admin]);
 const url='/v1/admin/accounts/'+target;
 const change=(actor,role='owner')=>app.inject({method:'PUT',url,headers:headers(actor),payload:{role,suspended:false}});
 assert.equal((await change(target)).statusCode,403);
 assert.equal((await change(admin,'admin')).statusCode,400);
 assert.equal((await change(admin)).statusCode,200);
 assert.equal((await app.inject({url:'/v1/admin/access',headers:headers(target)})).statusCode,403);
 assert.equal((await app.inject({url:'/v1/admin/access',headers:headers(admin)})).statusCode,200);
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM admin_audit WHERE target_id=$1',[target])).rows[0].n,1);
 await assert.rejects(apiPool.query('UPDATE account_roles SET role=\'admin\''),{code:'42501'});
});

test('global account access rejects unapproved owners and suspended identities',async t=>{
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
 const apiPool=new pg.Pool({connectionString:process.env.API_DATABASE_URL});
 const app=buildApp({pool:apiPool,verifyToken:async x=>x});
 t.after(async()=>{await app.close();await apiPool.end();await pool.end();});
 const actor=randomUUID();
 const get=url=>app.inject({url,headers:headers(actor)});
 assert.equal((await get('/v1/bookings')).statusCode,200);
 assert.equal((await get('/v1/owner/spots')).statusCode,403);
 await pool.query("INSERT INTO account_roles(actor_id,role) VALUES($1,'owner')",[actor]);
 assert.equal((await get('/v1/owner/spots')).statusCode,200);
 await pool.query('UPDATE account_roles SET suspended=true WHERE actor_id=$1',[actor]);
 assert.equal((await get('/v1/bookings')).statusCode,403);
 assert.equal((await get('/v1/owner/spots')).statusCode,403);
 assert.equal((await app.inject({method:'POST',url:'/v1/operator/pass/redeem',headers:headers(actor),payload:{token:'a'.repeat(43)}})).statusCode,403);
});

test('owner applications are private and approval activates owner access',async t=>{
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL}),apiPool=new pg.Pool({connectionString:process.env.API_DATABASE_URL});
 const app=buildApp({pool:apiPool,verifyToken:async x=>x});t.after(async()=>{await app.close();await apiPool.end();await pool.end();});
 const admin=randomUUID(),actor=randomUUID(),other=randomUUID();
 await pool.query("INSERT INTO account_roles(actor_id,role) VALUES($1,'admin')",[admin]);
 const call=(who,method,url,payload)=>app.inject({method,url,headers:headers(who),...(payload?{payload}:{})});
 const submit=()=>call(actor,'POST','/v1/owner-applications',{businessName:'Test parking',description:'Demo application'});
 const a=await submit();assert.equal(a.statusCode,201);assert.equal((await submit()).statusCode,409);
 assert.equal((await call(other,'GET','/v1/owner-applications')).json().applications.length,0);
 assert.equal((await call(actor,'GET','/v1/owner/spots')).statusCode,403);
 const url='/v1/admin/owner-applications/'+a.json().id+'/review';
 assert.equal((await call(actor,'POST',url,{approve:true,reason:'Test'})).statusCode,403);
 assert.equal((await call(admin,'GET','/v1/admin/owner-applications')).statusCode,200);
 const results=await Promise.all([call(admin,'POST',url,{approve:true,reason:'Reviewed'}),call(admin,'POST',url,{approve:true,reason:'Reviewed'})]);
 assert.deepEqual(results.map(x=>x.statusCode).sort(),[200,409]);
 assert.equal((await call(actor,'GET','/v1/owner/spots')).statusCode,200);
 await assert.rejects(apiPool.query('SELECT * FROM owner_applications'),{code:'42501'});
});

test('pending and suspended listings are excluded from booking',async t=>{
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL}),apiPool=new pg.Pool({connectionString:process.env.API_DATABASE_URL});
 const app=buildApp({pool:apiPool,verifyToken:async x=>x});t.after(async()=>{await app.close();await apiPool.end();await pool.end();});
 const admin=randomUUID(),owner=randomUUID(),driver=randomUUID();
 await pool.query("INSERT INTO account_roles(actor_id,role) VALUES($1,'admin'),($2,'owner')",[admin,owner]);
 const s=(await pool.query("INSERT INTO parking_spots(owner_id,name,area,vehicle,hourly_rate_paise) VALUES($1,'Moderation test','Demo','Car',5000) RETURNING id",[owner])).rows[0];
 const start=new Date(Date.now()+86400000).toISOString();
 const book=()=>app.inject({method:'POST',url:'/v1/bookings',headers:{...headers(driver),'idempotency-key':randomUUID()},payload:{spotId:s.id,start,hours:1}});
 const moderate=(actor,status)=>app.inject({method:'PUT',url:'/v1/admin/listings/'+s.id,headers:headers(actor),payload:{kind:'spot',status,reason:'Test review'}});
 assert.equal((await book()).statusCode,409);
 assert.equal((await moderate(owner,'approved')).statusCode,403);
 assert.equal((await moderate(admin,'approved')).statusCode,200);
 assert.equal((await book()).statusCode,201);
 assert.equal((await moderate(admin,'suspended')).statusCode,200);
 assert.equal((await pool.query('SELECT public.listing_eligible($1) AS eligible',[s.id])).rows[0].eligible,false);
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM bookings WHERE spot_id=$1 AND status='reserved'",[s.id])).rows[0].n,1);
});

test('audit explorer restricts access, filters and paginates without write privileges',async t=>{
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL}),apiPool=new pg.Pool({connectionString:process.env.API_DATABASE_URL});
 const app=buildApp({pool:apiPool,verifyToken:async x=>x});t.after(async()=>{await app.close();await apiPool.end();await pool.end();});
 const admin=randomUUID(),target=randomUUID();
 await pool.query("INSERT INTO account_roles(actor_id,role) VALUES($1,'admin')",[admin]);
 for(let i=0;i<3;i++)await pool.query("INSERT INTO admin_audit(actor_id,target_id,action,details) VALUES($1,$2,'account_update','{}')",[admin,target]);
 const q=new URLSearchParams({from:new Date(Date.now()-86400000).toISOString(),to:new Date(Date.now()+86400000).toISOString(),targetId:target,action:'account_update',limit:'2'});
 const get=(actor,extra='')=>app.inject({url:'/v1/admin/audit?'+q+extra,headers:headers(actor)});
 assert.equal((await get(target)).statusCode,403);
 const first=await get(admin);assert.equal(first.statusCode,200);assert.equal(first.json().records.length,2);
 const second=await get(admin,'&before='+first.json().nextCursor);assert.equal(second.json().records.length,1);
 assert.ok(!first.json().records.some(x=>x.id===second.json().records[0].id));
 const exported=await get(admin,'&format=ndjson');assert.equal(exported.statusCode,200);assert.equal(exported.body.trim().split('\n').length,2);
 await assert.rejects(apiPool.query('DELETE FROM admin_audit'),{code:'42501'});
 await assert.rejects(apiPool.query('SELECT * FROM admin_audit'),{code:'42501'});
});

test('platform analytics is admin-only and separates booking value from payments',async t=>{
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL}),apiPool=new pg.Pool({connectionString:process.env.API_DATABASE_URL});
 const app=buildApp({pool:apiPool,verifyToken:async x=>x});t.after(async()=>{await app.close();await apiPool.end();await pool.end();});
 const admin=randomUUID(),driver=randomUUID();
 await pool.query("INSERT INTO account_roles(actor_id,role) VALUES($1,'admin')",[admin]);
 const spot=(await pool.query("INSERT INTO parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,moderation_status) VALUES($1,'Analytics fixture','Demo','Car',5000,'approved') RETURNING id",[A])).rows[0];
 const start=new Date('2099-01-01T05:00:00Z').toISOString();
 const booked=await app.inject({method:'POST',url:'/v1/bookings',headers:{...headers(driver),'idempotency-key':randomUUID()},payload:{spotId:spot.id,start,hours:2}});
 assert.equal(booked.statusCode,201);
 const url='/v1/admin/analytics?'+new URLSearchParams({from:'2099-01-01T00:00:00Z',to:'2099-01-02T00:00:00Z'});
 assert.equal((await app.inject({url,headers:headers(driver)})).statusCode,403);
 const res=await app.inject({url,headers:headers(admin)});assert.equal(res.statusCode,200);
 const data=res.json();assert.equal(data.bookings.total,1);assert.equal(data.bookings.confirmed_booking_value_paise,10000);assert.equal(data.bookings.settled_revenue_paise,null);assert.equal(data.daily[0].bookings,1);
 assert.equal((await app.inject({url:'/v1/admin/analytics?from=2099-01-02T00:00:00Z&to=2099-01-01T00:00:00Z',headers:headers(admin)})).statusCode,400);
 await assert.rejects(apiPool.query('SELECT public.admin_platform_analytics($1,$2,$3)',[driver,'2099-01-01','2099-01-02']),{code:'42501'});
});

test('support privacy, duplicate prevention and resolution',async t=>{
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL}),apiPool=new pg.Pool({connectionString:process.env.API_DATABASE_URL});
 const app=buildApp({pool:apiPool,verifyToken:async x=>x});t.after(async()=>{await app.close();await apiPool.end();await pool.end();});
 const admin=randomUUID(),driver=randomUUID(),other=randomUUID();
 await pool.query("INSERT INTO account_roles(actor_id,role) VALUES($1,'admin')",[admin]);
 const spot=(await pool.query("INSERT INTO parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,moderation_status) VALUES($1,'Support fixture','Demo','Car',5000,'approved') RETURNING id",[A])).rows[0];
 const b=await app.inject({method:'POST',url:'/v1/bookings',headers:{...headers(driver),'idempotency-key':randomUUID()},payload:{spotId:spot.id,start:new Date(Date.now()+86400000).toISOString(),hours:1}});assert.equal(b.statusCode,201);
 const call=(actor,method,url,payload)=>app.inject({method,url,headers:headers(actor),...(payload?{payload}:{})});
 const payload={bookingId:b.json().id,category:'access',message:'Cannot enter'};
 assert.equal((await call(other,'POST','/v1/support',payload)).statusCode,409);
 const created=await call(driver,'POST','/v1/support',payload);assert.equal(created.statusCode,201);
 const id=created.json().id,path='/v1/support/'+id+'/messages';
 assert.equal((await call(driver,'POST','/v1/support',payload)).statusCode,409);
 assert.equal((await call(other,'GET',path)).statusCode,409);
 assert.equal((await call(other,'GET','/v1/admin/support')).statusCode,403);
 assert.equal((await call(admin,'POST','/v1/admin/support/'+id+'/review',{message:'Resolved',status:'resolved'})).statusCode,200);
 assert.equal((await call(driver,'GET',path)).json().messages.length,2);
 assert.equal((await call(driver,'POST',path,{message:'late reply'})).statusCode,409);
 await assert.rejects(apiPool.query('SELECT * FROM support_messages'),{code:'42501'});
});

test('cancellation quote and audit are owner isolated and retry safe',async t=>{
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL}),apiPool=new pg.Pool({connectionString:process.env.API_DATABASE_URL});
 const app=buildApp({pool:apiPool,verifyToken:async x=>x});t.after(async()=>{await app.close();await apiPool.end();await pool.end();});
 const driver=randomUUID(),other=randomUUID();
 const spot=(await pool.query("INSERT INTO parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,moderation_status) VALUES($1,'Cancellation fixture','Demo','Car',5000,'approved') RETURNING id",[A])).rows[0];
 const b=await app.inject({method:'POST',url:'/v1/bookings',headers:{...headers(driver),'idempotency-key':randomUUID()},payload:{spotId:spot.id,start:new Date(Date.now()+1800000).toISOString(),hours:1}});assert.equal(b.statusCode,201);
 const id=b.json().id,path='/v1/bookings/'+id;
 assert.equal((await app.inject({url:path+'/cancellation-quote',headers:headers(other)})).statusCode,409);
 const q=await app.inject({url:path+'/cancellation-quote',headers:headers(driver)});assert.equal(q.statusCode,200);assert.equal(q.json().feePaise,1250);
 for(let i=0;i<2;i++)assert.equal((await app.inject({method:'POST',url:path+'/cancel',headers:headers(driver)})).statusCode,200);
 const a=(await pool.query('SELECT * FROM cancellation_audit WHERE booking_id=$1',[id])).rows;assert.equal(a.length,1);assert.equal(a[0].refund_quote_paise,3750);
 await assert.rejects(apiPool.query('SELECT * FROM cancellation_audit'),{code:'42501'});
});

test('geographic discovery validates coordinates and isolates facility updates',async t=>{
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL}),apiPool=new pg.Pool({connectionString:process.env.API_DATABASE_URL});
 const app=buildApp({pool:apiPool,verifyToken:async x=>x});t.after(async()=>{await app.close();await apiPool.end();await pool.end();});
 const f=(await pool.query("INSERT INTO facilities(owner_id,name,address,amenities,moderation_status) VALUES($1,'Geo fixture','Demo',ARRAY['covered'],'approved') RETURNING id",[A])).rows[0];
 const url='/v1/owner/facilities/'+f.id+'/location',payload={latitude:12.97,longitude:77.59};
 assert.equal((await app.inject({method:'PUT',url,headers:headers(B),payload})).statusCode,409);
 assert.equal((await app.inject({method:'PUT',url,headers:headers(A),payload})).statusCode,200);
 assert.equal((await app.inject({method:'PUT',url,headers:headers(A),payload:{latitude:91,longitude:0}})).statusCode,400);
 const s=(await pool.query("INSERT INTO parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,moderation_status,facility_id) VALUES($1,'Geo fixture','Demo','Car',5000,'approved',$2) RETURNING id",[A,f.id])).rows[0];
 await pool.query("INSERT INTO facility_hours(facility_id,weekday,opens_minute,closes_minute) SELECT $1,g,0,1440 FROM generate_series(1,7) g",[f.id]);
 const start=new Date(Date.now()+86400000);start.setUTCHours(5,0,0,0);
 const q=new URLSearchParams({start:start.toISOString(),hours:'1',query:'Geo fixture',latitude:'12.97',longitude:'77.59',radius:'1',amenity:'covered'});
 const res=await app.inject({url:'/v1/geo-recommendations?'+q,headers:headers(A)});assert.equal(res.statusCode,200);assert.ok(res.json().spots.some(x=>x.id===s.id&&Math.abs(x.distance_km)<0.001));
 q.set('latitude','0');q.set('longitude','0');const far=await app.inject({url:'/v1/geo-recommendations?'+q,headers:headers(A)});assert.equal(far.statusCode,200);assert.ok(!far.json().spots.some(x=>x.id===s.id));
 q.delete('longitude');assert.equal((await app.inject({url:'/v1/geo-recommendations?'+q,headers:headers(A)})).statusCode,400);
});

test('suspended owner inventory is excluded and direct booking is rejected',async t=>{
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL}),apiPool=new pg.Pool({connectionString:process.env.API_DATABASE_URL});
 const app=buildApp({pool:apiPool,verifyToken:async x=>x});t.after(async()=>{await app.close();await apiPool.end();await pool.end();});
 const owner=randomUUID(),driver=randomUUID();
 await pool.query("INSERT INTO account_roles(actor_id,role,suspended) VALUES($1,'owner',false)",[owner]);
 const spot=(await pool.query("INSERT INTO parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,moderation_status) VALUES($1,'Suspension fixture','Demo','Car',5000,'approved') RETURNING id",[owner])).rows[0];
 const start=new Date(Date.now()+86400000).toISOString(),payload={spotId:spot.id,start,hours:1};
 const h={...headers(driver),'idempotency-key':randomUUID()};
 const hold=await app.inject({method:'POST',url:'/v1/holds',headers:h,payload});assert.equal(hold.statusCode,201);
 const confirmed=await app.inject({method:'POST',url:'/v1/bookings',headers:{...headers(driver),'idempotency-key':randomUUID()},payload:{...payload,start:new Date(Date.now()+259200000).toISOString()}});assert.equal(confirmed.statusCode,201);
 await pool.query('UPDATE account_roles SET suspended=true WHERE actor_id=$1',[owner]);
 assert.equal((await pool.query('SELECT public.listing_eligible($1) AS ok',[spot.id])).rows[0].ok,false);
 const res=await app.inject({method:'POST',url:'/v1/bookings',headers:{...headers(driver),'idempotency-key':randomUUID()},payload:{...payload,start:new Date(Date.now()+172800000).toISOString()}});assert.equal(res.statusCode,409);
 const heldId=hold.json().id,confirmedId=confirmed.json().id;
 assert.equal((await app.inject({method:'POST',url:'/v1/holds/'+heldId+'/confirm',headers:headers(driver)})).statusCode,409);
 assert.equal((await app.inject({method:'POST',url:'/v1/bookings/'+confirmedId+'/extend',headers:{...headers(driver),'idempotency-key':randomUUID()},payload:{hours:1}})).statusCode,409);
 const preserved=(await pool.query('SELECT status,ends_at,hold_expires_at FROM bookings WHERE id=$1',[confirmedId])).rows[0];assert.equal(preserved.status,'reserved');assert.equal(+new Date(preserved.ends_at),+new Date(confirmed.json().ends_at));
 assert.equal((await app.inject({method:'POST',url:'/v1/bookings/'+confirmedId+'/cancel',headers:headers(driver)})).statusCode,200);
 const q=new URLSearchParams({start:new Date(Date.now()+172800000).toISOString(),hours:'1',query:'Suspension fixture'});
 const search=await app.inject({url:'/v1/geo-recommendations?'+q,headers:headers(driver)});assert.equal(search.statusCode,200);assert.equal(search.json().spots.length,0);
});

test('forecast demo requires approved owner and fails closed',async t=>{
 const pool={query:async(sql,args)=>({rows:[{access:{role:args[0]===A?'owner':'driver',suspended:false}}]})};
 const app=buildApp({pool,verifyToken:async x=>x,forecastProvider:async()=>{throw Error('offline');}});
 t.after(()=>app.close());
 assert.equal((await app.inject({url:'/v1/owner/forecast-demo'})).statusCode,401);
 assert.equal((await app.inject({url:'/v1/owner/forecast-demo',headers:headers(B)})).statusCode,403);
 const res=await app.inject({url:'/v1/owner/forecast-demo',headers:headers(A)});
 assert.equal(res.statusCode,503);assert.equal(res.json().bookingAuthority,false);
});

test('actual Python forecast adapter returns six bounded synthetic predictions',async t=>{
 const pool={query:async()=>({rows:[{access:{role:'owner',suspended:false}}]})};
 const app=buildApp({pool,verifyToken:async x=>x});t.after(()=>app.close());
 const responses=await Promise.all([1,2].map(()=>app.inject({url:'/v1/owner/forecast-demo',headers:headers(A)})));
 for(const res of responses){assert.equal(res.statusCode,200);const d=res.json();assert.equal(d.source,'synthetic');assert.equal(d.bookingAuthority,false);assert.equal(d.forecasts.length,6);assert.ok(d.forecasts.every(x=>x.lower<=x.prediction&&x.prediction<=x.upper));}
 assert.equal(responses[0].json().generatedAt,responses[1].json().generatedAt);
});

test('intelligence demonstration runs actual Python and is owner restricted',async t=>{
 const pool={query:async(sql,args)=>({rows:[{access:{role:args[0]===A?'owner':'driver',suspended:false}}]})};
 const app=buildApp({pool,verifyToken:async x=>x});t.after(()=>app.close());
 assert.equal((await app.inject({url:'/v1/owner/intelligence-demo'})).statusCode,401);
 assert.equal((await app.inject({url:'/v1/owner/intelligence-demo',headers:headers(B)})).statusCode,403);
 const res=await app.inject({url:'/v1/owner/intelligence-demo',headers:headers(A)});
 assert.equal(res.statusCode,200);assert.equal(res.json().source,'synthetic');assert.equal(res.json().bookingAuthority,false);
 assert.ok(res.json().pricingExamples.every(x=>!x.automatic));
});

test('soft preferences rank eligible candidates without becoming mandatory filters',async t=>{
 const candidates=[{id:'a',total_paise:100,distance_km:null,amenities:[]},{id:'b',total_paise:100,distance_km:null,amenities:['covered']}];
 const pool={query:async(sql,args)=>{if(sql.includes('account_access'))return {rows:[{access:{role:'driver',suspended:false}}]};assert.ok(sql.includes('search_parking_geo'));assert.equal(args[5],null);return {rows:candidates};}};
 const app=buildApp({pool,verifyToken:async x=>x});t.after(()=>app.close());
 const q=new URLSearchParams({start:new Date(Date.now()+86400000).toISOString(),hours:'1',preferredAmenities:'covered'});
 const res=await app.inject({url:'/v1/geo-recommendations?'+q,headers:headers(A)});
 assert.equal(res.statusCode,200);assert.deepEqual(res.json().spots.map(s=>s.id),['b','a']);
 assert.equal(res.json().ranking,'weighted_available_factors');
 q.set('preferredAmenities','invalid');assert.equal((await app.inject({url:'/v1/geo-recommendations?'+q,headers:headers(A)})).statusCode,400);
});

test('extended holds share hourly inventory, snapshot rates and enforce idempotency',async t=>{
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL}),apiPool=new pg.Pool({connectionString:process.env.API_DATABASE_URL});
 const app=buildApp({pool:apiPool,verifyToken:async x=>x});t.after(async()=>{await app.close();await apiPool.end();await pool.end();});
 const owner=randomUUID(),driver=randomUUID(),other=randomUUID();
 await pool.query("INSERT INTO account_roles(actor_id,role) VALUES($1,'owner')",[owner]);
 const spot=(await pool.query("INSERT INTO parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,daily_rate_paise,monthly_rate_paise,moderation_status) VALUES($1,'Extended fixture','Demo','Car',5000,35000,450000,'approved') RETURNING id",[owner])).rows[0];
 const start=new Date(Date.now()+86400000).toISOString(),payload={spotId:spot.id,start,unit:'day',count:3};
 const call=(actor,url,payload,key=randomUUID())=>app.inject({method:'POST',url,headers:{...headers(actor),'idempotency-key':key},payload});
 const key=randomUUID(),first=await call(driver,'/v1/extended-holds',payload,key);
 assert.equal(first.statusCode,201,first.body);const b=first.json();assert.equal(b.total_paise,105000);assert.equal(b.extended_rate_snapshot,35000);
 await pool.query('UPDATE parking_spots SET daily_rate_paise=40000 WHERE id=$1',[spot.id]);
 const retry=await call(driver,'/v1/extended-holds',payload,key);assert.equal(retry.statusCode,201);assert.equal(retry.json().id,b.id);assert.equal(retry.json().total_paise,105000);
 assert.equal((await call(driver,'/v1/extended-holds',{...payload,count:2},key)).statusCode,409);
 assert.equal((await call(other,'/v1/bookings',{spotId:spot.id,start,hours:1})).statusCode,409);
 assert.equal((await call(other,'/v1/extended-holds',{...payload,unit:'month',count:1})).statusCode,409);
 assert.equal((await app.inject({method:'POST',url:'/v1/holds/'+b.id+'/confirm',headers:headers(other)})).statusCode,409);
 assert.equal((await app.inject({method:'POST',url:'/v1/holds/'+b.id+'/confirm',headers:headers(driver)})).statusCode,200);
 assert.equal((await app.inject({method:'POST',url:'/v1/bookings/'+b.id+'/cancel',headers:headers(driver)})).statusCode,200);
 const race=await Promise.all([call(driver,'/v1/extended-holds',{...payload,unit:'month',count:1}),call(other,'/v1/bookings',{spotId:spot.id,start,hours:1})]);
 assert.deepEqual(race.map(x=>x.statusCode).sort(),[201,409]);
 await assert.rejects(apiPool.query('SELECT * FROM extended_hold_requests'),{code:'42501'});
});

test('extended discovery filters price and excludes overlapping hourly reservations',async t=>{
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL}),apiPool=new pg.Pool({connectionString:process.env.API_DATABASE_URL});
 const app=buildApp({pool:apiPool,verifyToken:async x=>x});t.after(async()=>{await app.close();await apiPool.end();await pool.end();});
 const owner=randomUUID(),driver=randomUUID(),name='Extended search '+randomUUID();
 const spot=(await pool.query("INSERT INTO parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,daily_rate_paise,monthly_rate_paise,moderation_status) VALUES($1,$2,'Demo','Car',5000,35000,450000,'approved') RETURNING id",[owner,name])).rows[0];
 const start=new Date(Date.now()+86400000).toISOString(),q=new URLSearchParams({start,unit:'day',count:'2',query:name,budget:'70000'});
 const search=()=>app.inject({url:'/v1/extended-discovery?'+q,headers:headers(driver)});
 let res=await search();assert.equal(res.statusCode,200,res.body);assert.equal(res.json().spots[0].id,spot.id);assert.equal(res.json().spots[0].total_paise,70000);
 q.set('budget','69999');assert.equal((await search()).json().spots.length,0);q.set('budget','70000');
 const booked=await app.inject({method:'POST',url:'/v1/bookings',headers:{...headers(driver),'idempotency-key':randomUUID()},payload:{spotId:spot.id,start,hours:1}});assert.equal(booked.statusCode,201);
 assert.equal((await search()).json().spots.length,0);
});

test('payment reconciliation is server priced, privileged and replay safe',async t=>{
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL}),apiPool=new pg.Pool({connectionString:process.env.API_DATABASE_URL});
 const app=buildApp({pool:apiPool,verifyToken:async x=>x});t.after(async()=>{await app.close();await apiPool.end();await pool.end();});
 const driver=randomUUID(),other=randomUUID(),suffix=randomUUID().replaceAll('-','');
 const spot=(await pool.query("INSERT INTO parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,moderation_status) VALUES($1,'Payment fixture','Demo','Car',5000,'approved') RETURNING id",[A])).rows[0];
 const b=await app.inject({method:'POST',url:'/v1/bookings',headers:{...headers(driver),'idempotency-key':randomUUID()},payload:{spotId:spot.id,start:new Date(Date.now()+86400000).toISOString(),hours:1}});assert.equal(b.statusCode,201);
 const args=[b.json().id,driver],prepare=async()=> (await apiPool.query('SELECT public.prepare_payment($1,$2) AS p',args)).rows[0].p;
 const p=await prepare();assert.equal(p.amount_paise,5000);assert.equal((await prepare()).id,p.id);
 await assert.rejects(apiPool.query('SELECT public.prepare_payment($1,$2)',[args[0],other]),{code:'22023'});
 const order='order_'+suffix,payment='pay_'+suffix,event='evt_'+suffix;
 await assert.rejects(apiPool.query('SELECT public.attach_payment_order($1,$2,$3)',[p.id,order,5000]),{code:'42501'});
 await assert.rejects(pool.query('SELECT public.attach_payment_order($1,$2,$3)',[p.id,order,1]),{code:'22023'});
 await pool.query('SELECT public.attach_payment_order($1,$2,$3)',[p.id,order,5000]);
 const capture=(amount=5000)=>pool.query('SELECT public.record_payment_capture($1,$2,$3,$4,$5) AS p',[event,order,payment,amount,'INR']);
 await assert.rejects(capture(1),{code:'22023'});
 const results=await Promise.all([capture(),capture()]);for(const x of results)assert.equal(x.rows[0].p.status,'captured');
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM payment_events WHERE event_id=$1',[event])).rows[0].n,1);
 await assert.rejects(apiPool.query('SELECT * FROM payment_events'),{code:'42501'});
});

test('extended QR lifecycle isolates actors and supports repeated visits',async t=>{
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL}),apiPool=new pg.Pool({connectionString:process.env.API_DATABASE_URL});
 const app=buildApp({pool:apiPool,verifyToken:async x=>x});t.after(async()=>{await app.close();await apiPool.end();await pool.end();});
 const owner=randomUUID(),other=randomUUID(),driver=randomUUID();
 await pool.query("INSERT INTO account_roles(actor_id,role) VALUES($1,'owner'),($2,'owner')",[owner,other]);
 const s=(await pool.query("INSERT INTO parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,moderation_status) VALUES($1,'Repeat access fixture','Demo','Car',5000,'approved') RETURNING id",[owner])).rows[0];
 const start=new Date(Date.now()-3600000),end=new Date(+start+86400000);
 const b=(await pool.query("INSERT INTO bookings(spot_id,driver_id,starts_at,ends_at,total_paise,duration_unit,duration_count,extended_rate_snapshot) VALUES($1,$2,$3,$4,10000,'day',1,10000) RETURNING id",[s.id,driver,start,end])).rows[0];
 const call=(actor,url,payload,method='POST')=>app.inject({method,url,headers:headers(actor),...(payload===undefined?{}:{payload})});
 const base='/v1/bookings/'+b.id,op='/v1/operator/bookings/'+b.id;
 const pass=await call(driver,base+'/pass');assert.equal(pass.statusCode,200,pass.body);
 const token=pass.json().token,redeem='/v1/operator/pass/redeem';
 assert.equal((await call(other,redeem,{token})).statusCode,409);
 const race=await Promise.all([call(owner,redeem,{token}),call(owner,redeem,{token})]);
 assert.deepEqual(race.map(x=>x.statusCode).sort(),[200,409]);
 const v=race.find(x=>x.statusCode===200).json().event.id;
 assert.equal((await call(driver,base+'/pass')).statusCode,409);
 const open=actor=>call(actor,'/v1/operator/open-visits',undefined,'GET');
 assert.ok((await open(owner)).json().visits.some(x=>x.visit_id===v));
 assert.ok(!(await open(other)).json().visits.some(x=>x.visit_id===v));
 const exit=op+'/visits/'+v+'/exit';
 assert.equal((await call(other,exit,{})).statusCode,409);
 assert.equal((await call(owner,exit,{})).statusCode,200);
 assert.equal((await call(owner,exit,{})).statusCode,200);
 const second=await call(driver,base+'/pass');assert.equal(second.statusCode,200,second.body);
 const next=await call(owner,redeem,{token:second.json().token});assert.equal(next.statusCode,200,next.body);
 assert.notEqual(next.json().event.id,v);
 assert.equal((await call(owner,exit,{})).statusCode,200);
 assert.ok((await open(owner)).json().visits.some(x=>x.visit_id===next.json().event.id));
 const history=await call(driver,'/v1/visits',undefined,'GET');assert.equal(history.statusCode,200,history.body);
 assert.equal(history.json().visits.filter(x=>x.booking_id===b.id).length,2);
 assert.ok(!(await call(other,'/v1/visits',undefined,'GET')).json().visits.some(x=>x.booking_id===b.id));
});
