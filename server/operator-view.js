export const operatorView=()=>`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ParkIn Operator</title><style>body{font:16px system-ui;max-width:760px;margin:24px auto;padding:16px}label,input,button{display:block;margin:8px 0}input{box-sizing:border-box;width:100%;padding:10px}button{padding:10px}article{border:1px solid #aaa;padding:12px;margin:12px 0}button:disabled{opacity:.5}</style><h1>ParkIn operator console</h1><p>Development console. Use an authorized access token. No credentials are saved.</p><label>Access token<input id="auth" type="password" autocomplete="off"></label><form id="redeem"><label>Scanned QR token<input id="pass" type="password" autocomplete="off" required minlength="43" maxlength="43"></label><button>Redeem parking pass</button></form><form id="attendance"><label>Booking UUID<input id="booking" required></label><button name="action" value="checked_in">Manual check-in</button><button name="action" value="no_show">Record no-show</button><button name="action" value="checkout">Check out</button></form><button id="refresh">Refresh today's sessions (IST)</button><p id="status" role="status" aria-live="polite"></p><h2>Open extended visits</h2><section id="openVisits"></section><section id="sessions" aria-label="Today's sessions"></section><script src="/operator-view.js" defer></script></html>`;
export const operatorViewScript=String.raw`
const el=id=>document.getElementById(id);
let busy=false;
async function run(task){
 if(busy)return;
 busy=true;
 const controls=[...document.querySelectorAll('input,button')];
 controls.forEach(x=>x.disabled=true);
 try{await task();}catch(e){el('status').textContent=e.message;}finally{busy=false;controls.forEach(x=>x.disabled=false);}
}
async function request(path,body){
 const token=el('auth').value.trim();
 if(!token)throw Error('Enter an authorized access token.');
 const response=await fetch(path,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+token,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)}),cache:'no-store'});
 if(!response.ok)throw Error(response.status===401?'Authentication failed.':response.status===409?'Operation rejected: verify ownership and booking status.':'Request failed ('+response.status+').');
 return response.json();
}
async function refresh(){
 const day=new Date(Date.now()+19800000).toISOString().slice(0,10);
 const from=new Date(day+'T00:00:00+05:30');
 const to=new Date(from.getTime()+86400000);
 const q=new URLSearchParams({from:from.toISOString(),to:to.toISOString(),limit:'100'});
 const [data,open]=await Promise.all([request('/v1/owner/reservations?'+q),request('/v1/operator/open-visits')]);
 el('openVisits').replaceChildren();
 for(const v of open.visits){
 const card=document.createElement('article');card.textContent=v.spot_name+' | '+new Date(v.entered_at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'});
 const button=document.createElement('button');button.textContent='Check out visit';button.addEventListener('click',()=>{if(confirm('Confirm checkout?'))run(async()=>{await request('/v1/operator/bookings/'+encodeURIComponent(v.booking_id)+'/visits/'+encodeURIComponent(v.visit_id)+'/exit',{});await refresh();});});card.append(button);el('openVisits').append(card);
 }
 el('sessions').replaceChildren();
 for(const b of data.reservations){
  const card=document.createElement('article');
  card.textContent=b.spot_name+' | '+b.lifecycle+' | '+new Date(b.starts_at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})+' | '+(b.attendance||'Not recorded')+' | '+b.booking_id;
  el('sessions').append(card);
 }
 el('status').textContent=data.reservations.length+' sessions shown (maximum 100).';
}
el('auth').addEventListener('input',()=>{el('sessions').replaceChildren();el('openVisits').replaceChildren();el('status').textContent='';el('pass').value='';el('booking').value='';});
el('refresh').addEventListener('click',()=>run(refresh));
el('redeem').addEventListener('submit',e=>{e.preventDefault();run(async()=>{const token=el('pass').value.trim();el('pass').value='';await request('/v1/operator/pass/redeem',{token});await refresh();el('status').textContent='Pass redeemed. Check-in recorded.';});});
el('attendance').addEventListener('submit',e=>{e.preventDefault();const action=e.submitter?.value;const id=el('booking').value.trim();if(!['checked_in','no_show','checkout'].includes(action))return;if(!confirm('Confirm '+action+' for this booking?'))return;run(async()=>{await request('/v1/operator/bookings/'+encodeURIComponent(id)+(action==='checkout'?'/checkout':'/attendance'),action==='checkout'?{}:{decision:action});el('status').textContent='Operation recorded: '+action;});});
`;
