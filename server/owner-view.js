export const ownerView=()=>`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ParkIn Owner Dashboard</title><style>body{font:16px system-ui;margin:24px auto;max-width:1100px;padding:16px}label{display:block;margin:8px 0}input,select,button{font:inherit;padding:8px;max-width:100%;box-sizing:border-box}input[type=password]{width:100%}section{border:1px solid #aaa;border-radius:8px;padding:16px;margin:16px 0}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}article{padding:10px;border-bottom:1px solid #aaa;overflow-wrap:anywhere}button{margin:4px}progress{width:100%}a{color:inherit}</style><h1>ParkIn owner dashboard</h1><p>Development access only. Booking values are not received payments.</p><label>Authorized access token<input id="auth" type="password" autocomplete="off"></label><label>From (IST)<input id="from" type="date"></label><label>Through (IST)<input id="to" type="date"></label><label>Facility<select id="facility"><option value="">All facilities</option></select></label><button id="load">Refresh dashboard</button><button id="export">Download booking value CSV</button><button id="clear">Clear session</button><a href="/operator">Entry and exit console</a><p id="status" role="status" aria-live="polite"></p><section><h2>Overview</h2><div class="grid" id="overview"></div></section><section><h2>Inventory</h2><div id="inventory"></div></section><section><h2>Facilities and operating hours</h2><div id="facilities"></div></section><section><h2>Reservations</h2><div id="reservations"></div><button id="previous">Previous page</button><button id="next">Next page</button></section><section><h2>Hourly occupancy</h2><div id="occupancy"></div></section><section><h2>Daily booking value</h2><div id="financial"></div></section><script src="/owner-view.js" defer></script></html>`;
export const ownerViewScript=String.raw`
const el=id=>document.getElementById(id);
const sections=['overview','inventory','facilities','reservations','occupancy','financial'];
const money=p=>p==null?'Unavailable':new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(p/100);
const time=t=>new Date(t).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'});
let busy=false,offset=0;
const today=new Date(Date.now()+19800000).toISOString().slice(0,10);
el('from').value=today;el('to').value=today;
function clear(){sections.forEach(id=>el(id).replaceChildren());el('facility').replaceChildren(new Option('All facilities',''));offset=0;}
function line(id,value){const a=document.createElement('article');a.textContent=value;el(id).append(a);}
function render(id,items,fn){el(id).replaceChildren();if(!items.length)line(id,'No records');else items.forEach(x=>line(id,fn(x)));}
function query(){const from=new Date(el('from').value+'T00:00:00+05:30'),to=new Date(new Date(el('to').value+'T00:00:00+05:30').getTime()+86400000);if(!Number.isFinite(+from)||!Number.isFinite(+to)||to<=from||to-from>31*86400000)throw Error('Choose a valid range of up to 31 days.');const q=new URLSearchParams({from:from.toISOString(),to:to.toISOString()});if(el('facility').value)q.set('facilityId',el('facility').value);return q;}
async function request(path){const token=el('auth').value.trim();if(!token)throw Error('Enter an authorized access token.');const r=await fetch(path,{headers:{Authorization:'Bearer '+token},cache:'no-store'});if(!r.ok)throw Error('Request failed ('+r.status+').');return r;}
async function json(path){return (await request(path)).json();}
async function run(task){if(busy)return;busy=true;const controls=[...document.querySelectorAll('input,select,button')];controls.forEach(x=>x.disabled=true);el('status').textContent='Loading…';try{await task();}catch(e){sections.forEach(id=>el(id).replaceChildren());el('status').textContent=e.message;}finally{busy=false;controls.forEach(x=>x.disabled=false);}}
async function load(){const q=query(),selected=el('facility').value;const [inventory,facilities,reservations,occupancy,financial]=await Promise.all([json('/v1/owner/spots'),json('/v1/owner/facilities'),json('/v1/owner/reservations?'+q+'&limit=25&offset='+offset),json('/v1/owner/occupancy?'+q),json('/v1/owner/booking-value?'+q)]);
el('facility').replaceChildren(new Option('All facilities',''),...facilities.facilities.map(f=>new Option(f.name,f.id)));el('facility').value=selected;
render('inventory',inventory.spots.filter(s=>!selected||s.facility_id===selected),s=>s.name+' | '+s.area+' | '+money(s.hourly_rate_paise)+'/hour | '+(s.active?'Active':'Inactive'));
render('facilities',facilities.facilities.filter(f=>!selected||f.id===selected),f=>f.name+' | '+f.address+' | Capacity: '+f.capacity+' | '+JSON.stringify(f.hours));
render('reservations',reservations.reservations,b=>b.spot_name+' | '+time(b.starts_at)+' – '+time(b.ends_at)+' | '+b.lifecycle+' | '+money(b.total_paise));
render('overview',[['Active capacity',occupancy.current.active_capacity],['Reserved now',occupancy.current.reserved_now],['Recorded occupied',occupancy.current.recorded_occupied_now],['Available estimate',occupancy.current.available_now],['Booking value (not payments)',money(financial.summary.booking_value_paise)],['Settled revenue',money(financial.summary.settled_revenue_paise)]],x=>x.join(': '));
render('occupancy',occupancy.hourly,h=>time(h.starts_at)+' | Reserved: '+h.reserved_spots+' | Recorded occupied: '+h.recorded_occupied_spots);
render('financial',financial.daily,d=>d.day+' | '+d.booking_count+' bookings | '+money(d.booking_value_paise));
el('status').textContent='Loaded. Reservation page '+(offset/25+1)+'. Inventory and facility lists may be limited by API.';
}
el('auth').addEventListener('input',()=>{clear();el('status').textContent='';});
el('clear').addEventListener('click',()=>{el('auth').value='';clear();el('status').textContent='Session cleared.';});
el('load').addEventListener('click',()=>{offset=0;run(load);});
el('previous').addEventListener('click',()=>{offset=Math.max(0,offset-25);run(load);});
el('next').addEventListener('click',()=>{offset+=25;run(load);});
el('export').addEventListener('click',()=>run(async()=>{const r=await request('/v1/owner/booking-value?'+query()+'&format=csv');const url=URL.createObjectURL(await r.blob());const a=document.createElement('a');a.href=url;a.download='booking-value.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);el('status').textContent='CSV prepared.';}));
`;
