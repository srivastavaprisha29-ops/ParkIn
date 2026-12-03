// Quotes only: no payment has been collected or refunded.
export const defaultPolicy=Object.freeze({version:'demo-v1',freeBeforeMinutes:60,lateFeeBps:2500});
export function cancellationQuote({totalPaise,startsAt,now,held=false},policy=defaultPolicy){
 if(!Number.isSafeInteger(totalPaise)||totalPaise<0||totalPaise>4000000||
 !Number.isFinite(startsAt)||!Number.isFinite(now)||typeof held!=='boolean'||
 !Number.isSafeInteger(policy.freeBeforeMinutes)||policy.freeBeforeMinutes<0||
 !Number.isInteger(policy.lateFeeBps)||policy.lateFeeBps<0||policy.lateFeeBps>10000||
 typeof policy.version!=='string'||!policy.version) throw new RangeError('Invalid cancellation input');
 if(now>=startsAt)return {eligible:false,reason:'arrival_started',policyVersion:policy.version};
 const fee=held||startsAt-now>=policy.freeBeforeMinutes*60000?0:Math.floor((totalPaise*policy.lateFeeBps+5000)/10000);
 return {eligible:true,feePaise:fee,refundQuotePaise:held?0:totalPaise-fee,policyVersion:policy.version};
}
