import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {project, graphHTML, nodeDetail} from './public/graph.js';
const esc = x => String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const stages = [
  {id:'start',dependsOn:[]},
  {id:'left',dependsOn:['start']},
  {id:'right',dependsOn:['start']},
  {id:'join',dependsOn:['left','right'],kind:'humanGate',requiredRole:'reviewer'},
  {id:'finish',dependsOn:['join']}
];
const step = (stepExecutionId,stage,status,attempt=1,cycle=0) => ({stepExecutionId,stage,status,attempt,cycle,kind:'agent',role:'engineer',report:{verdict:'pass',findings:[{summary:'SECRET-finding-'+stepExecutionId}],text:'SECRET-report-'+stepExecutionId}});
const run = {id:'run-old',workflow:{version:'recorded-v7'},task:'SECRET-task',status:'waiting_approval',index:3,seq:12,stages,steps:[step('begin','start','succeeded'),step('try-A','left','failed'),step('try-B','left','succeeded',2),step('branch','right','interrupted'),step('review-A','join','succeeded'),step('review-B','join','waiting_approval',1,1)],gates:[{id:'gate-A',stepExecutionId:'review-A',role:'reviewer',subject:'SECRET-subject-A',outcome:'reject',actor:'SECRET-decider'},{id:'gate-B',stepExecutionId:'review-B',role:'reviewer',subject:'SECRET-subject-B'},{id:'standalone',role:'auditor',subject:'SECRET-independent',outcome:'approve'}],artifacts:[{id:'docA',name:'SECRET-file-A',producer:{stepExecutionId:'try-A'}},{id:'docB',name:'SECRET-file-B',producer:{stepExecutionId:'try-B'}},{id:'foreign',name:'SECRET-foreign',producer:{runId:'elsewhere',stepExecutionId:'try-A'}}]};
const original=structuredClone(run);
const model=project(run);
const html=graphHTML(run,model,esc);
assert.deepEqual(run,original);
assert.deepEqual(project(structuredClone(run)),model);
assert.match(html,/recorded-v7/);
assert.match(html,/run-old/);
assert.match(html,/waiting_approval/);
assert.match(html,/join · Current stage/);
assert.doesNotMatch(html,/SECRET-/);
assert.equal((html.match(/<button\b/g)||[]).length,7);
assert.equal(model.nodes.size,7);
const nodes=[...model.nodes.values()];
assert.deepEqual(nodes.filter(n=>n.step).map(n=>n.step.stepExecutionId).sort(),['begin','branch','review-A','review-B','try-A','try-B']);
assert.deepEqual(nodes.filter(n=>n.gate).map(n=>n.gate.id).sort(),['gate-A','gate-B','standalone']);
assert.deepEqual(model.rows.filter(r=>r.id!==null).map(r=>[r.id,[...r.parents].sort()]),[['start',[]],['left',['start']],['right',['start']],['join',['left','right']],['finish',['join']]]);
assert.deepEqual(model.rows.filter(r=>r.current).map(r=>r.id),['join']);
assert.match(html,/finish<\/b>[^]*?not started/);
const node = id => {const found=nodes.filter(n=>n.step?.stepExecutionId===id || n.gate?.id===id);assert.equal(found.length,1);return found[0]};
const detail = id => nodeDetail(node(id),esc);
for (const [id,state] of [['begin','succeeded'],['try-A','failed'],['try-B','succeeded'],['branch','interrupted'],['review-A','rejected'],['review-B','waiting for approval'],['standalone','approved']]) {
  const n=node(id);assert.equal(n.state,state);assert(n.label.includes(id));
  const rendered=[...html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)].map(m=>m[1]).filter(s=>s.includes(id));
  assert.equal(rendered.length,1);assert(rendered[0].includes('>'+state+'<'));
}
for (const [id,other,attempt] of [['A','B',1],['B','A',2]]) {
  const text=detail('try-'+id);
  for (const marker of ['left','engineer','Attempt '+attempt,'SECRET-report-try-'+id,'SECRET-finding-try-'+id,'SECRET-file-'+id]) assert(text.includes(marker));
  for (const marker of ['SECRET-report-try-'+other,'SECRET-file-'+other,'SECRET-foreign','SECRET-subject']) assert(!text.includes(marker));
}
assert.match(detail('review-A'),/SECRET-subject-A/);
assert.match(detail('review-A'),/SECRET-decider/);
assert.doesNotMatch(detail('review-A'),/SECRET-subject-B/);
assert.match(detail('review-B'),/Pending approval/);
assert.match(detail('review-B'),/SECRET-subject-B/);
assert.doesNotMatch(detail('review-B'),/SECRET-decider|SECRET-subject-A/);
for(const id of ['review-A','review-B']) {assert(node(id).approval);assert.match(node(id).label,/Approval.*reviewer/);assert.doesNotMatch(detail(id),/data-a="(?:approve|reject|cancel|resume)/)}
const other=structuredClone(run);other.id='another';other.workflow.version='new-v99';other.stages=[{id:'new-only',dependsOn:[]}];
const alternate=project(other);
for(const key of model.nodes.keys()) assert(!alternate.nodes.has(key));
assert.equal(graphHTML(run,project(run),esc),html);
for(const status of ['succeeded','failed','cancelled']) {
  const past={...run,status,index:5};const view=graphHTML(past,project(past),esc);assert(view.includes('recorded-v7'));assert(view.includes(status));assert(!view.includes('new-only'));assert(!view.includes('Current stage'));
}
const empty={...run,status:'queued',index:0,steps:[],gates:[],artifacts:[]};
const noSteps=graphHTML(empty,project(empty),esc);
assert.match(noSteps,/No executions recorded/i);assert.equal((noSteps.match(/<button\b/g)||[]).length,0);
for(const s of stages) assert(noSteps.includes(s.id));
const single={...empty,steps:[{stage:'left',stepExecutionId:'only',status:'new_state'}]};
const one=project(single);assert.equal(one.nodes.size,1);assert.equal([...one.nodes.values()][0].state,'unknown');assert.match(nodeDetail([...one.nodes.values()][0],esc),/Unavailable/);
const bad={...single,stages:[{id:'left',dependsOn:['left','missing']}],steps:[{...single.steps[0],role:'<img src=x onerror=alert(1)>',report:{text:'<script>alert(1)</script>'}}]};
const invalid=project(bad);assert.deepEqual(invalid.rows[0].parents,[]);assert(invalid.rows[0].missing);
const safe=graphHTML(bad,invalid,esc)+nodeDetail([...invalid.nodes.values()][0],esc);
assert.doesNotMatch(safe,/<(?:img|script)\b/i);assert.match(safe,/&lt;img/);assert.match(safe,/&lt;script/);
const ambiguous={...run,steps:[...run.steps,structuredClone(run.steps[1])],artifacts:[...run.artifacts,{id:'docB',name:'SECRET-duplicate',producer:{stepExecutionId:'try-B'}}]};
const uncertain=project(ambiguous);assert(uncertain.incomplete);
for(const n of uncertain.nodes.values()) assert.doesNotMatch(nodeDetail(n,esc),/SECRET-file-A|SECRET-file-B|SECRET-duplicate|SECRET-foreign/);
const removed={...empty,removed:12,gates:[{id:'gate-A',outcome:'reject',actor:'retained'}]};
const tomb=project(removed);assert.equal(tomb.nodes.size,1);assert.match(graphHTML(removed,tomb,esc),/history unavailable/i);assert.doesNotMatch(nodeDetail([...tomb.nodes.values()][0],esc),/SECRET-/);
const css=readFileSync('public/app.css','utf8');
const expected=['not started','running','waiting for approval','retrying','succeeded','failed','skipped','interrupted','cancelled','changes requested','sent to Product','unknown'];
const palette=new Map();
for(const label of expected){
  const status=label==='unknown'?'never_seen':label==='waiting for approval'?'waiting_approval':label.replaceAll(' ','_');
  const fixture={...empty,steps:[step('state-fixture','start',status)]};
  const m=project(fixture);const rendered=graphHTML(fixture,m,esc);
  const button=rendered.match(/<button\b[^>]*>([\s\S]*?)<\/button>/)?.[1];assert(button);
  const badge=button.match(/<span class="([^"]+)">([^<]+)<\/span>/);assert(badge);assert.equal(badge[2],label);
  const legend=rendered.slice(0,rendered.indexOf('<button'));assert(legend.includes(badge[0]));
  const cls=badge[1].split(/\s+/).find(c=>new RegExp('\\.'+c+'\\s*\\{[^}]*background\\s*:\\s*#[0-9a-f]{6}','i').test(css));assert(cls);
  const color=css.match(new RegExp('\\.'+cls+'\\s*\\{[^}]*background\\s*:\\s*#([0-9a-f]{6})','i'))[1].toLowerCase();
  assert(!palette.has(color),'Indistinguishable state colors for '+label);palette.set(color,label);
  const rgb=color.match(/../g).map(v=>parseInt(v,16)/255).map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4);
  const luminance=rgb[0]*0.2126+rgb[1]*0.7152+rgb[2]*0.0722;assert(1.05/(luminance+0.05)>=4.5,'Insufficient white text contrast for '+label);
}
assert.deepEqual(run,original);
console.log('TEST-001/002/003/007 graph identity, state, isolation and history passed');