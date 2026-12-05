import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
const execute=promisify(execFile);
let pending;
let cached;
export async function demoForecast(){
 if(cached&&Date.now()-Date.parse(cached.generatedAt)<300000)return cached;
 cached=undefined;
 if(!pending)pending=(async()=>{
   const {stdout}=await execute('python3',[fileURLToPath(new URL('../ml/serving.py',import.meta.url))],{timeout:15000,maxBuffer:65536});
   const rows=JSON.parse(stdout);
   if(!Array.isArray(rows)||rows.length!==6||rows.some(x=>x.source!=='synthetic'||x.production_validated!==false||x.booking_authority!==false||!Number.isFinite(x.prediction)||!Number.isFinite(x.lower)||!Number.isFinite(x.upper)||x.lower>x.prediction||x.upper<x.prediction))throw Error('Invalid forecast');
   cached={source:'synthetic',productionValidated:false,bookingAuthority:false,generatedAt:new Date().toISOString(),forecasts:rows};
   return cached;
 })().finally(()=>{pending=undefined;});
 return pending;
}
