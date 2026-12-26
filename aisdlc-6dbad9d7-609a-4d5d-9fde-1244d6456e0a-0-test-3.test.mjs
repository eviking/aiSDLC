import assert from 'node:assert/strict';
import {project,graphHTML,nodeDetail} from './public/graph.js';
const fixture=(size=4)=>{
 const stages=Array.from({length:size},(_,i)=>({id:'stage-'+i,dependsOn:i===0?[]:i===3?['stage-1','stage-2']:['stage-0']}));
 const states=['failed','succeeded','running','retrying','interrupted','skipped','cancelled','succeeded','failed','waiting_approval'];
 const steps=Array.from({length:size*10},(_,i)=>({stage:'stage-'+Math.floor(i/10),stepExecutionId:'execution-'+i,attempt:i%10+1,cycle:Math.floor(i/10),kind:i%10===9?'humanGate':'agent',role:'worker-'+i,status:states[i%10],...(i%10===8?{routedTo:'Product'}:{}),report:{verdict:i%10===7?'blocked':'pass',findings:[{summary:'PRIVATE-finding-'+i+'!'}],text:'PRIVATE-report-'+i+'!'}}));
 const gates=stages.map((_,i)=>({id:'approval-'+i,role:'reviewer-'+i,subject:'PRIVATE-subject-'+i+'!',stepExecutionId:'execution-'+(10*i+9),...(i===size-1?{}:{outcome:i%2?'reject':'approve',actor:'PRIVATE-actor-'+i+'!'})}));
 return {id:'fixture',status:'waiting_approval',seq:1,index:3,cycle:0,repo:{name:'fixture'},workflow:{version:'historical-21'},policy:{standards:[]},profiles:[],task:'PRIVATE-task',stages,steps,gates,artifacts:[{id:'file-first',name:'PRIVATE-artifact-first',producer:{stepExecutionId:'execution-0'},digest:'a'.repeat(64)}]};
};
for(const size of [4,100,101]){
 const run=fixture(size);const snapshot=structuredClone(run);const model=project(run);assert.equal(model.nodes.size,size*10);assert.equal([...model.nodes.values()].filter(n=>n.gate).length,size);
 const actual=new Set([...model.nodes.values()].map(n=>n.step.stepExecutionId));assert.deepEqual(actual,new Set(run.steps.map(s=>s.stepExecutionId)));
 const summary=graphHTML(run,model,String);assert.doesNotMatch(summary,/PRIVATE-/);assert.equal((summary.match(/<button\b/g)||[]).length,size*10);
 for(const node of model.nodes.values()){
  const i=Number(node.step.stepExecutionId.split('-')[1]);const text=nodeDetail(node,String);assert(text.includes('PRIVATE-report-'+i+'!'));assert.equal(text.includes('PRIVATE-artifact-first'),i===0);if(i%10===9)assert(text.includes('PRIVATE-subject-'+Math.floor(i/10)+'!'));
 }
 assert.deepEqual(run,snapshot);
}
console.log('TEST-001/003 offline capacity and exact identity passed. Native browser exercise requires the packaged harness.');
export async function exercise(page,origin){
 let run=fixture(),status=200;const calls=[],errors=[];
 page.on('pageerror',e=>errors.push(e.name));page.on('console',m=>{if(m.text().includes('PRIVATE-'))errors.push('Sensitive diagnostic')});
 await page.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());calls.push([req.method(),url.origin,url.pathname]);
  if(req.method()!=='GET'||url.origin!==origin){errors.push('Unexpected request');return route.abort()}
  if(url.pathname==='/api/v1/providers')return route.fulfill({json:{local:true,repositories:[]}});
  if(url.pathname==='/api/v1/runs')return route.fulfill({json:[]});
  if(url.pathname==='/api/v1/runs/fixture')return route.fulfill({status,json:status===200?run:{error:{message:'PRIVATE-denied'}}});
  if(url.pathname.startsWith('/api/')){errors.push('Unexpected API path');return route.abort()}
  return route.continue();
 });
 await page.addInitScript(()=>{window.streams=[];window.EventSource=class {constructor(url){this.url=url;window.streams.push(this)}close(){this.closed=true}}});
 await page.goto(origin+'/#Runs/fixture');const graph=page.locator('#workflowGraph');const buttons=graph.getByRole('button');await buttons.first().waitFor();assert.equal(await buttons.count(),40);
 assert.match(await graph.innerText(),/historical-21/);assert.match(await graph.innerText(),/stage-3 · Current stage/);assert.doesNotMatch(await graph.innerText(),/PRIVATE-/);
 const expected=['failed','succeeded','running','retrying','interrupted','skipped','cancelled','changes requested','sent to Product','approved'];
 const legend=await graph.locator('.graphLegend span').evaluateAll(els=>Object.fromEntries(els.map(e=>[e.textContent.trim(),getComputedStyle(e).backgroundColor])));
 const contrast=await graph.locator('.graphLegend span').evaluateAll(els=>els.map(e=>{const style=getComputedStyle(e);const lum=s=>s.match(/[\d.]+/g).slice(0,3).map(Number).map(n=>n/255).map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4).reduce((a,v,i)=>a+v*[0.2126,0.7152,0.0722][i],0);const a=lum(style.color),b=lum(style.backgroundColor);return (Math.max(a,b)+0.05)/(Math.min(a,b)+0.05)}));assert(contrast.length>=12);assert(contrast.every(x=>x>=4.5));
 const required=['not started','running','waiting for approval','retrying','succeeded','failed','skipped','interrupted','cancelled','changes requested','sent to Product','unknown'];assert.equal(new Set(required.map(k=>legend[k])).size,required.length);for(const state of required)assert(legend[state]);
 for(let i=0;i<40;i++){
  const button=buttons.nth(i);const gate=Math.floor(i/10);const state=i%10===9?(gate===3?'waiting for approval':gate%2?'rejected':'approved'):expected[i%10];
  const text=await button.innerText();assert(text.includes('execution-'+i));assert(text.includes('stage-'+gate));assert(text.includes(i%10===9?'reviewer-'+gate:'worker-'+i));assert(text.includes(state));
  const color=await button.locator('span').first().evaluate(el=>getComputedStyle(el).backgroundColor);assert.equal(color,legend[state]);
  assert.equal(await button.isDisabled(),false);
 }
 for(const width of [320,480,800,1280]){
  await page.setViewportSize({width,height:800});
  for(const i of [0,9,10,39]){const b=buttons.nth(i);await b.focus();await b.scrollIntoViewIfNeeded();assert(await b.evaluate(el=>{const r=el.getBoundingClientRect();return r.bottom>0&&r.right>0&&r.top<innerHeight&&r.left<innerWidth&&document.activeElement===el}));}
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 }
 await page.setViewportSize({width:320,height:800});
 const before=calls.length;
 for(let i=0;i<40;i++){
  const button=buttons.nth(i);
  for(const key of ['click','Enter','Space']){
   if(key==='click')await button.click();else{await button.focus();await page.keyboard.press('Tab');await page.keyboard.press('Shift+Tab');assert(await button.evaluate(el=>{const s=getComputedStyle(el);return document.activeElement===el&&s.outlineStyle!=='none'&&parseFloat(s.outlineWidth)>0}));await button.press(key)}
   const dialog=page.getByRole('dialog');await dialog.waitFor();const text=await dialog.innerText();assert(text.includes('execution-'+i));assert(text.includes('PRIVATE-report-'+i+'!'));assert(text.includes('PRIVATE-finding-'+i+'!'));assert.equal(text.includes('PRIVATE-artifact-first'),i===0);
   assert.equal((text.match(/PRIVATE-report-\d+!/g)||[]).length,1);
   if(i%10===9){assert(text.includes('PRIVATE-subject-'+Math.floor(i/10)+'!'));assert.equal((text.match(/PRIVATE-subject-\d+!/g)||[]).length,1);if(i===39)assert.match(text,/Pending approval/)}else assert.doesNotMatch(text,/PRIVATE-subject-/);
   if(key==='click')await dialog.getByRole('button',{name:'Close details'}).click();else await page.keyboard.press('Escape');
   await page.waitForFunction(i=>document.activeElement?.textContent.includes('execution-'+i),i);assert(await button.evaluate(el=>document.activeElement===el));
  }
 }
 assert(calls.slice(before).every(([,o,p])=>o===origin&&p==='/api/v1/runs/fixture'));
 const notify=async()=>{run.seq++;await page.evaluate(sequence=>window.streams.at(-1).onmessage({data:JSON.stringify({runId:'fixture',sequence})}),run.seq)};
 const updated=()=>page.waitForFunction(seq=>document.querySelector('#runStatus')?.textContent.endsWith('Update '+seq),run.seq);
 await buttons.nth(9).click();run.gates[0].subject='PRIVATE-updated!';await notify();await updated();assert.match(await page.getByRole('dialog').innerText(),/PRIVATE-updated!/);await page.keyboard.press('Escape');
 await page.evaluate(()=>{window.savedObserver=window.ResizeObserver;window.ResizeObserver=class {constructor(){throw Error('PRIVATE-render')}}});await notify();await updated();await page.getByText('Retry graph').waitFor();assert.match(await page.locator('section').innerText(),/Run details|Handoff|Decision history/i);
 await page.evaluate(()=>{window.ResizeObserver=window.savedObserver});await page.getByText('Retry graph').click();await buttons.first().waitFor();assert.equal(await buttons.count(),40);
 status=503;await notify();await page.getByText('Retry refresh').waitFor();assert.doesNotMatch(await page.locator('body').innerText(),/PRIVATE-denied/);status=200;await page.getByText('Retry refresh').click();await updated();assert.equal(await page.getByText('Retry refresh').count(),0);
 await buttons.first().click();status=403;await notify();await page.getByText('Run unavailable',{exact:true}).waitFor();assert.equal(await page.getByRole('dialog').count(),0);assert.doesNotMatch(await page.locator('body').textContent(),/PRIVATE-/);assert(await page.evaluate(()=>window.streams.every(s=>s.closed)));
 status=200;await page.locator('nav a[href="#Runs"]').click();await page.getByText('No matching runs.').waitFor();await page.goBack();await buttons.first().waitFor();await page.goForward();await page.getByText('No matching runs.').waitFor();assert.equal(await buttons.count(),0);
 assert.deepEqual(errors,[]);assert(calls.every(([method,o])=>method==='GET'&&o===origin));
}