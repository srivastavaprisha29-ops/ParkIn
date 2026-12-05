import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
const execute=promisify(execFile);
let pending,cached,expires=0;
export async function intelligenceDemo(){
 if(cached&&Date.now()<expires)return cached;
 if(!pending)pending=(async()=>{
  const {stdout}=await execute('python3',[fileURLToPath(new URL('../ml/intelligence_demo.py',import.meta.url))],{timeout:15000,maxBuffer:65536});
  const d=JSON.parse(stdout);
  if(d.source!=='synthetic'||d.productionValidated!==false||d.bookingAuthority!==false||!d.monitoring?.signals||!Array.isArray(d.pricingExamples)||!Array.isArray(d.anomalyExamples))throw Error('Invalid demonstration');
  cached={...d,generatedAt:new Date().toISOString()};expires=Date.now()+300000;return cached;
 })().finally(()=>{pending=undefined;});
 return pending;
}
