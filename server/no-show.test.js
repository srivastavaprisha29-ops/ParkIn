import {test} from 'node:test';
import assert from 'node:assert/strict';
import {noShowDecision as decide} from './no-show.js';
const start=Date.parse('2030-01-01T10:00:00Z');
const booking={starts_at:new Date(start).toISOString(),ends_at:new Date(start+3600000).toISOString(),status:'reserved',check_in_verified:true};
test('no-show eligibility requires verified attendance and elapsed grace',()=>{
 assert.equal(decide(booking,start+899999).eligible,false);
 assert.equal(decide(booking,start+900000).eligible,true);
 for(const patch of [{check_in_verified:false},{checked_in_at:booking.starts_at},{status:'cancelled'},{hold_expires_at:booking.starts_at}])
 assert.equal(decide({...booking,...patch},start+900000).eligible,false);
 assert.equal(decide(booking,start+3600000).eligible,false);
 assert.equal(decide(booking,start+300000,{version:'test',graceMinutes:5}).eligible,true);
 assert.throws(()=>decide({...booking,starts_at:'invalid'},start),RangeError);
});
