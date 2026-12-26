import assert from 'node:assert/strict';
import {refreshMeter} from './tests/graph-browser.mjs';
const snapshot=seq=>({id:'fixture',seq,steps:[{stepExecutionId:'exec-0',status:seq%2?'running':'retrying'},{stepExecutionId:'exec-1',status:'succeeded'}]});
const view=seq=>({seq,key:JSON.stringify(['fixture','step','exec-0']),node:{},state:seq%2?'running':'retrying',color:seq%2?'rgb(21, 87, 173)':'rgb(104, 49, 170)'});
const begin=()=>{const m=refreshMeter();m.notify(2);assert.equal(m.receive(snapshot(2),10,{}),true);return m};
const paint=(m,v,a,b)=>{assert.equal(m.frame(v.seq,v,a),false);assert.equal(m.frame(v.seq,v,b),true)};
// A duplicate between frames must preserve both the original receipt and first observation.
for(const elapsed of [499,500,501]){
 const m=begin(),v=view(2);assert.equal(m.frame(2,v,40),false);
 const reordered=snapshot(2);reordered.steps.reverse();m.receive(reordered,100,v.node);
 assert.equal(m.frame(2,v,10+elapsed),true);m.receive(snapshot(2),600,v.node);
 assert.deepEqual(m.finish(1),{notifications:1,received:1,rendered:1,duplicates:2,coalesced:0,samples:[elapsed]});
}
const good=snapshot(2),target=good.steps[0];
const invalid=[null,{}, {...good,id:'PRIVATE-run'}, {...good,steps:null}, {...good,steps:[]}, {...good,steps:[target,null]}, {...good,steps:[target,{}]}, {...good,steps:[target,{...target}]}, {...good,steps:[{...target,stepExecutionId:'PRIVATE-other'}]}, {...good,steps:[{...target,status:'running'}]}, {...good,steps:[{...target,status:'PRIVATE-state'}]}, ...[-1,0,1,2.1,3,'2',null,NaN,Infinity,Number.MAX_SAFE_INTEGER+1].map(seq=>({...good,seq}))];
for(const bad of invalid)for(const phase of [0,1,2]){
 const m=begin(),v=view(2);
 if(phase>=1)m.frame(2,v,20);if(phase===2)m.frame(2,v,36);
 assert.doesNotThrow(()=>m.receive(bad,50,v.node));
 m.receive(snapshot(2),60,v.node);m.frame(2,v,70);m.frame(2,v,86);
 m.notify(3);m.receive(snapshot(3),100,v.node);paint(m,view(3),120,136);
 assert.throws(()=>m.finish(2),e=>e instanceof Error&&e.message==='Invalid benchmark receipt'&&!/PRIVATE-/.test(e.stack));
}
// A newer successful paint must never hide a missing earlier receipt.
const dropped=begin();dropped.notify(3);dropped.receive(snapshot(3),50,{});paint(dropped,view(3),60,76);assert.throws(()=>dropped.finish(2),/Missing render at 2/);
// Coalesced notifications are valid when there was no intermediate receipt.
const m=begin(),first=view(2);paint(m,first,20,36);m.notify(3);m.notify(4);m.receive(snapshot(4),100,first.node);
const stale={...view(4),node:first.node};assert.equal(m.frame(4,stale,110),false);assert.equal(m.frame(4,stale,126),false);
const fresh=view(4);assert.equal(m.frame(4,fresh,140),false);assert.equal(m.frame(4,{...fresh,state:'running'},156),false);assert.equal(m.frame(4,fresh,172),false);assert.equal(m.frame(4,fresh,188),true);
assert.deepEqual(m.finish(3),{notifications:3,received:2,rendered:2,duplicates:0,coalesced:1,samples:[26,88]});
// Simulate the approved notification count without claiming browser timing evidence.
const full=refreshMeter();let previous={};const expected=[];
for(let seq=2;seq<=301;seq++){full.notify(seq);const start=(seq-2)*200;full.receive(snapshot(seq),start,previous);const v=view(seq);const elapsed=seq<=286?500:501;paint(full,v,start+16,start+elapsed);expected.push(elapsed);previous=v.node;}
const report=full.finish(300);assert.equal(report.notifications,300);assert.equal(report.received,300);assert.equal(report.rendered,300);assert.equal(report.coalesced,0);assert.deepEqual(report.samples,expected);assert.equal([...report.samples].sort((a,b)=>a-b)[Math.ceil(0.95*300)-1],500);
console.log('TEST-004 TEST-008 deterministic receipt validation and accounting passed; actual browser latency unknown');