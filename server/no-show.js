export const noShowPolicy=Object.freeze({version:'demo-v1',graceMinutes:15});
export function noShowDecision(booking,now,policy=noShowPolicy){
 const start=Date.parse(booking.starts_at),end=Date.parse(booking.ends_at);
 if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start||!Number.isFinite(now)||
 !Number.isInteger(policy.graceMinutes)||policy.graceMinutes<0||policy.graceMinutes>240) throw new RangeError('Invalid no-show inputs');
 const deadline=start+policy.graceMinutes*60000;
 const result=(eligible,reason)=>({eligible,reason,deadline:new Date(deadline).toISOString(),policyVersion:policy.version});
 if(booking.status!=='reserved'||booking.hold_expires_at!=null)return result(false,'not_confirmed');
 if(booking.checked_in_at!=null)return result(false,'checked_in');
 if(booking.check_in_verified!==true)return result(false,'attendance_unverified');
 if(now>=end)return result(false,'interval_ended');
 if(now<deadline)return result(false,'grace_period');
 return result(true,'unclaimed');
}
