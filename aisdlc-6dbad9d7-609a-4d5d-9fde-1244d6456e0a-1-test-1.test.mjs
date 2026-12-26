import assert from 'node:assert/strict';
import {watchRun} from './public/run-live.js';
const oldSet=globalThis.setInterval,oldClear=globalThis.clearInterval;
const timers=new Map();let serial=0;
globalThis.setInterval=(fn,ms)=>{const id=++serial;timers.set(id,{fn,ms});return id};
globalThis.clearInterval=id=>timers.delete(id);
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const snapshot=(seq,extra={})=>({id:'alpha',seq,status:'waiting_approval',steps:[{stepExecutionId:'kept',status:'waiting_approval',report:{text:'PRIVATE-'+seq}}],...extra});
function harness(){
 const reads=[],applied=[],warnings=[],denials=[],events=[];let visible=null;
 const watcher=watchRun('alpha',{stream:null,read(path,...args){assert.equal(args.length,0);let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});reads.push({path,resolve,reject});return promise},apply(r){visible=r;applied.push(r)},append(e){events.push(e)},delayed(...args){warnings.push(args)},denied(...args){visible=null;denials.push(args)}});
 return {watcher,reads,applied,warnings,denials,events,visible:()=>visible};
}
const pollers=()=>[...timers.values()].filter(t=>t.ms===1000);
function poll(){const jobs=pollers();assert.equal(jobs.length,1,'Expected one active polling subscription');return jobs[0].fn()}
async function answer(h,value){const req=h.reads.shift();assert(req);assert.equal(req.path,'runs/alpha');req.resolve(value);await flush()}
async function fail(h,status){const req=h.reads.shift();assert(req);req.reject(Object.assign(Error('PRIVATE-error'),{status}));await flush()}
async function start(){const h=harness();h.watcher.refresh();await answer(h,snapshot(3));assert.equal(h.visible().seq,3);return h}
async function expire(h,expected){const tick=poll();const req=h.reads.shift();assert(req);if(expected!==undefined)assert.equal(req.path,'runs/alpha/events?cursor='+expected);req.reject({status:410});await tick;await flush();assert.equal(pollers().length,0);assert.equal(h.reads.length,1);assert.equal(h.reads[0].path,'runs/alpha');assert(h.warnings.length>0)}
const failures=[];
async function scenario(name,fn){let h;try{h=await start();await fn(h)}catch(e){failures.push(name+' '+e.message)}finally{h?.watcher.close();assert.equal(timers.size,0)}}
try{
 await scenario('successful replacement',async h=>{await expire(h);await answer(h,snapshot(9));assert.equal(h.visible().seq,9);const tick=poll();const req=h.reads.shift();assert.equal(req.path,'runs/alpha/events?cursor=9');req.resolve({events:[{runId:'alpha',sequence:10},{runId:'alpha',sequence:10},{runId:'other',sequence:100}],cursor:10});await tick;await flush();assert.deepEqual(h.events.map(e=>e.sequence),[10]);assert.equal(h.reads.length,1);await answer(h,snapshot(10));assert.equal(h.visible().steps[0].report.text,'PRIVATE-10')});
 await scenario('transient replacement failure and retry',async h=>{await expire(h);await fail(h,503);assert.equal(h.visible().seq,3);assert.equal(pollers().length,0);assert(h.warnings.every(args=>args.length===0));h.watcher.refresh();await answer(h,snapshot(2));assert.equal(h.visible().seq,3);assert.equal(pollers().length,0);h.watcher.refresh();await answer(h,snapshot(9));assert.equal(h.visible().seq,9);assert.equal(pollers().length,1)});
 await scenario('overlapping refresh',async h=>{const tick=poll();const req=h.reads.shift();h.watcher.refresh();h.watcher.refresh();h.watcher.refresh();assert.equal(h.reads.length,1);req.reject({status:410});await tick;await flush();await answer(h,snapshot(6));assert.equal(pollers().length,0);assert.equal(h.reads.length,1);await answer(h,snapshot(9));assert.equal(h.visible().seq,9);assert.equal(h.reads.length,0);assert.equal(pollers().length,1)});
 for(const status of [401,403,404])await scenario('revoked '+status,async h=>{await expire(h);const pending=h.reads.shift();h.watcher.failure({status,message:'PRIVATE-denied'});assert.equal(h.visible(),null);assert.deepEqual(h.denials,[[]]);pending.resolve(snapshot(99));await flush();assert.equal(h.visible(),null);assert.equal(h.applied.length,1);assert.equal(timers.size,0);h.watcher.refresh();assert.equal(h.reads.length,0)});
 await scenario('disposed recovery',async h=>{await expire(h);h.watcher.close();await answer(h,snapshot(99));assert.equal(h.applied.length,1);assert.equal(timers.size,0)});
 await scenario('same-sequence removal',async h=>{h.watcher.refresh();await answer(h,snapshot(3,{removed:3,steps:[]}));assert.deepEqual(h.visible().steps,[]);h.watcher.refresh();await answer(h,snapshot(3));assert.equal(h.visible().removed,3);assert.deepEqual(h.visible().steps,[])});
 await scenario('repeated expiry must advance beyond expired cursor',async h=>{await expire(h);await answer(h,snapshot(9));assert.equal(h.visible().seq,9);await expire(h,9);const applied=h.applied.length;await answer(h,snapshot(9));assert.equal(pollers().length,0,'An expired cursor must not be subscribed again');assert.equal(h.applied.length,applied,'A stale replacement must not restore freshness');h.watcher.refresh();await answer(h,snapshot(10,{removed:10,steps:[]}));assert.equal(h.visible().seq,10);assert.deepEqual(h.visible().steps,[]);const tick=poll();const req=h.reads.shift();assert.equal(req.path,'runs/alpha/events?cursor=10');req.resolve({events:[],cursor:10});await tick});
 await scenario('invalid removal boundary',async h=>{await expire(h);await answer(h,snapshot(9,{removed:10,steps:[]}));assert(!h.applied.some(r=>r.removed>r.seq),'An impossible retention boundary was applied');assert.equal(pollers().length,0,'Invalid retention state must not reconnect')});
 assert.deepEqual(failures,[],'Recovery regression failures\n'+failures.join('\n'));
 console.log('TEST-004 TEST-005 TEST-006 cursor, recovery and denial checks passed');
}finally{globalThis.setInterval=oldSet;globalThis.clearInterval=oldClear;timers.clear()}