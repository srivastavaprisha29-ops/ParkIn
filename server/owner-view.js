export const ownerView=()=>`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ParkIn Owner Dashboard</title><style>body{font:16px system-ui;margin:24px auto;max-width:1100px;padding:16px}label{display:block;margin:8px 0}input,select,button{font:inherit;padding:8px;max-width:100%;box-sizing:border-box}input[type=password]{width:100%}section{border:1px solid #aaa;border-radius:8px;padding:16px;margin:16px 0}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:12px}article{padding:10px;border-bottom:1px solid #aaa;overflow-wrap:anywhere}button{margin:4px}progress{width:100%}a{color:inherit}</style><h1>ParkIn owner dashboard</h1><p>Development access only. Booking values are not received payments.</p><label>Authorized access token<input id="auth" type="password" autocomplete="off"></label><label>From (IST)<input id="from" type="date"></label><label>Through (IST)<input id="to" type="date"></label><label>Facility<select id="facility"><option value="">All facilities</option></select></label><button id="load">Refresh dashboard</button><button id="export">Download booking value CSV</button><button id="clear">Clear session</button><a href="/operator">Entry and exit console</a><p id="status" role="status" aria-live="polite"></p><section><h2>Overview</h2><div class="grid" id="overview"></div></section><section><h2>Inventory</h2><div id="inventory"></div></section><section><h2>Facilities and operating hours</h2><div id="facilities"></div></section><section><h2>Manage inventory and facilities</h2><form id="manage"><label>Operation<select id="operation"><option value="createSpot">Create parking space</option><option value="updateSpot">Update price and activation</option><option value="extendedRates">Set daily and monthly rates</option><option value="createFacility">Create facility</option><option value="assign">Assign space to facility</option><option value="location">Set facility coordinates</option><option value="hours">Set operating hours</option><option value="closeDay">Close weekday</option><option value="closure">Schedule closure</option><option value="removeClosure">Remove future closure</option></select></label><div id="fields"></div><button>Apply change</button></form><button id="listClosures">List selected facility closures</button><div id="closures"></div></section><section><h2>Reservations</h2><label>Status<select id="reservationStatus"><option value="">All statuses</option><option value="upcoming">upcoming</option><option value="active">active</option><option value="completed">completed</option><option value="cancelled">cancelled</option><option value="held">held</option><option value="expired">expired</option><option value="no_show">no show</option></select></label><div id="calendar" aria-label="Reservation calendar for selected dates"></div><div id="reservations"></div><button id="previous">Previous page</button><button id="next">Next page</button></section><section><h2>Hourly occupancy</h2><div id="occupancy"></div></section><section><h2>Daily booking value</h2><div id="financial"></div></section><section><h2>Synthetic forecasting demonstration</h2><p>Simulated data only. Not facility-specific, not live availability, and not booking advice.</p><button id="forecastLoad">Run forecast demonstration</button><div id="forecast" role="status"></div></section><section><h2>Synthetic monitoring and pricing examples</h2><p>Illustrative policy only. No actual facility assessment or price changes.</p><button id="intelligenceLoad">Run monitoring demonstration</button><div id="intelligence" role="status"></div></section><script src="/owner-view.js" defer></script></html>`;
export const ownerViewScript=String.raw`
const el=id=>document.getElementById(id);
const sections=['calendar','overview','inventory','facilities','reservations','occupancy','financial','forecast','intelligence'];
const money=p=>p==null?'Unavailable':new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(p/100);
const time=t=>new Date(t).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'});
let busy=false,offset=0,ownedSpots=[],ownedFacilities=[],hasNext=false;
const today=new Date(Date.now()+19800000).toISOString().slice(0,10);
el('from').value=today;el('to').value=today;
function clear(){ownedSpots=[];ownedFacilities=[];el('closures').replaceChildren();sections.forEach(id=>el(id).replaceChildren());el('facility').replaceChildren(new Option('All facilities',''));offset=0;hasNext=false;buildFields();syncControls();}
function line(id,value){const a=document.createElement('article');a.textContent=value;el(id).append(a);}
function render(id,items,fn){el(id).replaceChildren();if(!items.length)line(id,'No records');else items.forEach(x=>line(id,fn(x)));}
function query(){const from=new Date(el('from').value+'T00:00:00+05:30'),to=new Date(new Date(el('to').value+'T00:00:00+05:30').getTime()+86400000);if(!Number.isFinite(+from)||!Number.isFinite(+to)||to<=from||to-from>31*86400000)throw Error('Choose a valid range of up to 31 days.');const q=new URLSearchParams({from:from.toISOString(),to:to.toISOString()});if(el('facility').value)q.set('facilityId',el('facility').value);return q;}
async function request(path,method='GET',body){const token=el('auth').value.trim();if(!token)throw Error('Enter an authorized access token.');const r=await fetch(path,{method,headers:{Authorization:'Bearer '+token,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)}),cache:'no-store'});if(!r.ok)throw Error('Request failed ('+r.status+').');return r;}
async function json(path){return (await request(path)).json();}
function syncControls(){el('previous').disabled=busy||offset===0;el('next').disabled=busy||!hasNext;}
async function run(task){if(busy)return;busy=true;const controls=[...document.querySelectorAll('input,select,button')];controls.forEach(x=>x.disabled=true);el('status').textContent='Loading…';try{await task();}catch(e){clear();el('status').textContent=e.message;}finally{busy=false;controls.forEach(x=>x.disabled=false);syncControls();}}
async function load(){const q=query(),selected=el('facility').value;const [inventory,facilities,reservations,occupancy,financial]=await Promise.all([json('/v1/owner/spots'),json('/v1/owner/facilities'),json('/v1/owner/reservations?'+q+'&limit=25&offset='+offset+(el('reservationStatus').value?'&status='+encodeURIComponent(el('reservationStatus').value):'')),json('/v1/owner/occupancy?'+q),json('/v1/owner/booking-value?'+q)]);
ownedSpots=inventory.spots;ownedFacilities=facilities.facilities;buildFields();el('facility').replaceChildren(new Option('All facilities',''),...facilities.facilities.map(f=>new Option(f.name,f.id)));el('facility').value=selected;
render('inventory',inventory.spots.filter(s=>!selected||s.facility_id===selected),s=>s.name+' | '+s.area+' | '+money(s.hourly_rate_paise)+'/hour | '+(s.active?'Active':'Inactive'));
render('facilities',facilities.facilities.filter(f=>!selected||f.id===selected),f=>f.name+' | '+f.address+' | Capacity: '+f.capacity+' | '+JSON.stringify(f.hours));
render('reservations',reservations.reservations,b=>b.spot_name+' | '+time(b.starts_at)+' – '+time(b.ends_at)+' | '+b.lifecycle+' | '+money(b.total_paise));
hasNext=reservations.reservations.length===25;renderCalendar(reservations.reservations);render('overview',[['Active capacity',occupancy.current.active_capacity],['Reserved now',occupancy.current.reserved_now],['Recorded occupied',occupancy.current.recorded_occupied_now],['Available estimate',occupancy.current.available_now],['Booking value (not payments)',money(financial.summary.booking_value_paise)],['Settled revenue',money(financial.summary.settled_revenue_paise)]],x=>x.join(': '));
renderBars('occupancy',occupancy.hourly,h=>time(h.starts_at),[['Reserved','reserved_spots'],['Recorded occupied','recorded_occupied_spots']],v=>String(v));
renderBars('financial',financial.daily,d=>d.day,[['Booking value','booking_value_paise']],money);
el('status').textContent='Loaded. Reservation page '+(offset/25+1)+'. Inventory and facility lists may be limited by API.';
}
el('auth').addEventListener('input',()=>{clear();el('status').textContent='';});
el('clear').addEventListener('click',()=>{el('auth').value='';clear();el('status').textContent='Session cleared.';});
el('load').addEventListener('click',()=>{offset=0;run(load);});
el('previous').addEventListener('click',()=>{offset=Math.max(0,offset-25);run(load);});
el('next').addEventListener('click',()=>{if(!hasNext)return;offset+=25;run(load);});
el('export').addEventListener('click',()=>run(async()=>{const r=await request('/v1/owner/booking-value?'+query()+'&format=csv');const url=URL.createObjectURL(await r.blob());const a=document.createElement('a');a.href=url;a.download='booking-value.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);el('status').textContent='CSV prepared.';}));

const definitions={
 location:[['facilityId','Facility','facility'],['latitude','Latitude','coordinate'],['longitude','Longitude','coordinate']],
 createSpot:[['name','Name'],['area','Area'],['vehicle','Vehicle','vehicle'],['rate','Hourly rate (paise)','number']],
 extendedRates:[['spot','Parking space','spot'],['daily','Daily rate (paise; blank disables)'],['monthly','Monthly rate (paise; blank disables)']],
 updateSpot:[['spot','Parking space','spot'],['rate','Hourly rate (paise)','number'],['active','Activation','active']],
 createFacility:[['name','Facility name'],['address','Address'],['amenities','Amenities (comma separated: covered, ev, accessible, security)','optional']],
 assign:[['spot','Parking space','spot'],['facilityId','Facility','facility']],
 hours:[['facilityId','Facility','facility'],['weekday','ISO weekday (1–7)','number'],['open','Opening minute (0–1439)','number'],['close','Closing minute (1–1440)','number']],
 closeDay:[['facilityId','Facility','facility'],['weekday','ISO weekday (1–7)','number']],
 closure:[['facilityId','Facility','facility'],['start','Start (IST)','datetime-local'],['end','End (IST)','datetime-local'],['reason','Reason']],
 removeClosure:[['facilityId','Facility','facility'],['closureId','Closure UUID']]
};
function buildFields(){
 const root=el('fields');root.replaceChildren();
 for(const [key,label,type] of definitions[el('operation').value]){
  const l=document.createElement('label');l.textContent=label;
  const choices={spot:ownedSpots.map(s=>[s.id,s.name]),facility:ownedFacilities.map(f=>[f.id,f.name]),vehicle:[['Car','Car'],['Two-wheeler','Two-wheeler']],active:[['true','Active'],['false','Inactive']]};
  const input=document.createElement(choices[type]?'select':'input');input.name=key;input.required=type!=='optional';
  if(choices[type]){input.append(new Option('Select…',''),...choices[type].map(([v,n])=>new Option(n,v)));}else{input.type=type==='optional'?'text':type||'text';if(type==='coordinate'){input.type='number';input.step='any';input.min=key==='latitude'?'-90':'-180';input.max=key==='latitude'?'90':'180';}if(type==='number'){input.min='0';input.step='1';}}
  l.append(input);root.append(l);
 }
}
el('operation').addEventListener('change',buildFields);buildFields();syncControls();
el('manage').addEventListener('submit',e=>{
 e.preventDefault();const v=Object.fromEntries(new FormData(e.target));const op=el('operation').value;
 if(!confirm('Apply this change?'))return;
 run(async()=>{
  let path,method='POST',body;const spot=encodeURIComponent(v.spot||''),fac=encodeURIComponent(v.facilityId||'');
  switch(op){
   case 'createSpot':path='/v1/owner/spots';body={name:v.name,area:v.area,vehicle:v.vehicle,hourlyRatePaise:Number(v.rate)};break;
   case 'extendedRates':{const parse=x=>{if(!x.trim())return null;const n=Number(x);if(!Number.isInteger(n)||n<0||n>100000000)throw Error('Invalid rate');return n;};path='/v1/owner/spots/'+spot+'/extended-rates';method='PUT';body={daily:parse(v.daily),monthly:parse(v.monthly)};break;}
   case 'updateSpot':path='/v1/owner/spots/'+spot;method='PUT';body={hourlyRatePaise:Number(v.rate),active:v.active==='true'};break;
   case 'createFacility':path='/v1/owner/facilities';body={name:v.name,address:v.address,amenities:v.amenities.split(',').map(x=>x.trim()).filter(Boolean)};break;
   case 'location':path='/v1/owner/facilities/'+fac+'/location';method='PUT';body={latitude:Number(v.latitude),longitude:Number(v.longitude)};break;
   case 'assign':path='/v1/owner/spots/'+spot+'/facility';method='PUT';body={facilityId:v.facilityId};break;
   case 'hours':path='/v1/owner/facilities/'+fac+'/hours';method='PUT';body={weekday:Number(v.weekday),opensMinute:Number(v.open),closesMinute:Number(v.close)};break;
   case 'closeDay':path='/v1/owner/facilities/'+fac+'/hours/'+encodeURIComponent(v.weekday);method='DELETE';break;
   case 'closure':path='/v1/owner/facilities/'+fac+'/closures';body={start:new Date(v.start+'+05:30').toISOString(),end:new Date(v.end+'+05:30').toISOString(),reason:v.reason};break;
   case 'removeClosure':path='/v1/owner/facilities/'+fac+'/closures/'+encodeURIComponent(v.closureId);method='DELETE';break;
   default:throw Error('Unknown operation');
  }
  await request(path,method,body);
  el('closures').replaceChildren();
  try{await load();el('status').textContent='Change saved. Dashboard refreshed.';}catch{clear();el('status').textContent='Change saved; refresh failed. Do not repeat the change blindly.';}
 });
});
el('listClosures').addEventListener('click',()=>run(async()=>{
 const id=el('facility').value;if(!id)throw Error('Select a facility first.');
 const data=await json('/v1/owner/facilities/'+encodeURIComponent(id)+'/closures');
 render('closures',data.closures,x=>x.id+' | '+time(x.starts_at)+' – '+time(x.ends_at)+' | '+x.reason);
 el('status').textContent='Closures loaded.';
}));

function renderCalendar(bookings){
 const root=el('calendar');root.replaceChildren();
 const note=document.createElement('p');note.textContent='Calendar shows the current reservation page (up to 25 records). Select a date to narrow the report.';root.append(note);
 const grid=document.createElement('div');grid.className='grid';root.append(grid);
 const first=new Date(el('from').value+'T00:00:00+05:30'),last=new Date(el('to').value+'T00:00:00+05:30');
 for(let t=+first;t<=+last;t+=86400000){
  const day=new Date(t+19800000).toISOString().slice(0,10);
  const card=document.createElement('article'),button=document.createElement('button');button.type='button';button.textContent=day;
  button.addEventListener('click',()=>{if(busy)return;el('from').value=day;el('to').value=day;offset=0;run(load);});card.append(button);
  const matches=bookings.filter(b=>Date.parse(b.starts_at)<t+86400000&&Date.parse(b.ends_at)>t);
  for(const b of matches){const p=document.createElement('p');p.textContent=b.spot_name+' | '+b.lifecycle+' | '+time(b.starts_at);card.append(p);}
  if(!matches.length){const p=document.createElement('p');p.textContent='No records on this page';card.append(p);}
  grid.append(card);
 }
}
function renderBars(id,items,label,series,format){
 const root=el(id);root.replaceChildren();
 if(!items.length){line(id,'No records');return;}
 const max=Math.max(1,...items.flatMap(x=>series.map(s=>Number(x[s[1]])||0)));
 for(const item of items){
  const row=document.createElement('article'),heading=document.createElement('strong');heading.textContent=label(item);row.append(heading);
  for(const [name,key] of series){const value=Number(item[key])||0;const l=document.createElement('label');l.textContent=name+': '+format(value);const bar=document.createElement('meter');bar.min=0;bar.max=max;bar.value=value;bar.style.width='100%';l.append(bar);row.append(l);}
  root.append(row);
 }
 const peak=items.reduce((a,b)=>Number(b[series[0][1]])>Number(a[series[0][1]])?b:a);
 const p=document.createElement('p');p.textContent='Peak '+series[0][0].toLowerCase()+': '+label(peak)+' — '+format(Number(peak[series[0][1]]));root.prepend(p);
}
el('reservationStatus').addEventListener('change',()=>{offset=0;run(load);});
el('forecastLoad').addEventListener('click',()=>run(async()=>{
 const token=el('auth').value;el('forecast').replaceChildren();
 try{
 const d=await json('/v1/owner/forecast-demo');
 if(el('auth').value!==token)return;
 if(d.source!=='synthetic'||d.productionValidated!==false||d.bookingAuthority!==false||!Array.isArray(d.forecasts))throw Error('Invalid demonstration');
 line('forecast','Synthetic demonstration generated '+time(d.generatedAt)+'. Not live or facility-specific.');
 for(const target of ['occupied','demand']){
 const rows=d.forecasts.filter(x=>x.target===target);
 const max=Math.max(1,...rows.map(x=>x.upper));
 for(const x of rows){
 const a=document.createElement('article');a.textContent=target+' | '+x.horizon_hours+'h | '+x.model+' | '+x.prediction.toFixed(1)+' (interval '+x.lower.toFixed(1)+'–'+x.upper.toFixed(1)+')';
 const meter=document.createElement('meter');meter.min=0;meter.max=max;meter.value=x.prediction;meter.setAttribute('aria-label',target+' predicted value');meter.style.width='100%';a.append(meter);el('forecast').append(a);
 }
 }
 el('status').textContent='Synthetic forecast loaded.';
 }catch(e){if(el('auth').value!==token)return;line('forecast','Forecast unavailable. Reservation and reporting functions remain independent.');el('status').textContent='Forecast unavailable.';}
}));
el('intelligenceLoad').addEventListener('click',()=>run(async()=>{
 const token=el('auth').value;el('intelligence').replaceChildren();
 try{
 const d=await json('/v1/owner/intelligence-demo');
 if(el('auth').value!==token)return;
 if(d.source!=='synthetic'||d.productionValidated!==false||d.bookingAuthority!==false)throw Error('Invalid demonstration');
 line('intelligence','Synthetic examples generated '+time(d.generatedAt));
 for(const [target,s] of Object.entries(d.monitoring.signals))line('intelligence',target+' relative mean shift: '+(s.relative_shift*100).toFixed(1)+'% | '+(s.review_required?'Review required':'No threshold breach'));
 for(const p of d.pricingExamples)line('intelligence','Illustrative base '+money(p.base_paise)+' → '+money(p.suggested_paise)+'; no automatic change');
 for(const a of d.anomalyExamples)line('intelligence','Example observation '+a.observed+' | '+(a.requires_review?'Review required':'Within interval')+' | No fraud determination');
 el('status').textContent='Synthetic monitoring loaded.';
 }catch{if(el('auth').value!==token)return;line('intelligence','Demonstration unavailable. Core operations unaffected.');el('status').textContent='Demonstration unavailable.';}
}));
window.addEventListener('pagehide',()=>{el('auth').value='';clear();});
`;

