export function passView(){
 return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ParkIn digital pass</title><style>body{font:1rem system-ui;max-width:28rem;margin:2rem auto;padding:1rem}button,input{font:inherit;padding:.7rem;margin:.4rem 0;max-width:100%}img{width:100%;max-width:320px}label{display:block} [hidden]{display:none}</style><h1>Digital parking pass</h1><p>Authenticated API preview. Use your reservation ID and access token. Credentials stay in this page's memory.</p><label>Reservation ID<input id="booking" autocomplete="off"></label><label>Access token<input id="auth" type="password" autocomplete="off"></label><button id="issue">Generate / refresh pass</button><button id="revoke">Revoke pass</button><p id="status" role="status"></p><img id="qr" alt="Parking entry QR code" hidden><script src="/pass-view.js" defer></script></html>`;
}
export const passViewScript=`
const el=id=>document.getElementById(id);
let expires=0,busy=false;
function clear(){expires=0;el('qr').hidden=true;el('qr').removeAttribute('src');}
async function action(method){
 if(busy)return;
 busy=true;el('issue').disabled=el('revoke').disabled=true;clear();
 try{
 const id=el('booking').value.trim();
 if(!/^[a-fA-F0-9-]{36}$/.test(id))throw Error('Enter a reservation ID');
 const res=await fetch('/v1/bookings/'+encodeURIComponent(id)+'/pass',{method,headers:{Authorization:'Bearer '+el('auth').value},cache:'no-store'});
 if(!res.ok)throw Error('Pass request rejected');
 const data=await res.json();
 if(method==='DELETE'){el('status').textContent='Pass revoked';return;}
 if(typeof data.qr!=='string'||!data.qr.startsWith('data:image/png;base64,'))throw Error('QR unavailable');
 expires=Date.parse(data.expiresAt);
 if(!Number.isFinite(expires)||expires<=Date.now())throw Error('Pass expired');
 el('qr').src=data.qr;el('qr').hidden=false;tick();
 }catch(e){clear();el('status').textContent=e.message;}finally{busy=false;el('issue').disabled=el('revoke').disabled=false;}
}
function tick(){if(!expires)return;const seconds=Math.ceil((expires-Date.now())/1000);if(seconds<=0){clear();el('status').textContent='Pass expired';return;}el('status').textContent='Expires in '+Math.floor(seconds/60)+'m '+seconds%60+'s';}
el('issue').onclick=()=>action('POST');el('revoke').onclick=()=>action('DELETE');
for(const id of ['booking','auth'])el(id).addEventListener('input',()=>{clear();el('status').textContent='Generate a new pass';});
setInterval(tick,1000);
`;
