const {test, expect}=require('@playwright/test');
const {randomUUID}=require('node:crypto');

const cases=[
 {unit:'hour',price:5000},
 {unit:'day',price:30000},
 {unit:'month',price:500000},
];

for(const {unit,price} of cases) test('real browser/database: '+unit+' booking and cancellation',async({page})=>{
 // Fail rather than silently passing without a database. Only run in the
 // dedicated integration config against a disposable migrated PostgreSQL DB.
 expect(process.env.DATABASE_URL,'fixture database URL').toBeTruthy();
 expect(process.env.API_DATABASE_URL,'restricted application database URL').toBeTruthy();
 expect(process.env.DATABASE_URL).not.toBe(process.env.API_DATABASE_URL);
 const pg=require('../server/node_modules/pg');
 const {buildApp}=await import('../server/app.js');
 const fixtures=new pg.Pool({connectionString:process.env.DATABASE_URL});
 const api=new pg.Pool({connectionString:process.env.API_DATABASE_URL});
 const owner=randomUUID(),driver=randomUUID(),other=randomUUID();
 const allowed=new Set([driver,other]);
 const app=buildApp({pool:api,verifyToken:async token=>{
  if(!allowed.has(token))throw Error('Unknown fixture identity');
  return token;
 }});
 try{
  const base=await app.listen({host:'127.0.0.1',port:0});
  const name='Browser '+randomUUID();
  await fixtures.query("INSERT INTO account_roles(actor_id,role) VALUES($1,'owner'),($2,'driver'),($3,'driver')",[owner,driver,other]);
  const {rows:[spot]}=await fixtures.query("INSERT INTO parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,daily_rate_paise,monthly_rate_paise,moderation_status) VALUES($1,$2,'Bengaluru','Car',5000,30000,500000,'approved') RETURNING id",[owner,name]);
  const start=new Date(Math.ceil((Date.now()+2*86400000)/60000)*60000);
  const arrival=new Date(+start+330*60000).toISOString().slice(0,16);
  const record=async actor=>(await fixtures.query("SELECT id,driver_id,status,hold_expires_at,starts_at,ends_at,duration_unit,duration_count,total_paise FROM bookings WHERE spot_id=$1 AND driver_id=$2 ORDER BY created_at",[spot.id,actor])).rows;
  const connect=async actor=>{
   await page.locator('#auth').fill(actor);
   await page.locator('#connect').click();
   await expect(page.locator('#status')).toHaveText('Connected.');
   await expect(page.locator('#workspace')).toBeVisible();
  };
  const search=async()=>{
   await page.locator('#start').fill(arrival);
   await page.locator('#unit').selectOption(unit);
   await page.locator('#query').fill(name);
   await page.getByRole('button',{name:'Search available parking'}).click();
   await expect(page.locator('#status')).toContainText('Availability checked.');
  };
  const result=page.locator('#spot-'+spot.id);
  const bookings=page.locator('#bookings');
  const status=page.locator('#status');
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>d.accept());
  await page.goto(base+'/driver');
  await connect(driver);
  await expect(bookings).toContainText('No reservations.');
  await search();
  await expect(result).toContainText(name);
  await result.getByRole('button',{name:'Hold space'}).click();
  await expect(bookings).toContainText('held ·');
  const held=await record(driver);
  expect(held).toHaveLength(1);
  expect(held[0]).toMatchObject({driver_id:driver,status:'reserved',duration_unit:unit,total_paise:price,duration_count:unit==='hour'?null:1});
  expect(held[0].hold_expires_at).toBeTruthy();
  expect(held[0].starts_at.toISOString()).toBe(start.toISOString());
  if(unit==='hour'||unit==='day') expect(+held[0].ends_at-+start).toBe((unit==='hour'?1:24)*3600000);
  else{
   const {rows:[end]}=await fixtures.query("SELECT (($1::timestamptz AT TIME ZONE 'Asia/Kolkata') + interval '1 month') AT TIME ZONE 'Asia/Kolkata' AS value",[start.toISOString()]);
   expect(held[0].ends_at.toISOString()).toBe(end.value.toISOString());
  }
  await page.getByRole('button',{name:'Confirm hold'}).click();
  await expect(bookings).toContainText('upcoming ·');
  expect((await record(driver))[0]).toMatchObject({id:held[0].id,hold_expires_at:null,status:'reserved'});
  // Switch actors using the real UI and verify both private history and
  // concurrent inventory eligibility against the same persisted booking.
  await page.locator('#clear').click();
  await expect(page.locator('#workspace')).toBeHidden();
  await expect(bookings).toBeEmpty();
  await connect(other);
  await expect(bookings).toContainText('No reservations.');
  await search();
  await expect(result).toHaveCount(0);
  await expect(page.locator('#results')).toContainText('No matching available spaces.');
  expect(await record(other)).toHaveLength(0);
  // Reload to eliminate in-memory state, then cancel from persisted history.
  await page.reload();
  await connect(driver);
  await expect(bookings).toContainText('upcoming ·');
  await page.getByRole('button',{name:'Cancel',exact:true}).click();
  await expect(status).toHaveText('Reservation cancelled.');
  await expect(bookings).toContainText('cancelled ·');
  expect((await record(driver))[0]).toMatchObject({id:held[0].id,status:'cancelled'});
  await page.locator('#clear').click();
  await connect(other);
  await search();
  await expect(result).toBeVisible();
  await result.getByRole('button',{name:'Hold space'}).click();
  await expect(bookings).toContainText('held ·');
  await page.getByRole('button',{name:'Confirm hold'}).click();
  await expect(bookings).toContainText('upcoming ·');
  const rebooked=await record(other);
  expect(rebooked).toHaveLength(1);
  expect(rebooked[0]).toMatchObject({status:'reserved',hold_expires_at:null,total_paise:price});
  const {rows:[active]}=await fixtures.query("SELECT count(*)::int AS n FROM bookings WHERE spot_id=$1 AND status='reserved'",[spot.id]);
  expect(active.n).toBe(1);
  expect(errors).toEqual([]);
 }finally{
  try{await app.close();}finally{await Promise.all([api.end(),fixtures.end()]);}
 }
});
