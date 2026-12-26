import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {project,graphHTML,nodeDetail} from './public/graph.js';
const esc=v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const stages=[{id:'root',dependsOn:[]},{id:'build',dependsOn:['root']},{id:'audit',dependsOn:['root']},{id:'join',kind:'humanGate',requiredRole:'reviewer',dependsOn:['build','audit']},{id:'publish',dependsOn:['join']}];
const step=(id,stage,status,attempt=1,cycle=0)=>({stepExecutionId:id,stage,status,attempt,cycle,kind:'agent',role:'worker',report:{verdict:'pass',text:'PRIVATE-report-'+id+'!',findings:[{summary:'PRIVATE-finding-'+id+'!'}]}});
const run={id:'archive',workflow:{version:'version-seven'},status:'waiting_approval',index:3,seq:14,task:'PRIVATE-task',stages,steps:[step('root-ex','root','succeeded'),step('build-a','build','failed'),step('build-b','build','succeeded',2),step('audit-ex','audit','interrupted'),step('review-a','join','failed'),step('review-b','join','waiting_approval',1,1)],gates:[{id:'decision-a',stepExecutionId:'review-a',role:'reviewer',subject:'PRIVATE-subject-A!',actor:'PRIVATE-decider!',outcome:'reject'},{id:'decision-b',stepExecutionId:'review-b',role:'reviewer',subject:'PRIVATE-subject-B!'},{id:'separate-gate',role:'auditor',outcome:'approve',subject:'PRIVATE-separate!'}],artifacts:[{id:'artifact-a',name:'PRIVATE-file-A!',producer:{stepExecutionId:'build-a'}},{id:'artifact-b',name:'PRIVATE-file-B!',producer:{stepExecutionId:'build-b'}},{id:'wrong',name:'PRIVATE-foreign!',producer:{runId:'other',stepExecutionId:'build-a'}}]};
const original=structuredClone(run);
const model=project(run),html=graphHTML(run,model,esc);
assert.deepEqual(project(structuredClone(run)),model);
assert.deepEqual(run,original);
for(const value of ['archive','version-seven','waiting_approval','join · Current stage'])assert(html.includes(value));
assert.doesNotMatch(html,/PRIVATE-/);
assert.equal(model.nodes.size,7);
assert.equal((html.match(/<button\b/g)||[]).length,7);
assert.deepEqual(model.rows.filter(r=>r.id!==null).map(r=>[r.id,[...r.parents].sort()]),[['root',[]],['build',['root']],['audit',['root']],['join',['audit','build']],['publish',['join']]]);
assert.deepEqual(model.rows.filter(r=>r.current).map(r=>r.id),['join']);
assert.match(html,/publish<\/b>[^]*?not started/);
const nodes=[...model.nodes.values()];
assert.deepEqual(nodes.filter(n=>n.step).map(n=>n.step.stepExecutionId).sort(),run.steps.map(s=>s.stepExecutionId).sort());
assert.deepEqual(nodes.filter(n=>n.gate).map(n=>n.gate.id).sort(),run.gates.map(g=>g.id).sort());
const lookup=id=>{const found=nodes.filter(n=>n.step?.stepExecutionId===id||n.gate?.id===id);assert.equal(found.length,1);return found[0]};
const buttons=[...html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)].map(m=>m[1]);
for(const [id,label] of [['root-ex','succeeded'],['build-a','failed'],['build-b','succeeded'],['audit-ex','interrupted'],['review-a','rejected'],['review-b','waiting for approval'],['separate-gate','approved']]){
 const node=lookup(id);assert.equal(node.state,label);const matches=buttons.filter(b=>b.includes(id));assert.equal(matches.length,1);assert(matches[0].includes('>'+label+'<'));assert(matches[0].includes(node.gate?.role||'worker'));
 if(node.step){const detail=nodeDetail(node,esc);assert(detail.includes('PRIVATE-report-'+id+'!'));assert(detail.includes('PRIVATE-finding-'+id+'!'));assert.equal((detail.match(/PRIVATE-report-/g)||[]).length,1);assert(detail.includes('Attempt '+node.step.attempt));assert(detail.includes('Cycle '+node.step.cycle));}
}
for(const [id,own,other] of [['build-a','A','B'],['build-b','B','A']]){const d=nodeDetail(lookup(id),esc);assert(d.includes('PRIVATE-file-'+own+'!'));assert(!d.includes('PRIVATE-file-'+other+'!'));assert.doesNotMatch(d,/PRIVATE-foreign|PRIVATE-subject/)}
const rejected=nodeDetail(lookup('review-a'),esc),pending=nodeDetail(lookup('review-b'),esc);
assert.match(rejected,/PRIVATE-subject-A!/);assert.match(rejected,/PRIVATE-decider!/);assert.doesNotMatch(rejected,/PRIVATE-subject-B!/);
assert.match(pending,/PRIVATE-subject-B!/);assert.match(pending,/Pending approval/);assert.doesNotMatch(pending,/PRIVATE-decider|PRIVATE-subject-A/);
for(const d of [rejected,pending])assert.doesNotMatch(d,/data-a="(?:approve|reject|resume|cancel)/);
const published={...run,id:'different',workflow:{version:'new-version'},stages:[{id:'replacement',dependsOn:[]}]};
const replacement=project(published);for(const key of model.nodes.keys())assert(!replacement.nodes.has(key));
assert.equal(graphHTML(run,project(run),esc),html);
for(const status of ['succeeded','failed','cancelled']){const past={...run,index:5,status};const h=graphHTML(past,project(past),esc);assert(h.includes(status));assert(h.includes('version-seven'));assert.doesNotMatch(h,/new-version|replacement|Current stage/)}
const queued={...run,index:0,status:'queued',steps:[],gates:[],artifacts:[]};
const emptyHTML=graphHTML(queued,project(queued),esc);assert.match(emptyHTML,/No executions recorded/i);assert.doesNotMatch(emptyHTML,/<button\b/);for(const s of stages)assert(emptyHTML.includes(s.id));
const css=readFileSync('public/app.css','utf8');
const palette=[['not_started','not started','475569'],['running','running','1557ad'],['waiting_approval','waiting for approval','874600'],['retrying','retrying','6831aa'],['succeeded','succeeded','126338'],['failed','failed','ad182d'],['skipped','skipped','465879'],['interrupted','interrupted','943900'],['cancelled','cancelled','623a56'],['changes_requested','changes requested','9a2158'],['sent_to_Product','sent to Product','164c79'],['unrecognized','unknown','42464d']];
const seen=new Set();
for(const [status,expected,color] of palette){
 const f={...queued,steps:[{stage:'root',stepExecutionId:'unique-state',status,role:'worker',attempt:1,cycle:0}]};const m=project(f);assert.equal(m.nodes.size,1);const h=graphHTML(f,m,esc);const b=h.match(/<button\b[^>]*>([\s\S]*?)<\/button>/)?.[1];assert(b?.includes('unique-state'));
 const badge=b.match(/<span class="([^"]+)">([^<]+)<\/span>/);assert(badge);assert.equal(badge[2],expected);const legend=h.slice(0,h.indexOf('<button'));assert(legend.includes(badge[0]));
 const rules=badge[1].split(/\s+/).map(c=>css.match(new RegExp('\\.'+c+'\\s*\\{[^}]*background\\s*:\\s*#([a-f0-9]{6})','i'))?.[1]?.toLowerCase()).filter(Boolean);assert(rules.includes(color),'Wrong rendered color for '+expected);assert(!seen.has(color));seen.add(color);
 const linear=color.match(/../g).map(x=>parseInt(x,16)/255).map(x=>x<=0.04045?x/12.92:((x+0.055)/1.055)**2.4);const lum=linear.reduce((sum,x,i)=>sum+x*[0.2126,0.7152,0.0722][i],0);assert(1.05/(lum+0.05)>=4.5);
 assert.match(nodeDetail([...m.nodes.values()][0],esc),/Unavailable/);
}
const hostile={...queued,stages:[{id:'root',dependsOn:['root','missing']}],steps:[{stepExecutionId:'unsafe',stage:'root',role:'<img src=x onerror=alert(1)>',status:'never_seen',report:{text:'<script>alert(1)</script>'}}]};
const hm=project(hostile);assert.deepEqual(hm.rows[0].parents,[]);assert(hm.rows[0].missing);const safe=graphHTML(hostile,hm,esc)+nodeDetail([...hm.nodes.values()][0],esc);assert.doesNotMatch(safe,/<(?:img|script)\b/i);assert.match(safe,/&lt;script/);
const tomb={...queued,removed:14,gates:[{id:'decision-a',outcome:'reject',actor:'retained'}]};const tm=project(tomb);assert.equal(tm.nodes.size,1);assert.match(graphHTML(tomb,tm,esc),/history unavailable/i);assert.doesNotMatch(nodeDetail([...tm.nodes.values()][0],esc),/PRIVATE-/);
assert.deepEqual(run,original);
console.log('TEST-001 TEST-002 TEST-003 TEST-007 projection and rendered acceptance checks passed');