import {createLimiter} from './rate-limit.js';
import {readFile as readMapAsset} from 'node:fs/promises';
import {mapViewScript} from './map-view.js';
import {accountView,accountViewScript} from './account-view.js';
import {rankParking} from './ranking.js';
import {intelligenceDemo} from './intelligence-demo.js';
import {demoForecast} from './forecast-demo.js';
import {driverView,driverViewScript} from './driver-view.js';
import {adminView,adminViewScript} from './admin-view.js';
import {ownerView,ownerViewScript} from './owner-view.js';
import {operatorView,operatorViewScript} from './operator-view.js';
import {parkingPassQr} from './pass-qr.js';
import {passView,passViewScript} from './pass-view.js';
import {randomBytes,createHash} from 'node:crypto';
import Fastify from 'fastify';
import { createRemoteJWKSet, jwtVerify } from 'jose';
const uuid = {type:'string',pattern:'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'};
const slot = {start:{type:'string',format:'date-time'},hours:{type:'integer',minimum:1,maximum:4}};
const object = (properties,required=Object.keys(properties))=>({type:'object',additionalProperties:false,properties,required});
export function tokenVerifier({issuer,audience,jwksUrl}) {
  if (!issuer || !audience || !jwksUrl || new URL(jwksUrl).protocol !== 'https:') throw new Error('HTTPS JWKS, issuer and audience required');
  const keys=createRemoteJWKSet(new URL(jwksUrl));
  return async token => {
    const {payload}=await jwtVerify(token,keys,{issuer,audience,algorithms:['RS256','ES256'],requiredClaims:['sub','exp']});
    return payload.sub;
  };
}
export function buildApp({pool,verifyToken,forecastProvider=demoForecast,rateLimits={}}) {
  const app=Fastify({logger:false,bodyLimit:16384,ajv:{customOptions:{removeAdditional:false}}});
  const ipLimit=createLimiter({limit:600,...rateLimits.ip});
  const actorLimit=createLimiter({limit:180,...rateLimits.actor});
  const rejectLimit=(reply,result)=>reply.header('Retry-After',String(result.retryAfter)).header('Cache-Control','no-store').code(429).send({error:'rate_limited'});
  app.addHook('onRequest',async(req,reply)=>{
    if(!req.url.startsWith('/v1/'))return;
    const result=ipLimit(req.ip);
    if(!result.allowed)return rejectLimit(reply,result);
  });
  async function auth(req,reply) {
    try {
      const match=/^Bearer ([^ ]+)$/.exec(req.headers.authorization || '');
      if (!match) throw new Error('Missing token');
      const actor=await verifyToken(match[1]);
      if (typeof actor !== 'string' || !new RegExp(uuid.pattern).test(actor)) throw new Error('Invalid subject');
      req.actor=actor;
    } catch { return reply.code(401).send({error:'unauthorized'}); }
    const result=actorLimit(req.actor.toLowerCase());
    if(!result.allowed)return rejectLimit(reply,result);
    const {rows}=await pool.query('SELECT public.account_access($1) AS access',[req.actor]);
    const access=rows[0].access;
    if(access.suspended)return reply.code(403).send({error:'account_suspended'});
    const path=req.routeOptions.url;
    if((path.startsWith('/v1/owner/')||path.startsWith('/v1/operator/'))&&access.role!=='owner')return reply.code(403).send({error:'owner_approval_required'});
    if(path.startsWith('/v1/admin/')&&access.role!=='admin')return reply.code(403).send({error:'forbidden'});
  }
  app.setErrorHandler((err,req,reply)=>{
    if(err.validation) return reply.code(400).send({error:'invalid_request'});
    if(err.code==='23P01') return reply.code(409).send({error:'slot_unavailable'});
    if(err.code==='22023') return reply.code(409).send({error:'booking_rejected'});
    req.log.error({code:err.code},'request failed');
    return reply.code(500).send({error:'internal_error'});
  });
  app.get('/health',async()=>({status:'ok'}));
  app.get('/v1/spots',{preHandler:auth,schema:{querystring:object(slot)}},async(req,reply)=>{
    const {start,hours}=req.query;
    if(Date.parse(start)<=Date.now()) return reply.code(400).send({error:'invalid_start'});
    const {rows}=await pool.query('SELECT * FROM public.api_available($1,$2)',[start,hours]);
    return {spots:rows};
  });
  app.post('/v1/bookings',{preHandler:auth,schema:{body:object({spotId:uuid,...slot})}},async(req,reply)=>{
    const {spotId,start,hours}=req.body;
    const key=req.headers['idempotency-key'];
    if(typeof key !== 'string' || !new RegExp(uuid.pattern).test(key)) return reply.code(400).send({error:'idempotency_key_required'});
    const {rows}=await pool.query('SELECT * FROM public.reserve_once($1,$2,$3,$4,$5)',[spotId,req.actor,start,hours,key]);
    return reply.code(201).send(rows[0]);
  });
  app.get('/v1/bookings',{preHandler:auth},async req=>{
    const {rows}=await pool.query('SELECT * FROM public.api_history($1)',[req.actor]);
    return {bookings:rows.map(b=>({...b,lifecycle:b.hold_expires_at&&Date.parse(b.hold_expires_at)<=Date.now()?'expired':b.status==='reserved'&&b.hold_expires_at?'held':b.status==='cancelled'?'cancelled':Date.parse(b.ends_at)<=Date.now()?'completed':Date.parse(b.starts_at)<=Date.now()?'active':'upcoming'}))};
  });
  app.post('/v1/bookings/:id/cancel',{preHandler:auth,schema:{params:object({id:uuid})}},async req=>{
    const {rows}=await pool.query('SELECT * FROM public.cancel_booking($1,$2)',[req.params.id,req.actor]);
    return rows[0];
  });
  app.post('/v1/bookings/:id/extend',{preHandler:auth,schema:{params:object({id:uuid}),body:object({hours:{type:'integer',minimum:1,maximum:3}})}},async (req,reply)=>{
    const key=req.headers['idempotency-key'];
    if(typeof key!=='string'||!new RegExp(uuid.pattern).test(key)) return reply.code(400).send({error:'idempotency_key_required'});
    const {rows}=await pool.query('SELECT public.extend_once($1,$2,$3,$4) AS result',[req.params.id,req.actor,req.body.hours,key]);
    return rows[0].result;
  });
  app.post('/v1/holds',{preHandler:auth,schema:{body:object({spotId:uuid,...slot})}},async(req,reply)=>{
    const key=req.headers['idempotency-key'];
    if(typeof key!=='string'||!new RegExp(uuid.pattern).test(key)) return reply.code(400).send({error:'idempotency_key_required'});
    const {spotId,start,hours}=req.body;
    const {rows}=await pool.query('SELECT * FROM public.create_hold($1,$2,$3,$4,$5)',[spotId,req.actor,start,hours,key]);
    return reply.code(201).send(rows[0]);
  });
  app.post('/v1/holds/:id/confirm',{preHandler:auth,schema:{params:object({id:uuid})}},async req=>{
    const {rows}=await pool.query('SELECT * FROM public.confirm_hold($1,$2)',[req.params.id,req.actor]);
    return rows[0];
  });
  app.post('/v1/operator/bookings/:id/attendance',{preHandler:auth,schema:{params:object({id:uuid}),body:object({decision:{type:'string',enum:['checked_in','no_show']}})}},async req=>{
    const {rows}=await pool.query('SELECT public.record_attendance($1,$2,$3) AS event',[req.params.id,req.actor,req.body.decision]);
    return rows[0].event;
  });
  const hashPass=token=>createHash('sha256').update(token).digest('hex');
  app.post('/v1/bookings/:id/pass',{preHandler:auth,schema:{params:object({id:uuid})}},async(req,reply)=>{
    const token=randomBytes(32).toString('base64url');
    const qr=await parkingPassQr(token);
    const {rows}=await pool.query('SELECT public.issue_pass($1,$2,$3) AS expires_at',[req.params.id,req.actor,hashPass(token)]);
    return reply.header('Cache-Control','no-store').send({token,qr,expiresAt:rows[0].expires_at});
  });
  app.post('/v1/operator/pass/redeem',{preHandler:auth,schema:{body:object({token:{type:'string',minLength:43,maxLength:43,pattern:'^[A-Za-z0-9_-]+$'}})}},async req=>{
    const {rows}=await pool.query('SELECT public.redeem_pass($1,$2) AS event',[hashPass(req.body.token),req.actor]);
    return rows[0].event;
  });
  app.delete('/v1/bookings/:id/pass',{preHandler:auth,schema:{params:object({id:uuid})}},async req=>{
    await pool.query('SELECT public.revoke_pass($1,$2)',[req.params.id,req.actor]);
    return {revoked:true};
  });
  app.post('/v1/operator/bookings/:id/checkout',{preHandler:auth,schema:{params:object({id:uuid})}},async req=>{
    const {rows}=await pool.query('SELECT public.checkout_booking($1,$2) AS event',[req.params.id,req.actor]);
    return rows[0].event;
  });
  app.get('/v1/visits',{preHandler:auth},async req=>{
    const {rows}=await pool.query('SELECT public.api_visit_history($1) AS visits',[req.actor]);
    return {visits:rows[0].visits};
  });
  app.get('/pass',{onRequest:async(req,reply)=>{reply.header('Cache-Control','no-store').header('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data: blob:; worker-src blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'").header('Referrer-Policy','no-referrer');}},async(req,reply)=>reply.type('text/html').send(passView()));
  app.get('/pass-view.js',async(req,reply)=>reply.header('Cache-Control','no-store').type('application/javascript').send(passViewScript));
  const rate={type:'integer',minimum:0,maximum:1000000};
  app.get('/v1/owner/spots',{preHandler:auth},async req=>{
    const {rows}=await pool.query('SELECT * FROM public.owner_inventory($1)',[req.actor]);
    return {spots:rows};
  });
  app.post('/v1/owner/spots',{preHandler:auth,schema:{body:object({name:{type:'string',minLength:1,maxLength:80},area:{type:'string',minLength:1,maxLength:60},vehicle:{type:'string',enum:['Car','Two-wheeler']},hourlyRatePaise:rate})}},async(req,reply)=>{
    const {name,area,vehicle,hourlyRatePaise}=req.body;
    const {rows}=await pool.query('SELECT * FROM public.owner_create_spot($1,$2,$3,$4,$5)',[req.actor,name,area,vehicle,hourlyRatePaise]);
    return reply.code(201).send(rows[0]);
  });
  app.put('/v1/owner/spots/:id',{preHandler:auth,schema:{params:object({id:uuid}),body:object({hourlyRatePaise:rate,active:{type:'boolean'}})}},async req=>{
    const {rows}=await pool.query('SELECT * FROM public.owner_update_spot($1,$2,$3,$4)',[req.actor,req.params.id,req.body.hourlyRatePaise,req.body.active]);
    return rows[0];
  });
  app.get('/v1/owner/facilities',{preHandler:auth},async req=>{
    const {rows}=await pool.query('SELECT public.owner_facilities($1) AS facilities',[req.actor]);
    return rows[0];
  });
  app.post('/v1/owner/facilities',{preHandler:auth,schema:{body:object({name:{type:'string',minLength:1,maxLength:80,pattern:'[^ ]'},address:{type:'string',minLength:1,maxLength:240,pattern:'[^ ]'},amenities:{type:'array',uniqueItems:true,maxItems:4,items:{type:'string',enum:['covered','ev','accessible','security']}}})}},async(req,reply)=>{
    const {name,address,amenities}=req.body;
    const {rows}=await pool.query('SELECT * FROM public.owner_create_facility($1,$2,$3,$4)',[req.actor,name,address,amenities]);
    return reply.code(201).send(rows[0]);
  });
  app.put('/v1/owner/spots/:id/facility',{preHandler:auth,schema:{params:object({id:uuid}),body:object({facilityId:uuid})}},async req=>{
    const {rows}=await pool.query('SELECT * FROM public.owner_assign_spot($1,$2,$3)',[req.actor,req.params.id,req.body.facilityId]);
    return rows[0];
  });
  app.put('/v1/owner/facilities/:id/hours',{preHandler:auth,schema:{params:object({id:uuid}),body:object({weekday:{type:'integer',minimum:1,maximum:7},opensMinute:{type:'integer',minimum:0,maximum:1439},closesMinute:{type:'integer',minimum:1,maximum:1440}})}},async(req,reply)=>{
    const {weekday,opensMinute,closesMinute}=req.body;
    if(closesMinute<=opensMinute)return reply.code(400).send({error:'invalid_hours'});
    const {rows}=await pool.query('SELECT * FROM public.owner_set_hours($1,$2,$3,$4,$5)',[req.actor,req.params.id,weekday,opensMinute,closesMinute]);
    return rows[0];
  });
  app.post('/v1/owner/facilities/:id/closures',{preHandler:auth,schema:{params:object({id:uuid}),body:object({start:{type:'string',format:'date-time'},end:{type:'string',format:'date-time'},reason:{type:'string',minLength:1,maxLength:120,pattern:'[^ ]'}})}},async(req,reply)=>{
    const {start,end,reason}=req.body;
    if(Date.parse(end)<=Date.parse(start))return reply.code(400).send({error:'invalid_interval'});
    const {rows}=await pool.query('SELECT * FROM public.owner_add_closure($1,$2,$3,$4,$5)',[req.actor,req.params.id,start,end,reason]);
    return reply.code(201).send(rows[0]);
  });
  app.get('/v1/owner/facilities/:id/closures',{preHandler:auth,schema:{params:object({id:uuid})}},async req=>{
    const {rows}=await pool.query('SELECT * FROM public.owner_closures($1,$2)',[req.actor,req.params.id]);
    return {closures:rows};
  });
  app.delete('/v1/owner/facilities/:id/closures/:closureId',{preHandler:auth,schema:{params:object({id:uuid,closureId:uuid})}},async req=>{
    await pool.query('SELECT public.owner_remove_closure($1,$2,$3)',[req.actor,req.params.id,req.params.closureId]);
    return {removed:true};
  });
  app.delete('/v1/owner/facilities/:id/hours/:weekday',{preHandler:auth,schema:{params:object({id:uuid,weekday:{type:'integer',minimum:1,maximum:7}})}},async req=>{
    await pool.query('SELECT public.owner_close_day($1,$2,$3)',[req.actor,req.params.id,req.params.weekday]);
    return {closed:true};
  });
  app.get('/v1/owner/reservations',{preHandler:auth,schema:{querystring:{type:'object',additionalProperties:false,required:['from','to'],properties:{from:{type:'string',format:'date-time'},to:{type:'string',format:'date-time'},facilityId:uuid,spotId:uuid,status:{type:'string',enum:['upcoming','active','completed','cancelled','held','expired','no_show']},limit:{type:'integer',minimum:1,maximum:100,default:25},offset:{type:'integer',minimum:0,maximum:100000,default:0}}}}},async(req,reply)=>{
    const {from,to,facilityId,spotId,status,limit,offset}=req.query;
    const span=Date.parse(to)-Date.parse(from);
    if(!Number.isFinite(span)||span<=0||span>93*86400000)return reply.code(400).send({error:'invalid_date_range'});
    const {rows}=await pool.query('SELECT public.owner_reservations($1,$2,$3,$4,$5,$6,$7,$8) AS reservations',[req.actor,facilityId??null,spotId??null,from,to,status??null,limit,offset]);
    return {reservations:rows[0].reservations,limit,offset};
  });
  app.get('/operator',async(req,reply)=>reply.header('Cache-Control','no-store').header('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'").header('Referrer-Policy','no-referrer').type('text/html').send(operatorView()));
  app.get('/operator-view.js',async(req,reply)=>reply.header('Cache-Control','no-store').type('application/javascript').send(operatorViewScript));
  app.get('/v1/owner/occupancy',{preHandler:auth,schema:{querystring:object({from:{type:'string',format:'date-time'},to:{type:'string',format:'date-time'},facilityId:uuid},['from','to'])}},async(req,reply)=>{
    const {from,to,facilityId}=req.query;
    const span=Date.parse(to)-Date.parse(from);
    if(!Number.isFinite(span)||span<=0||span>31*86400000)return reply.code(400).send({error:'invalid_date_range'});
    const {rows}=await pool.query('SELECT public.owner_occupancy($1,$2,$3,$4) AS analytics',[req.actor,facilityId??null,from,to]);
    return reply.header('Cache-Control','no-store').send(rows[0].analytics);
  });
  app.get('/v1/owner/booking-value',{preHandler:auth,schema:{querystring:object({from:{type:'string',format:'date-time'},to:{type:'string',format:'date-time'},facilityId:uuid,format:{type:'string',enum:['json','csv'],default:'json'}},['from','to'])}},async(req,reply)=>{
    const {from,to,facilityId,format}=req.query;
    const span=Date.parse(to)-Date.parse(from);
    if(!Number.isFinite(span)||span<=0||span>93*86400000)return reply.code(400).send({error:'invalid_date_range'});
    const {rows}=await pool.query('SELECT public.owner_booking_value($1,$2,$3,$4) AS report',[req.actor,facilityId??null,from,to]);
    const report=rows[0].report;
    reply.header('Cache-Control','no-store');
    if(format==='csv'){
      const csv=['day_ist,booking_count,booking_value_paise_not_payments',...report.daily.map(d=>[d.day,d.booking_count,d.booking_value_paise].join(','))].join('\r\n');
      return reply.header('Content-Disposition','attachment; filename="booking-value.csv"').type('text/csv; charset=utf-8').send(csv);
    }
    return report;
  });
  app.get('/owner',async(req,reply)=>reply.header('Cache-Control','no-store').header('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'").header('Referrer-Policy','no-referrer').type('text/html').send(ownerView()));
  app.get('/owner-view.js',async(req,reply)=>reply.header('Cache-Control','no-store').type('application/javascript').send(ownerViewScript));
  app.get('/v1/admin/access',{preHandler:auth},async(req,reply)=>{
    const {rows}=await pool.query('SELECT public.account_access($1) AS access',[req.actor]);
    if(rows[0].access.role!=='admin'||rows[0].access.suspended)return reply.code(403).send({error:'forbidden'});
    return reply.header('Cache-Control','no-store').send(rows[0].access);
  });
  app.put('/v1/admin/accounts/:id',{preHandler:auth,schema:{params:object({id:uuid}),body:object({role:{type:'string',enum:['driver','owner']},suspended:{type:'boolean'}})}},async(req,reply)=>{
    try{
      const {rows}=await pool.query('SELECT public.admin_set_account($1,$2,$3,$4) AS account',[req.actor,req.params.id,req.body.role,req.body.suspended]);
      return reply.header('Cache-Control','no-store').send(rows[0].account);
    }catch(e){if(e.code==='42501')return reply.code(403).send({error:'forbidden'});throw e;}
  });
  app.post('/v1/owner-applications',{preHandler:auth,schema:{body:object({businessName:{type:'string',minLength:1,maxLength:120},description:{type:'string',minLength:1,maxLength:1000}})}},async(req,reply)=>{
    try{const {rows}=await pool.query('SELECT public.submit_owner_application($1,$2,$3) AS application',[req.actor,req.body.businessName,req.body.description]);return reply.code(201).send(rows[0].application);}catch(e){if(e.code==='42501')return reply.code(403).send({error:'forbidden'});throw e;}
  });
  app.get('/v1/owner-applications',{preHandler:auth},async req=>({applications:(await pool.query('SELECT * FROM public.my_owner_applications($1)',[req.actor])).rows}));
  app.get('/v1/admin/owner-applications',{preHandler:auth},async req=>({applications:(await pool.query('SELECT * FROM public.admin_owner_queue($1)',[req.actor])).rows}));
  app.post('/v1/admin/owner-applications/:id/review',{preHandler:auth,schema:{params:object({id:uuid}),body:object({approve:{type:'boolean'},reason:{type:'string',minLength:1,maxLength:500}})}},async req=>(await pool.query('SELECT public.review_owner_application($1,$2,$3,$4) AS application',[req.actor,req.params.id,req.body.approve,req.body.reason])).rows[0].application);
  app.get('/v1/admin/listings',{preHandler:auth},async req=>(await pool.query('SELECT public.admin_listing_queue($1) AS queue',[req.actor])).rows[0].queue);
  app.put('/v1/admin/listings/:id',{preHandler:auth,schema:{params:object({id:uuid}),body:object({kind:{type:'string',enum:['facility','spot']},status:{type:'string',enum:['pending','approved','suspended','rejected']},reason:{type:'string',minLength:1,maxLength:500}})}},async req=>(await pool.query('SELECT public.admin_moderate_listing($1,$2,$3,$4,$5) AS listing',[req.actor,req.body.kind,req.params.id,req.body.status,req.body.reason])).rows[0].listing);
  app.post('/v1/support',{preHandler:auth,schema:{body:object({bookingId:uuid,category:{type:'string',enum:['access','booking','payment','safety','other']},message:{type:'string',minLength:1,maxLength:2000}})}},async(req,reply)=>reply.code(201).send((await pool.query('SELECT public.support_create($1,$2,$3,$4) AS ticket',[req.actor,req.body.bookingId,req.body.category,req.body.message])).rows[0].ticket));
  app.get('/v1/support',{preHandler:auth},async req=>({tickets:(await pool.query('SELECT * FROM public.support_list($1,false)',[req.actor])).rows}));
  app.get('/v1/admin/support',{preHandler:auth},async req=>({tickets:(await pool.query('SELECT * FROM public.support_list($1,true)',[req.actor])).rows}));
  app.get('/v1/support/:id/messages',{preHandler:auth,schema:{params:object({id:uuid})}},async req=>({messages:(await pool.query('SELECT * FROM public.support_thread($1,$2)',[req.actor,req.params.id])).rows}));
  app.post('/v1/support/:id/messages',{preHandler:auth,schema:{params:object({id:uuid}),body:object({message:{type:'string',minLength:1,maxLength:2000}})}},async req=>(await pool.query('SELECT public.support_reply($1,$2,$3,NULL) AS ticket',[req.actor,req.params.id,req.body.message])).rows[0].ticket);
  app.post('/v1/admin/support/:id/review',{preHandler:auth,schema:{params:object({id:uuid}),body:object({message:{type:'string',minLength:1,maxLength:2000},status:{type:'string',enum:['in_review','resolved']}})}},async req=>(await pool.query('SELECT public.support_reply($1,$2,$3,$4) AS ticket',[req.actor,req.params.id,req.body.message,req.body.status])).rows[0].ticket);
  app.get('/v1/admin/audit',{preHandler:auth,schema:{querystring:object({from:{type:'string',format:'date-time'},to:{type:'string',format:'date-time'},action:{type:'string',enum:['account_update','owner_application_review','listing_moderation','support_reply']},targetId:uuid,reviewerId:uuid,before:{type:'string',pattern:'^[1-9][0-9]{0,17}$'},limit:{type:'integer',minimum:1,maximum:100},format:{type:'string',enum:['json','ndjson']}},['from','to'])}},async(req,reply)=>{
    const q=req.query,limit=q.limit||50;
    if(Date.parse(q.to)<=Date.parse(q.from)||Date.parse(q.to)-Date.parse(q.from)>93*86400000)return reply.code(400).send({error:'invalid_range'});
    const {rows}=await pool.query('SELECT * FROM public.admin_audit_page($1,$2,$3,$4,$5,$6,$7,$8)',[req.actor,q.from,q.to,q.action||null,q.targetId||null,q.reviewerId||null,q.before||null,limit]);
    const next=rows.length===limit?String(rows[rows.length-1].id):null;
    reply.header('Cache-Control','no-store');
    if(q.format==='ndjson'){if(next)reply.header('X-Next-Cursor',next);return reply.type('application/x-ndjson').header('Content-Disposition','attachment; filename="parkin-audit.ndjson"').send(rows.map(x=>JSON.stringify(x)).join('\n')+(rows.length?'\n':''));}
    return {records:rows,nextCursor:next};
  });
  app.get('/v1/admin/analytics',{preHandler:auth,schema:{querystring:object({from:{type:'string',format:'date-time'},to:{type:'string',format:'date-time'}},['from','to'])}},async(req,reply)=>{
    const q=req.query;
    if(Date.parse(q.to)<=Date.parse(q.from)||Date.parse(q.to)-Date.parse(q.from)>93*86400000)return reply.code(400).send({error:'invalid_range'});
    reply.header('Cache-Control','no-store');
    return (await pool.query('SELECT public.admin_platform_analytics($1,$2,$3) AS analytics',[req.actor,q.from,q.to])).rows[0].analytics;
  });
  app.get('/admin',async(req,reply)=>reply.header('Cache-Control','no-store').header('Referrer-Policy','no-referrer').header('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'").type('text/html').send(adminView));
  app.get('/admin-view.js',async(req,reply)=>reply.header('Cache-Control','no-store').type('application/javascript').send(adminViewScript));
  app.get('/v1/bookings/:id/cancellation-quote',{preHandler:auth,schema:{params:object({id:uuid})}},async(req,reply)=>{
    reply.header('Cache-Control','no-store');
    return (await pool.query('SELECT public.cancellation_quote($1,$2) AS quote',[req.params.id,req.actor])).rows[0].quote;
  });
  app.get('/driver',async(req,reply)=>reply.header('Cache-Control','no-store').header('Referrer-Policy','no-referrer').header('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'").type('text/html').send(driverView));
  app.get('/driver-view.js',async(req,reply)=>reply.header('Cache-Control','no-store').type('application/javascript').send(driverViewScript));
  app.get('/v1/recommendations',{preHandler:auth,schema:{querystring:object({...slot,query:{type:'string',maxLength:80},vehicle:{type:'string',enum:['Car','Two-wheeler']},budget:{type:'integer',minimum:0,maximum:4000000},amenity:{type:'string',enum:['covered','ev','accessible','security']}},['start','hours'])}},async(req,reply)=>{
    const {start,hours,query,vehicle,budget,amenity}=req.query;
    if(Date.parse(start)<=Date.now())return reply.code(400).send({error:'invalid_start'});
    const {rows}=await pool.query('SELECT * FROM public.search_parking($1,$2,$3,$4,$5,$6)',[start,hours,query??null,vehicle??null,budget??null,amenity??null]);
    return reply.header('Cache-Control','no-store').send({spots:rows,ranking:'lowest_total_price',unavailableFactors:['distance','ratings','predicted_availability']});
  });
  const latitude={type:'number',minimum:-90,maximum:90},longitude={type:'number',minimum:-180,maximum:180};
  app.put('/v1/owner/facilities/:id/location',{preHandler:auth,schema:{params:object({id:uuid}),body:object({latitude,longitude})}},async req=>(await pool.query('SELECT public.owner_set_location($1,$2,$3,$4) AS result',[req.actor,req.params.id,req.body.latitude,req.body.longitude])).rows[0].result);
  app.get('/v1/geo-recommendations',{preHandler:auth,schema:{querystring:object({...slot,query:{type:'string',maxLength:80},vehicle:{type:'string',enum:['Car','Two-wheeler']},budget:{type:'integer',minimum:0,maximum:4000000},amenity:{type:'string',enum:['covered','ev','accessible','security']},preferredAmenities:{type:'string',pattern:'^(covered|ev|accessible|security)(,(covered|ev|accessible|security)){0,3}$'},latitude,longitude,radius:{type:'number',minimum:0.1,maximum:100}},['start','hours'])}},async(req,reply)=>{
    const {start,hours,query,vehicle,budget,amenity,latitude:lat,longitude:lon,radius,preferredAmenities}=req.query;
    if(Date.parse(start)<=Date.now()||(lat==null)!==(lon==null)||(radius!=null&&lat==null))return reply.code(400).send({error:'invalid_search'});
    const {rows}=await pool.query('SELECT * FROM public.search_parking_geo($1,$2,$3,$4,$5,$6,$7,$8,$9)',[start,hours,query??null,vehicle??null,budget??null,amenity??null,lat??null,lon??null,radius??null]);
    return reply.header('Cache-Control','no-store').send({spots:rankParking(rows,{radius:radius??10,preferences:preferredAmenities?preferredAmenities.split(','):[]}),ranking:'weighted_available_factors',unavailableFactors:['ratings','predicted_availability','saved_preferences'],candidateLimit:100});
  });
  app.get('/v1/owner/forecast-demo',{preHandler:auth},async(req,reply)=>{
    reply.header('Cache-Control','no-store');
    try {return await forecastProvider();}
    catch {return reply.code(503).send({error:'forecast_unavailable',bookingAuthority:false});}
  });
  app.get('/v1/owner/intelligence-demo',{preHandler:auth},async(req,reply)=>{
    reply.header('Cache-Control','no-store');
    try{return await intelligenceDemo();}catch{return reply.code(503).send({error:'intelligence_unavailable',bookingAuthority:false});}
  });
  app.get('/map-view.js',async(req,reply)=>reply.type('application/javascript').send(mapViewScript));
  app.get('/maplibre.js',async(req,reply)=>reply.type('application/javascript').send(await readMapAsset(new URL('./node_modules/maplibre-gl/dist/maplibre-gl.js',import.meta.url))));
  app.get('/maplibre.css',async(req,reply)=>reply.type('text/css').send(await readMapAsset(new URL('./node_modules/maplibre-gl/dist/maplibre-gl.css',import.meta.url))));
  app.get('/account',async(req,reply)=>reply.header('Cache-Control','no-store').header('Referrer-Policy','no-referrer').header('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'").type('text/html').send(accountView));
  app.get('/account-view.js',async(req,reply)=>reply.header('Cache-Control','no-store').type('application/javascript').send(accountViewScript));
  app.put('/v1/owner/spots/:id/extended-rates',{preHandler:auth,schema:{params:object({id:uuid}),body:object({daily:{type:['integer','null'],minimum:0,maximum:100000000},monthly:{type:['integer','null'],minimum:0,maximum:100000000}})}},async(req,reply)=>reply.header('Cache-Control','no-store').send((await pool.query('SELECT public.owner_set_extended_rates($1,$2,$3,$4) AS result',[req.actor,req.params.id,req.body.daily,req.body.monthly])).rows[0].result));
  app.get('/v1/spots/:id/extended-quote',{preHandler:auth,schema:{params:object({id:uuid}),querystring:object({start:{type:'string',format:'date-time'},unit:{type:'string',enum:['day','month']},count:{type:'integer',minimum:1,maximum:30}},['start','unit','count'])}},async(req,reply)=>reply.header('Cache-Control','no-store').send((await pool.query('SELECT public.extended_quote($1,$2,$3,$4) AS result',[req.params.id,req.query.start,req.query.unit,req.query.count])).rows[0].result));
  app.post('/v1/extended-holds',{preHandler:auth,schema:{body:object({spotId:uuid,start:{type:'string',format:'date-time'},unit:{type:'string',enum:['day','month']},count:{type:'integer',minimum:1,maximum:30}})}},async(req,reply)=>{
    const key=req.headers['idempotency-key'];if(typeof key!=='string'||! /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key))return reply.code(400).send({error:'invalid_idempotency_key'});
    const {spotId,start,unit,count}=req.body;
    return reply.code(201).header('Cache-Control','no-store').send((await pool.query('SELECT * FROM public.create_extended_hold($1,$2,$3,$4,$5,$6)',[spotId,req.actor,start,unit,count,key])).rows[0]);
  });
  app.get('/v1/extended-discovery',{preHandler:auth,schema:{querystring:object({start:{type:'string',format:'date-time'},unit:{type:'string',enum:['day','month']},count:{type:'integer',minimum:1,maximum:30},query:{type:'string',maxLength:120},vehicle:{type:'string',enum:['Car','Two-wheeler']},budget:{type:'integer',minimum:0,maximum:2147483647}},['start','unit','count'])}},async(req,reply)=>{
    const {start,unit,count,query,vehicle,budget}=req.query;
    const {rows}=await pool.query('SELECT * FROM public.search_extended($1,$2,$3,$4,$5,$6)',[start,unit,count,query??null,vehicle??null,budget??null]);
    return reply.header('Cache-Control','no-store').send({spots:rows,availability:'snapshot',reservationRequired:true});
  });
  app.post('/v1/operator/bookings/:id/visits/:visitId/exit',{preHandler:auth,schema:{params:object({id:uuid,visitId:uuid})}},async req=>{
    const {rows}=await pool.query('SELECT public.extended_visit_exit($1,$2,$3) AS event',[req.params.id,req.actor,req.params.visitId]);
    return {event:rows[0].event};
  });
  app.get('/v1/operator/open-visits',{preHandler:auth},async(req,reply)=>{
    reply.header('Cache-Control','no-store');
    const {rows}=await pool.query('SELECT public.operator_open_visits($1) AS visits',[req.actor]);
    return {visits:rows[0].visits};
  });
  return app;
}
