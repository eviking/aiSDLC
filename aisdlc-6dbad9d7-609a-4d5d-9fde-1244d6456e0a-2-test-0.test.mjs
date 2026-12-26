import assert from 'node:assert/strict';
import {refreshMeter} from './tests/graph-browser.mjs';
const run=(seq,status=seq%2?'running':'retrying')=>({id:'fixture',seq,steps:[{stepExecutionId:'exec-0',status}]});
const view=seq=>({seq,key:JSON.stringify(['fixture','step','exec-0']),node:{},state:seq%2?'running':'retrying',color:seq%2?'rgb(21, 87, 173)':'rgb(104, 49, 170)'});
function start(){const m=refreshMeter();m.notify(2);m.receive(run(2),10);return m}
function paint(m,seq,time){const v=view(seq);m.frame(seq,v,time-16);m.frame(seq,v,time)}
const valid=start();valid.receive(run(2),100);paint(valid,2,510);assert.deepEqual(valid.finish(1),{notifications:1,received:1,rendered:1,duplicates:1,coalesced:0,samples:[500]});
const missed=start();missed.notify(3);missed.receive(run(3),210);paint(missed,3,250);assert.throws(()=>missed.finish(2),/2/);
const repeated=start();const first=view(2);repeated.frame(2,first,25);repeated.frame(2,first,41);repeated.notify(3);repeated.notify(4);repeated.receive(run(4),410,first.node);const stale={...first,seq:4};repeated.frame(4,stale,420);repeated.frame(4,stale,436);assert.throws(()=>repeated.finish(3));paint(repeated,4,911);assert.deepEqual(repeated.finish(3),{notifications:3,received:2,rendered:2,duplicates:0,coalesced:1,samples:[31,501]});
const interrupted=start();const v=view(2);interrupted.frame(2,v,20);interrupted.frame(2,{...v,state:'running'},36);interrupted.frame(2,v,52);assert.throws(()=>interrupted.finish(1));interrupted.frame(2,v,68);assert.deepEqual(interrupted.finish(1).samples,[58]);
const failures=[];
for(const [name,bad] of [['conflicting state',run(2,'running')],['foreign run',{...run(2),id:'PRIVATE-foreign'}],['missing execution',{...run(2),steps:[]}],['duplicate execution',{...run(2),steps:[...run(2).steps,...run(2).steps]}],['wrong execution',{...run(2),steps:[{stepExecutionId:'PRIVATE-other',status:'retrying'}]}]]){
 for(const alreadyPainted of [false,true]){
  const m=start();if(alreadyPainted)paint(m,2,50);let rejected=false;
  try{m.receive(bad,60);if(!alreadyPainted)paint(m,2,100);m.finish(1)}catch(e){assert.doesNotMatch(String(e),/PRIVATE-/);rejected=true}
  if(!rejected)failures.push(name+(alreadyPainted?' after render':' before render'));
 }
}
assert.deepEqual(failures,[],'Invalid benchmark receipts accepted as duplicates: '+failures.join(', '));
console.log('TEST-009 benchmark identity, receipt consistency and paint accounting passed');