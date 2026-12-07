import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {verifyWebhook,razorpayAdapter} from './payment-provider.js';
test('webhook signature verifies exact raw bytes and rejects tampering',()=>{
 const raw=Buffer.from('{"event":"payment.captured"}'),secret='test-only';
 const sig=createHmac('sha256',secret).update(raw).digest('hex');
 assert.equal(verifyWebhook(raw,sig,secret),true);
 assert.equal(verifyWebhook(Buffer.concat([raw,Buffer.from(' ')]),sig,secret),false);
 assert.equal(verifyWebhook(raw,'bad',secret),false);
 assert.equal(verifyWebhook(raw,sig,''),false);
});
test('order adapter fails closed and checks provider response',async()=>{
 assert.throws(()=>razorpayAdapter(),/not configured/);
 const adapter=razorpayAdapter({keyId:'test',keySecret:'test',fetchImpl:async(url,opts)=>{assert.equal(url,'https://api.razorpay.com/v1/orders');assert.deepEqual(JSON.parse(opts.body),{amount:5000,currency:'INR',receipt:'fixture'});return {ok:true,json:async()=>({id:'order_fixture',amount:5000,currency:'INR',receipt:'fixture'})};}});
 assert.equal((await adapter.createOrder({amount:5000,receipt:'fixture'})).id,'order_fixture');
 await assert.rejects(adapter.createOrder({amount:0,receipt:'fixture'}));
 const bad=razorpayAdapter({keyId:'test',keySecret:'test',fetchImpl:async()=>({ok:true,json:async()=>({id:'order_fixture',amount:1,currency:'INR',receipt:'fixture'})})});
 await assert.rejects(bad.createOrder({amount:5000,receipt:'fixture'}),/mismatch/);
});
