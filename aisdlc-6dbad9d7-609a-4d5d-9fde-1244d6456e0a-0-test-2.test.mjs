import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {project,nodeDetail,graphHTML} from './public/graph.js';
const dir=mkdtempSync(join(tmpdir(),'independent-run-'));
Object.assign(process.env,{DATA:dir,AUTH_MODE:'oidc',ADMIN_SUB:'fixture-admin',JWKS_URL:'https://invalid.example',REPOSITORIES:'[]'});
const modules=new Map([['yaml','export default {parse:()=>({id:"offline",version:"1"})}'],['ajv','export class Ajv {compile(){return ()=>{throw Error("Unexpected validator use")}}}'],['jose','export const createRemoteJWKSet=()=>({}),jwtVerify=async value=>({payload:{sub:value}})']]);
registerHooks({resolve(name,context,next){if(modules.has(name))return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(modules.get(name))};return next(name,context)}});
globalThis.fetch=()=>{throw Error('Unexpected external request')};
let db;
try{
 const {server}=await import('./api.ts');const store=await import('./store.ts');db=store.db;const {all,sql,set,get,hash}=store;
 const users={reader:{roles:['reader'],repositories:['allowed']},author:{roles:['review'],repositories:['allowed']},approver:{roles:['review'],repositories:['allowed']},restricted:{roles:['reader'],repositories:['elsewhere']}};
 set('users',users,'fixture-admin');
 for(const [id,repo] of [['current','allowed'],['past','allowed'],['private','elsewhere']]){
  const content='SENSITIVE-file-'+id;const digest=hash(content);writeFileSync(join(dir,'objects',digest),content);
  const run={id,repo:{id:repo,name:repo},task:'SENSITIVE-task-'+id,seq:2,index:0,cycle:0,actor:'author',status:id==='past'?'succeeded':'waiting_approval',workflow:{version:id==='past'?'archived':'current-version'},policy:{separate:true},stages:[{id:'review-stage',kind:'humanGate',dependsOn:[]}],steps:[{stepExecutionId:'shared-id',stage:'review-stage',status:id==='past'?'succeeded':'waiting_approval',role:'review',attempt:1,cycle:0,report:{text:'SENSITIVE-report-'+id}}],gates:[{id:'gate-'+id,stepExecutionId:'shared-id',role:'review',subject:'SENSITIVE-subject-'+id,digest:'digest-'+id,expires:'2100-01-01',questions:[],...(id==='past'?{outcome:'approve',actor:'approver'}:{})}],artifacts:[{id:'file-'+id,digest,name:'SENSITIVE-name-'+id,producer:{stepExecutionId:'shared-id'}}]};
  sql('insert into runs(id,body) values(?,?)',id,JSON.stringify(run));
  for(const sequence of [1,2])sql('insert into events values(?,?,?)',id,sequence,JSON.stringify({runId:id,sequence,type:'SENSITIVE-event-'+id}));
 }
 const intervals=new Map();let counter=0;globalThis.setInterval=(fn,ms)=>{const id=++counter;intervals.set(id,{fn,ms});return id};globalThis.clearInterval=id=>intervals.delete(id);
 async function request(path,actor='reader',body=undefined,last=undefined){
  const req=Object.assign(Readable.from(body===undefined?[]:[Buffer.from(JSON.stringify(body))]),{method:body===undefined?'GET':'POST',url:path.startsWith('/')?path:'/api/v1/'+path,headers:{'content-type':'application/json',authorization:actor?'Bearer '+actor:undefined,'last-event-id':last}});
  const res=Object.assign(new EventEmitter(),{headers:{},text:'',writableLength:0,writableEnded:false,destroyed:false,setHeader(k,v){this.headers[k.toLowerCase()]=v},writeHead(code,headers={}){this.status=code;for(const [k,v] of Object.entries(headers))this.setHeader(k,v);return this},write(value){this.text+=String(value);return true},end(value=''){this.write(value);this.writableEnded=true;this.emit('close')}});
  await server.listeners('request')[0](req,res);return res;
 }
 const persisted=()=>all("select name from sqlite_schema where type='table' and name not like 'sqlite_%' order by name").map(({name})=>[name,all('select * from "'+name.replaceAll('"','""')+'"').map(row=>JSON.stringify(row)).sort()]);
 const before=persisted();const changes=()=>all('select total_changes() as n')[0].n;const writes=changes();
 for(const asset of ['app.js','app.css','graph.js','run-live.js']){const r=await request('/'+asset);assert.match(r.headers['content-type'],asset.endsWith('.js')?/javascript/:/css/);assert.equal(r.text,readFileSync('public/'+asset,'utf8'))}
 const manifest=JSON.parse(readFileSync('package.json','utf8'));const lock=JSON.parse(readFileSync('package-lock.json','utf8'));assert.deepEqual(manifest.dependencies,lock.packages[''].dependencies);
 for(const id of ['current','past','current']){
  const response=await request('runs/'+id);assert.equal(response.status,200);const r=JSON.parse(response.text);assert.equal(r.id,id);assert.equal(r.workflow.version,id==='past'?'archived':'current-version');
  const m=project(r);assert.equal(m.nodes.size,1);const n=[...m.nodes.values()][0];assert.equal(n.gate.id,'gate-'+id);assert.equal(n.state,id==='past'?'approved':'waiting for approval');
  const summary=graphHTML(r,m,String);assert.doesNotMatch(summary,/SENSITIVE-/);const text=nodeDetail(n,String);assert(text.includes('SENSITIVE-subject-'+id));assert(text.includes('SENSITIVE-report-'+id));assert(!text.includes('SENSITIVE-subject-private'));
 }
 for(const suffix of ['', '/events','/stream','/artifacts/file-private']){
  const hidden=await request('runs/private'+suffix);const absent=await request('runs/nonexistent'+suffix);assert.equal(hidden.status,404);assert.equal(absent.status,404);assert.equal(JSON.parse(hidden.text).error.message,JSON.parse(absent.text).error.message);assert.doesNotMatch(hidden.text,/SENSITIVE-|shared-id|gate-private/);
  for(const [actor,status] of [['',401],['unassigned',403],['restricted',404]]){const denied=await request('runs/current'+suffix,actor);assert.equal(denied.status,status);assert.doesNotMatch(denied.text,/SENSITIVE-|shared-id|gate-current/)}
 }
 for(const id of ['past','private']){const r=await request('runs/current/artifacts/file-'+id);assert.equal(r.status,404);assert.doesNotMatch(r.text,/SENSITIVE-/)}
 for(const cursor of ['-1','0.1','1e2','%20','abc','9007199254740992','0x10'])for(const action of ['events','stream']){const bad=await request('runs/current/'+action+'?cursor='+cursor);assert.equal(bad.status,422);assert.doesNotMatch(bad.text,/SENSITIVE-/)}
 for(const [cursor,expected] of [['0',[1,2]],['1',[2]],['2',[]],['9007199254740991',[]]]){const res=await request('runs/current/events?cursor='+cursor);assert.equal(res.status,200);const data=JSON.parse(res.text);assert.deepEqual(data.events.map(e=>e.sequence),expected);assert.equal(data.cursor,expected.at(-1)??Number(cursor));assert(data.events.every(e=>e.runId==='current'))}
 const precedence=await request('runs/current/events?cursor=2','reader',undefined,'1');assert.deepEqual(JSON.parse(precedence.text).events.map(e=>e.sequence),[2]);
 const invalidHeader=await request('runs/current/events?cursor=0','reader',undefined,'-1');assert.equal(invalidHeader.status,422);
 assert.deepEqual(persisted(),before);assert.equal(changes(),writes,'Read-only navigation performed SQLite writes');
 const decision={outcome:'approve',digest:'digest-current'};
 for(const [actor,digest,status] of [['reader','digest-current',403],['author','digest-current',403],['approver','obsolete',409]]){const res=await request('approvals/gate-current/decisions',actor,{...decision,digest});assert.equal(res.status,status);assert.equal(get('current').gates[0].outcome,undefined)}
 assert.deepEqual(persisted(),before);
 const stream=await request('runs/current/stream?cursor=1');assert.equal(stream.status,200);assert.equal(intervals.size,1);const timer=[...intervals.values()][0];await timer.fn();assert.match(stream.text,/SENSITIVE-event-current/);assert.doesNotMatch(stream.text,/SENSITIVE-event-private/);
 const delivered=stream.text;set('users',{...users,reader:{roles:['reader'],repositories:[]}},'fixture-admin');sql('insert into events values(?,?,?)','current',3,JSON.stringify({sequence:3,runId:'current',type:'SENSITIVE-after-revocation'}));await timer.fn();assert(stream.writableEnded);assert.equal(stream.text,delivered);assert.equal(intervals.size,0);
 for(const suffix of ['', '/events?cursor=2','/stream?cursor=2','/artifacts/file-current']){const r=await request('runs/current'+suffix);assert.equal(r.status,404);assert.doesNotMatch(r.text,/SENSITIVE-/)}
 set('users',users,'fixture-admin');sql('delete from events where run=? and seq=?','current',3);assert.equal((await request('runs/current')).status,200);
 const file=await request('runs/current/artifacts/file-current');assert.equal(file.text,'SENSITIVE-file-current');assert.equal(JSON.parse(all('select record from audit order by n desc limit 1')[0].record).action,'download');
 const accepted=await request('approvals/gate-current/decisions','approver',decision);assert.equal(accepted.status,200);const decided=get('current');assert.equal(decided.gates[0].outcome,'approve');const duplicate=await request('approvals/gate-current/decisions','approver',decision);assert.equal(duplicate.status,409);assert.deepEqual(get('current'),decided);
 sql("update runs set body=json_set(body,'$.completed','2000-01-01') where id='past'");const {sweep}=await import('./maintenance.ts');sweep();
 const expired=await request('runs/past/events?cursor=1');assert.equal(expired.status,410);assert.doesNotMatch(expired.text,/SENSITIVE-/);
 const retained=JSON.parse((await request('runs/past')).text);assert.equal(retained.removed,2);assert.deepEqual(retained.steps,[]);assert.deepEqual(retained.artifacts,[]);assert.equal(retained.gates[0].outcome,'approve');assert.equal(retained.gates[0].actor,'approver');assert.doesNotMatch(JSON.stringify(retained),/SENSITIVE-/);assert.equal((await request('runs/past/artifacts/file-past')).status,404);
 const finalState=persisted();const model=project(retained);assert.equal(model.nodes.size,1);assert.doesNotMatch(nodeDetail([...model.nodes.values()][0],String),/SENSITIVE-/);assert.deepEqual(persisted(),finalState);
 console.log('TEST-005/007/008 offline API, authorization, SQLite and retention passed');
}finally{db?.close();rmSync(dir,{recursive:true,force:true})}