import {createHmac,timingSafeEqual} from 'node:crypto';
export function verifyWebhook(raw,signature,secret){
 if(!Buffer.isBuffer(raw)||typeof secret!=='string'||!secret||typeof signature!=='string'||! /^[a-f0-9]{64}$/i.test(signature))return false;
 const expected=createHmac('sha256',secret).update(raw).digest();
 return timingSafeEqual(expected,Buffer.from(signature,'hex'));
}
export function razorpayAdapter({keyId,keySecret,fetchImpl=fetch}={}){
 if(!keyId||!keySecret)throw Error('Payment provider not configured');
 return {async createOrder({amount,receipt}){
 if(!Number.isSafeInteger(amount)||amount<=0||typeof receipt!=='string'||! /^[a-zA-Z0-9_-]{1,40}$/.test(receipt))throw Error('Invalid order');
 const res=await fetchImpl('https://api.razorpay.com/v1/orders',{method:'POST',headers:{Authorization:'Basic '+Buffer.from(keyId+':'+keySecret).toString('base64'),'Content-Type':'application/json'},body:JSON.stringify({amount,currency:'INR',receipt}),signal:AbortSignal.timeout(10000)});
 if(!res.ok)throw Error('Provider order failed');
 const order=await res.json();
 if(typeof order.id!=='string'||!order.id.startsWith('order_')||order.amount!==amount||order.currency!=='INR'||order.receipt!==receipt)throw Error('Provider response mismatch');
 return {id:order.id,amount:order.amount,currency:order.currency,receipt:order.receipt};
 }};
}
