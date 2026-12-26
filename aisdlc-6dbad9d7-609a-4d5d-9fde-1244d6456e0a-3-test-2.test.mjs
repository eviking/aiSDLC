import assert from 'node:assert/strict';
import {watchRun} from './public/run-live.js';
import {project,nodeDetail} from './public/graph.js';
const timers=new Map(),saved=[globalThis.setInterval,globalThis.clearInterval];let serial=0;
globalThis.setInterval=(fn,ms)=>{timers.set(++serial,{fn,ms});return serial};globalThis.clearInterval=id=>timers.delete(id);
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const snapshot=(seq,status='waiting_approval',id='alpha')=>({id,seq,status:'waiting_approval',index:0,stages:[{id:'review',dependsOn:[]}],steps:[{stepExecutionId:'selected',stage:'review',role:'reviewer',status,attempt:1,cycle:0,report:{text:'PRIVATE-'+id+'-'+seq+'!'}}],gates:[],artifacts:[]});
function harness(id='alpha',live=true){const reads=[],streams=[],events=[],warnings=[],denials=[],applied=[];let visible=null,selection;
 const w=watchRun(id,{read(path,...extra){assert.equal(extra.length,0);let resolve,reject;const p=new Promise((a,b)=>{resolve=a;reject=b});reads.push({path,resolve,reject});return p},stream:live?path=>{const s={path,closed:false,close(){this.closed=true}};streams.push(s);return s}:null,apply(run){const graph=project(run);selection??=[...graph.nodes.keys()][0];const n=graph.nodes.get(selection);visible={seq:run.seq,state:n?.state,detail:n?nodeDetail(n,String):null};applied.push(visible)},append:e=>events.push(e.sequence),delayed:(...args)=>warnings.push(args),denied:(...args)=>{visible=null;selection=undefined;denials.push(args)}});
 return {w,reads,streams,events,warnings,denials,applied,visible:()=>visible};}
async function answer(h,value){const r=h.reads.shift();assert(r);assert(!r.path.includes('/events'));r.resolve(value);await flush()}
async function fail(h,status){const r=h.reads.shift();assert(r);r.reject(Object.assign(Error('PRIVATE-diagnostic'),{status}));await flush()}
const send=(s,sequence,runId='alpha')=>s.onmessage({data:JSON.stringify({sequence,runId})});
const poll=()=>{const active=[...timers.values()].filter(t=>t.ms===1000);assert.equal(active.length,1);return active[0].fn()};
try{
 const h=harness();h.w.refresh();await answer(h,snapshot(1,'running'));const s=h.streams[0];assert.equal(h.streams.length,1);assert.equal(h.visible().state,'running');
 for(const n of [2,2,3,4,-1,4.5,Number.MAX_SAFE_INTEGER+1])send(s,n);send(s,100,'foreign');assert.deepEqual(h.events,[2,3,4]);assert.equal(h.reads.length,1);
 await answer(h,snapshot(2,'interrupted'));assert.equal(h.visible().state,'interrupted');assert.equal(h.reads.length,1);await answer(h,snapshot(4,'retrying'));assert.equal(h.visible().state,'retrying');assert.match(h.visible().detail,/PRIVATE-alpha-4!/);assert.equal(h.reads.length,0);
 h.w.refresh();await answer(h,snapshot(3,'failed'));assert.equal(h.visible().seq,4);assert.equal(h.streams.length,1);
 send(s,5);const late=h.reads.shift();h.w.close();assert(s.closed);assert.equal(timers.size,0);
 const next=harness('beta');next.w.refresh();await answer(next,snapshot(1,'succeeded','beta'));late.resolve(snapshot(5,'failed'));send(s,6);await flush();assert.equal(h.visible().seq,4);assert.equal(next.visible().state,'succeeded');assert.doesNotMatch(next.visible().detail,/alpha/);next.w.close();
 for(const status of [401,403,404]){const x=harness();x.w.refresh();await answer(x,snapshot(1));send(x.streams[0],2);const pending=x.reads.shift();x.w.failure({status,message:'PRIVATE-denied'});assert.equal(x.visible(),null);assert.deepEqual(x.denials,[[]]);assert(x.streams[0].closed);pending.resolve(snapshot(99));await flush();assert.equal(x.visible(),null);assert.equal(x.applied.length,1);assert.equal(timers.size,0);x.w.refresh();assert.equal(x.reads.length,0);
 const direct=harness();direct.w.refresh();await fail(direct,status);assert.deepEqual(direct.denials,[[]]);assert.equal(direct.applied.length,0);assert.equal(direct.streams.length,0)}
 const mismatch=harness();mismatch.w.refresh();await answer(mismatch,snapshot(1,'running','foreign'));assert.deepEqual(mismatch.denials,[[]]);assert.equal(mismatch.visible(),null);
 const retry=harness();retry.w.refresh();await fail(retry,503);assert.deepEqual(retry.warnings,[[]]);assert.equal(retry.denials.length,0);retry.w.refresh();await answer(retry,snapshot(3));retry.streams[0].onerror();await flush();assert(retry.streams[0].closed);await answer(retry,snapshot(4));assert.equal(retry.visible().seq,4);
 const tick=poll();await poll();assert.equal(retry.reads.length,1);const req=retry.reads.shift();req.reject({status:410});await tick;await flush();assert.equal(retry.reads.length,1);await fail(retry,503);assert.equal(retry.visible().seq,4);assert.equal(timers.size,0);retry.w.refresh();await answer(retry,snapshot(9));assert.equal(retry.visible().seq,9);
 const resumed=poll(),eventRead=retry.reads.shift();assert.equal(eventRead.path,'runs/alpha/events?cursor=9');eventRead.resolve({events:[{runId:'alpha',sequence:10},{runId:'alpha',sequence:10}],cursor:10});await resumed;await flush();assert.deepEqual(retry.events,[10]);assert.equal(retry.reads.length,1);await answer(retry,snapshot(10,'succeeded'));assert.equal(retry.visible().state,'succeeded');
 retry.w.refresh();await answer(retry,{...snapshot(10),removed:10,steps:[]});assert.equal(retry.visible().detail,null);retry.w.refresh();await answer(retry,snapshot(10));assert.equal(retry.visible().detail,null);retry.w.close();assert.equal(timers.size,0);
 const revoked=harness('alpha',false);revoked.w.refresh();await answer(revoked,snapshot(1));const outstanding=poll(),events=revoked.reads.shift();revoked.w.refresh();await fail(revoked,403);events.resolve({events:[{runId:'alpha',sequence:2}],cursor:2});await outstanding;assert.equal(revoked.visible(),null);assert.deepEqual(revoked.events,[]);assert.equal(timers.size,0);
 console.log('TEST-004 TEST-005 TEST-006 refresh, selection, expiry, recovery and revocation passed');
}finally{[globalThis.setInterval,globalThis.clearInterval]=saved;timers.clear()}