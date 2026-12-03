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
export function buildApp({pool,verifyToken}) {
  const app=Fastify({logger:false,bodyLimit:16384,ajv:{customOptions:{removeAdditional:false}}});
  async function auth(req,reply) {
    try {
      const match=/^Bearer ([^ ]+)$/.exec(req.headers.authorization || '');
      if (!match) throw new Error('Missing token');
      const actor=await verifyToken(match[1]);
      if (typeof actor !== 'string' || !new RegExp(uuid.pattern).test(actor)) throw new Error('Invalid subject');
      req.actor=actor;
    } catch { return reply.code(401).send({error:'unauthorized'}); }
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
    const {rows}=await pool.query(`SELECT s.id,s.name,s.area,s.vehicle,s.hourly_rate_paise,
      s.hourly_rate_paise*$2::integer AS total_paise FROM parking_spots s
      WHERE s.active AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.spot_id=s.id
      AND b.status='reserved' AND tstzrange(b.starts_at,b.ends_at,'[)') &&
      tstzrange($1::timestamptz,$1::timestamptz+make_interval(hours=>$2::integer),'[)'))
      ORDER BY s.id LIMIT 100`,[start,hours]);
    return {spots:rows};
  });
  app.post('/v1/bookings',{preHandler:auth,schema:{body:object({spotId:uuid,...slot})}},async(req,reply)=>{
    const {spotId,start,hours}=req.body;
    const key=req.headers['idempotency-key'];
    if(typeof key !== 'string' || !new RegExp(uuid.pattern).test(key)) return reply.code(400).send({error:'idempotency_key_required'});
    const {rows}=await pool.query('SELECT * FROM reserve_once($1,$2,$3,$4,$5)',[spotId,req.actor,start,hours,key]);
    return reply.code(201).send(rows[0]);
  });
  app.get('/v1/bookings',{preHandler:auth},async req=>{
    const {rows}=await pool.query('SELECT * FROM bookings WHERE driver_id=$1 ORDER BY created_at DESC LIMIT 100',[req.actor]);
    return {bookings:rows};
  });
  app.post('/v1/bookings/:id/cancel',{preHandler:auth,schema:{params:object({id:uuid})}},async req=>{
    const {rows}=await pool.query('SELECT * FROM cancel_booking($1,$2)',[req.params.id,req.actor]);
    return rows[0];
  });
  return app;
}
