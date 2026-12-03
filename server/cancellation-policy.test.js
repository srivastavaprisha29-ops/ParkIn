import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cancellationQuote as quote} from './cancellation-policy.js';
const startsAt=3600000,totalPaise=10001;
test('free cutoff inclusive, late fee rounded, arrival excluded',()=>{
 assert.equal(quote({totalPaise,startsAt,now:0}).feePaise,0);
 assert.deepEqual(quote({totalPaise,startsAt,now:1}),{eligible:true,feePaise:2500,refundQuotePaise:7501,policyVersion:'demo-v1'});
 assert.equal(quote({totalPaise,startsAt,now:startsAt}).eligible,false);
 assert.equal(quote({totalPaise,startsAt,now:1,held:true}).refundQuotePaise,0);
 assert.equal(quote({totalPaise:2,startsAt,now:1}).feePaise,1);
 assert.throws(()=>quote({totalPaise:-1,startsAt,now:0}),RangeError);
 assert.equal(quote({totalPaise,startsAt,now:1},{version:'custom',freeBeforeMinutes:0,lateFeeBps:10000}).feePaise,0);
});
