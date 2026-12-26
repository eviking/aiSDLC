import assert from 'node:assert/strict';
import {watchRun} from './public/run-live.js';
const timers=new Map();let serial=0;
const oldSet=globalThis.setInterval,oldClear=globalThis.clearInterval;
globalThis.setInterval=(fn,ms)=>{const id=++serial;timers.set(id,{fn,ms});return id};
globalThis.clearInterval=id=>timers.delete(id);
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const snapshot=(seq,extra={})=>({id:'alpha',seq,status:'waiting_approval',steps:[{stepExecutionId:'kept',status:'waiting_approval',report:{text:'protected-'+seq}}],...extra});
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}};
function harness(useStream=true){
 const reads=[],applied=[],events=[],sources=[],warnings=[],denials=[];
 let displayed=null;
 const watcher=watchRun('alpha',{
  read(path,...args){assert.equal(args.length,0);const d=deferred();reads.push({path,...d});return d.promise},
  stream:useStream?path=>{const s={path,closed:false,close(){this.closed=true}};sources.push(s);return s}:null,
  apply(value){displayed=value;applied.push(value)},append:e=>events.push(e),delayed:(...args)=>warnings.push(args),denied:(...args)=>{displayed=null;denials.push(args)}
 });
 return {watcher,reads,applied,events,sources,warnings,denials,visible:()=>displayed};
}
const send=(s,sequence,runId='alpha')=>s.onmessage({data:JSON.stringify({sequence,runId})});
const resolveRead=async(h,i,value)=>{assert(h.reads[i]);h.reads[i].resolve(value);await flush()};
const rejectRead=async(h,i,status)=>{h.reads[i].reject(Object.assign(Error('SECRET-diagnostic'),{status}));await flush()};
const poll=()=>{const jobs=[...timers.values()].filter(t=>t.ms===1000);assert.equal(jobs.length,1);return jobs[0].fn()};
try{
 const h=harness();h.watcher.refresh();assert.equal(h.reads.length,1);assert.equal(h.reads[0].path,'runs/alpha');
 await resolveRead(h,0,snapshot(1,{status:'running'}));assert.equal(h.sources.length,1);const s=h.sources[0];
 send(s,2);send(s,2);send(s,3);send(s,4);send(s,80,'foreign');send(s,-1);send(s,4.5);
 assert.equal(h.reads.length,2);assert.deepEqual(h.events.map(e=>e.sequence),[2,3,4]);
 await resolveRead(h,1,snapshot(2));assert.equal(h.visible().seq,2);assert.equal(h.reads.length,3);
 await resolveRead(h,2,snapshot(4));assert.equal(h.visible().seq,4);assert.equal(h.visible().steps[0].report.text,'protected-4');assert.equal(h.sources.length,1);
 h.watcher.refresh();await resolveRead(h,3,snapshot(3));assert.equal(h.visible().seq,4);
 for(const [seq,status] of [[5,'interrupted'],[6,'retrying'],[7,'succeeded']]){send(s,seq);await resolveRead(h,h.reads.length-1,snapshot(seq,{status}));assert.equal(h.visible().status,status)}
 h.watcher.refresh();await resolveRead(h,h.reads.length-1,snapshot(7,{removed:7,steps:[],status:'succeeded'}));assert.deepEqual(h.visible().steps,[]);
 h.watcher.refresh();await resolveRead(h,h.reads.length-1,snapshot(7));assert.equal(h.visible().removed,7);
 h.watcher.refresh();const late=h.reads.at(-1);h.watcher.close();late.resolve(snapshot(99));await flush();assert.equal(h.visible().seq,7);assert(s.closed);assert.equal(timers.size,0);
 const before=h.reads.length;send(s,100);h.watcher.refresh();assert.equal(h.reads.length,before);
 for(const status of [401,403,404]){
  const x=harness();x.watcher.refresh();await resolveRead(x,0,snapshot(1));send(x.sources[0],2);x.watcher.failure({status});assert.equal(x.visible(),null);assert.equal(x.denials.length,1);assert(x.sources[0].closed);
  await resolveRead(x,1,snapshot(2));assert.equal(x.visible(),null);assert.equal(x.applied.length,1);assert.deepEqual(x.denials,[[]]);assert.equal(timers.size,0);
  const direct=harness();direct.watcher.refresh();await rejectRead(direct,0,status);assert.equal(direct.denials.length,1);assert.equal(direct.sources.length,0);assert.equal(direct.applied.length,0);
 }
 const switched=harness();switched.watcher.refresh();await resolveRead(switched,0,snapshot(1,{id:'beta'}));assert.equal(switched.denials.length,1);assert.equal(switched.applied.length,0);
 const retry=harness();retry.watcher.refresh();await rejectRead(retry,0,503);assert.deepEqual(retry.warnings,[[]]);assert.equal(retry.denials.length,0);retry.watcher.refresh();await resolveRead(retry,1,snapshot(2));assert.equal(retry.sources.length,1);
 retry.sources[0].onerror();await flush();assert(retry.sources[0].closed);assert.equal(retry.warnings.length,2);await resolveRead(retry,2,snapshot(3));assert.equal(retry.visible().seq,3);
 const request=poll();const overlap=poll();assert.equal(retry.reads.length,4);retry.reads[3].resolve({events:[{sequence:4,runId:'alpha'},{sequence:4,runId:'alpha'}],cursor:4});await Promise.all([request,overlap]);await flush();assert.equal(retry.events.length,1);await resolveRead(retry,4,snapshot(4));assert.equal(retry.visible().seq,4);retry.watcher.close();assert.equal(timers.size,0);
 const revoked=harness(false);revoked.watcher.refresh();await resolveRead(revoked,0,snapshot(1));const outstanding=poll();revoked.watcher.refresh();await rejectRead(revoked,2,403);revoked.reads[1].resolve({events:[{runId:'alpha',sequence:2}],cursor:2});await outstanding;assert.equal(revoked.visible(),null);assert.deepEqual(revoked.events,[]);assert.equal(timers.size,0);
 const expired=harness(false);expired.watcher.refresh();await resolveRead(expired,0,snapshot(3));const first=poll();expired.reads[1].reject({status:410});await first;await flush();assert.equal(expired.reads[2].path,'runs/alpha');await resolveRead(expired,2,snapshot(9));assert.equal(expired.visible().seq,9);
 const resumed=poll();const path=expired.reads[3].path;expired.reads[3].resolve({events:[],cursor:9});await resumed;expired.watcher.close();assert.equal(path,'runs/alpha/events?cursor=9','HTTP 410 must resume from the fresh authorized snapshot');
 assert.equal(timers.size,0);console.log('TEST-004/005/006 refresh ordering, revocation and recovery passed');
}finally{globalThis.setInterval=oldSet;globalThis.clearInterval=oldClear;timers.clear()}