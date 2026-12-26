import assert from 'node:assert/strict';
import {watchRun} from './public/run-live.js';
import {project,nodeDetail} from './public/graph.js';
const original=[globalThis.setInterval,globalThis.clearInterval];const timers=new Map();let n=0;
globalThis.setInterval=(fn,ms)=>{timers.set(++n,{fn,ms});return n};globalThis.clearInterval=id=>timers.delete(id);
const flush=()=>new Promise(r=>setImmediate(r));
const snapshot=(seq,extra={})=>({id:'selected',seq,status:'waiting_approval',index:0,stages:[{id:'review',dependsOn:[]}],steps:[{stage:'review',stepExecutionId:'stable',status:'waiting_approval',report:{text:'PRIVATE-'+seq}}],gates:[],artifacts:[],...extra});
function harness(){const requests=[],seen=[],warnings=[],denials=[],events=[];let visible=null;
 const watcher=watchRun('selected',{stream:null,read(path,...args){const d=Promise.withResolvers();requests.push({...d,path,args});return d.promise},apply(r){seen.push(r.seq);visible=project(r)},append(e){events.push(e.sequence)},delayed(...args){warnings.push(args)},denied(...args){denials.push(args);visible=null}});
 const take=path=>{const r=requests.shift();assert(r,'Missing '+path);assert.equal(r.path,path);assert.deepEqual(r.args,[]);return r};
 const detail=()=>take('runs/selected');const polls=()=>[...timers.values()].filter(t=>t.ms===1000);
 const poll=cursor=>{assert.equal(polls().length,1);const done=polls()[0].fn();const r=take('runs/selected/events?cursor='+cursor);return {...r,done}};
 const expire=async cursor=>{const r=poll(cursor);r.reject({status:410});await r.done;await flush();assert.equal(timers.size,0);assert.equal(requests.length,1);assert(warnings.length);assert(warnings.every(a=>a.length===0))};
 return {requests,seen,warnings,denials,events,watcher,detail,poll,expire,visible:()=>visible};
}
async function begin(){const h=harness();h.watcher.refresh();h.detail().resolve(snapshot(0));await flush();assert.deepEqual(h.seen,[0]);await h.expire(0);h.detail().resolve(snapshot(9));await flush();assert.deepEqual(h.seen,[0,9]);return h}
try{
 const h=await begin();await h.expire(9);
 for(const value of [snapshot(9),snapshot(8),snapshot(10,{removed:-1}),snapshot(10,{removed:10.5}),snapshot(10,{removed:11}),snapshot(10,{removed:Number.MAX_SAFE_INTEGER+1}),snapshot(10,{removed:'10'}),snapshot(Number.MAX_SAFE_INTEGER+1),snapshot(10.5)]){
  h.detail().resolve(value);await flush();assert.deepEqual(h.seen,[0,9]);assert.equal(timers.size,0);assert.equal(h.requests.length,0);h.watcher.refresh();
 }
 for(const status of [410,503]){h.detail().reject({status,message:'PRIVATE-error'});await flush();assert.equal(h.requests.length,0);assert.equal(timers.size,0);h.watcher.refresh()}
 assert(h.warnings.every(a=>a.length===0));h.detail().resolve(snapshot(10,{removed:10,steps:[]}));await flush();assert.deepEqual(h.seen,[0,9,10]);assert.equal(h.visible().nodes.size,0);const resumed=h.poll(10);resumed.resolve({events:[],cursor:10});await resumed.done;h.watcher.close();assert.equal(timers.size,0);
 const live=await begin();const p=live.poll(9);p.resolve({events:[{runId:'selected',sequence:10},{runId:'selected',sequence:10},{runId:'other',sequence:99},{runId:'selected',sequence:11}],cursor:11});await p.done;await flush();assert.deepEqual(live.events,[10,11]);assert.equal(live.requests.length,1);live.detail().resolve(snapshot(10));await flush();assert.equal(live.requests.length,1);live.detail().resolve(snapshot(11));await flush();assert.deepEqual(live.seen,[0,9,10,11]);assert.match(nodeDetail([...live.visible().nodes.values()][0],String),/PRIVATE-11/);live.watcher.refresh();live.detail().resolve(snapshot(11,{removed:11,steps:[]}));await flush();live.watcher.refresh();live.detail().resolve(snapshot(11));await flush();assert.equal(live.visible().nodes.size,0);live.watcher.close();
 for(const status of [401,403,404]){const x=await begin();const outstanding=x.poll(9);x.watcher.refresh();x.watcher.refresh();assert.equal(x.requests.length,1);const late=x.detail();outstanding.reject({status,message:'PRIVATE-denied'});await outstanding.done;assert.equal(x.visible(),null);late.resolve(snapshot(20));await flush();x.watcher.refresh();assert.deepEqual(x.denials,[[]]);assert.equal(x.visible(),null);assert.deepEqual(x.seen,[0,9]);assert.equal(x.requests.length,0);assert.equal(timers.size,0)}
 const switched=await begin();await switched.expire(9);const late=switched.detail();switched.watcher.close();late.resolve(snapshot(12));await flush();assert.deepEqual(switched.seen,[0,9]);assert.equal(timers.size,0);
 console.log('TEST-004/005/006 live recovery, retention and authorization passed');
}finally{[globalThis.setInterval,globalThis.clearInterval]=original;timers.clear()}