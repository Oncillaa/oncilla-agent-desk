import {test} from 'node:test';
import assert from 'node:assert/strict';
import {blank,seeded,createTask,handoff,readBackup,findTasks,validate,translateSamples,addEvent} from '../core.mjs';
test('new workspaces are empty, example tasks generate no fake run history',()=>{assert.equal(blank().tasks.length,0);const s=seeded('en');assert.equal(s.tasks.length,4);assert.deepEqual(s.events,[]);assert.ok(s.tasks.every(v=>v.sample&&!v.runs.length))});
test('both language fixtures validate and round trip',()=>{for(const lang of ['ru','en']){const s=seeded(lang);assert.deepEqual(readBackup(JSON.stringify(s)),s)}});
test('create and search a task by reference/provider/body; filter status',()=>{const s=blank();const t=createTask(s,{title:'  Validate layout ',brief:'CSS grid',provider:'Claude',priority:'high'});assert.equal(t.title,'Validate layout');for(const q of ['ad-101','ClAuDE','grid'])assert.equal(findTasks(s,'queue',q)[0].id,t.id);assert.equal(findTasks(s,'done','').length,0)});
test('empty labels, unknown priority/provider rejected',()=>{for(const bad of [{title:' '},{provider:'Shell'},{priority:'urgent'}])assert.throws(()=>createTask(blank(),Object.assign({title:'OK',brief:'OK',provider:'Codex',priority:'normal'},bad)))});
test('import rejects wrong schema, duplicate IDs, reference collision, invalid elapsed time',()=>{for(const tweak of [s=>s.schema=9,s=>s.tasks[1].id=s.tasks[0].id,s=>s.tasks[1].ref=s.tasks[0].ref,s=>s.tasks[0].runs=[{text:'x',model:'q',at:s.tasks[0].created,durationMs:-5}],s=>s.tasks[0].id='" onclick="x']){let s=seeded('en');tweak(s);assert.throws(()=>validate(s))}});
test('backup does not retain extra settings or unknown credential fields',()=>{const s=seeded('en');s.sessionKey='test-only';s.tasks[0].extra='drop';const v=readBackup(JSON.stringify(s));assert.equal(v.sessionKey,undefined);assert.equal(v.tasks[0].extra,undefined)});
test('imported results labelled; same-browser saved run metadata not changed',()=>{const s=seeded();s.tasks[0].runs=[{text:'sample',model:'test',durationMs:2000,at:s.tasks[0].created,imported:false}];assert.equal(readBackup(JSON.stringify(s)).tasks[0].runs[0].imported,true);assert.equal(readBackup(JSON.stringify(s),false).tasks[0].runs[0].imported,false)});
test('handoff excludes notes, runs, logs, not other tasks',()=>{const t=seeded('ru').tasks[0];t.notes=[{text:'private memo'}];const h=handoff(t,'ru');assert.match(h,/AD-101/);assert.match(h,/\[x\]/);assert.ok(!h.includes('private memo'));assert.ok(!h.includes('AD-102'))});
test('sample switch preserves manually edited titles and steps',()=>{const s=seeded('en');s.tasks[0].title='My title';s.tasks[0].steps[0].text='My step';translateSamples(s,'en','ru');assert.equal(s.tasks[0].title,'My title');assert.equal(s.tasks[0].steps[0].text,'My step');assert.equal(s.tasks[1].title,'Собрать заметки к релизу')});
test('input and log caps',()=>{assert.throws(()=>readBackup('я'.repeat(1_000_001)));const s=seeded();for(let i=0;i<210;i++)addEvent(s,s.tasks[0],'note');assert.equal(s.events.length,200)});
test('plan editor preserves checked steps on reorder, resets renamed steps, caps input',async()=>{const {revisedPlan}=await import('../core.mjs');const done={id:'a',text:'Ship',done:true};const r=revisedPlan([done],'Build\nShip');assert.equal(r[1],done);assert.equal(r[0].done,false);assert.throws(()=>revisedPlan([],'x'.repeat(401)));assert.throws(()=>revisedPlan([],('x\n').repeat(51)))});

const {createTaskPack,parseTransfer,planTransfer}=await import('../core.mjs');
const when='2026-01-02T03:04:05.000Z',later='2026-01-02T04:05:06.000Z';
const make=(s,title='Transfer test')=>createTask(s,{title,brief:'Review the build',provider:'Claude',priority:'high'},when);
const encode=s=>JSON.stringify(s),transfer=s=>parseTransfer(encode(s));
const result=(t,text='Local response')=>({text,model:'fixture',durationMs:42,at:t.created,imported:false});

test('partial task pack contains only selected task and explicit content scope, never other tasks or journal',()=>{
 const s=blank(),t=make(s),other=make(s,'Other task');t.notes=[{text:'PRIVATE NOTE',at:when}];t.runs=[result(t,'PRIVATE RESULT')];
 const raw=encode(s),pack=createTaskPack(t),json=encode(pack);
 assert.equal(pack.pack.scope,'partial');assert.deepEqual(pack.pack.included,{notes:false,runs:false,journal:false});
 assert.equal(pack.tasks.length,1);assert.equal(pack.tasks[0].id,t.id);assert.deepEqual(pack.events,[]);
 for(const value of ['PRIVATE NOTE','PRIVATE RESULT',other.title])assert.ok(!json.includes(value),value);
 const selected=createTaskPack(t,{notes:true,runs:true});assert.equal(selected.tasks[0].notes[0].text,'PRIVATE NOTE');
 assert.equal(transfer(selected).state.tasks[0].runs[0].imported,true);
 assert.equal(t.runs[0].imported,false);assert.equal(encode(s),raw);
 // Schema-1 backup reader remains backwards-compatible.
 assert.equal(readBackup(json).tasks[0].id,t.id);
});
test('task scope marker rejects malformed or contradictory partial files',()=>{
 const s=blank(),t=make(s);t.notes=[{text:'private',at:when}];const pack=createTaskPack(t,{notes:true});
 for(const mutate of [p=>p.pack.version=2,p=>p.pack=null,p=>p.pack.scope='complete',p=>p.pack.included.notes=false,p=>p.events=s.events,p=>p.pack.included.journal=true,p=>p.pack.included.runs='yes']){
  const p=structuredClone(pack);mutate(p);assert.throws(()=>transfer(p));
 }
});
test('merging different tasks remaps colliding reference, preserves original state and local journal, labels imported results',async()=>{
 const local=blank(),old=make(local,'Local'),source=blank(),incoming=make(source,'Incoming');
 old.notes=[{text:'Keep local',at:when}];incoming.notes=[{text:'Source notes',at:when}];incoming.runs=[result(incoming)];
 const l=encode(local),i=encode(source),plan=await planTransfer(local,transfer(source),later);
 assert.equal(plan.added,1);assert.equal(plan.forks,0);assert.equal(plan.state.tasks.length,2);
 const fresh=plan.state.tasks[0];assert.equal(fresh.id,incoming.id);assert.equal(fresh.ref,102);assert.equal(fresh.updated,incoming.updated);assert.equal(fresh.runs[0].imported,true);
 assert.deepEqual(plan.state.tasks[1],old);assert.equal(plan.state.next,103);assert.equal(plan.state.events.length,local.events.length+1);
 assert.equal(plan.state.events[0].kind,'import');assert.equal(plan.state.events[0].taskId,incoming.id);assert.equal(plan.state.events[0].ref,102);
 assert.deepEqual(plan.state.events.slice(1),local.events);assert.ok(!plan.state.events.some(e=>e.id===source.events[0].id));
 assert.equal(encode(local),l);assert.equal(encode(source),i);
 // An exact repeated import does not add a task, reference or event.
 const retry=await planTransfer(plan.state,transfer(source),later);assert.equal(retry.duplicates,1);assert.equal(retry.added+retry.forks,0);assert.deepEqual(retry.state,plan.state);
});
test('equivalent content ignores local ref/updated and result provenance without changing existing run data',async()=>{
 const l=blank(),t=make(l);t.runs=[result(t)];const incoming=structuredClone(l);
 incoming.next=700;incoming.tasks[0].ref=699;incoming.tasks[0].updated=later;incoming.tasks[0].runs[0].imported=true;
 const plan=await planTransfer(l,transfer(incoming),later);
 assert.equal(plan.duplicates,1);assert.deepEqual(plan.state,l);assert.equal(plan.state.tasks[0].runs[0].imported,false);
});
test('conflicts fork instead of replacing, fork identity is stable across re-import and later edits remain untouched',async()=>{
 const l=blank(),t=make(l,'Main notes');t.notes=[{text:'Local decisions',at:when}];const source=structuredClone(l);
 source.tasks[0].title='Revised on the other device';source.tasks[0].steps=[{id:'one',text:'Verify',done:true}];
 const plan=await planTransfer(l,transfer(source),later),fork=plan.state.tasks[0];
 assert.equal(plan.forks,1);assert.match(fork.id,/^fork-[a-f0-9]{55}$/);assert.equal(fork.ref,102);assert.deepEqual(plan.state.tasks[1],t);
 const again=await planTransfer(plan.state,transfer(source),later);assert.equal(again.duplicates,1);assert.deepEqual(again.state,plan.state);
 // The recipient may have carried on working on the fork. Replaying the same
 // old file must not erase the new work or spawn endless duplicate forks.
 const edited=structuredClone(plan.state);edited.tasks[0].notes.push({text:'New recipient notes',at:later});
 const held=await planTransfer(edited,transfer(source),later);assert.equal(held.held,1);assert.deepEqual(held.state,edited);
});
test('partial pack does not treat excluded notes or runs as a conflicting deletion',async()=>{
 const l=blank(),t=make(l);t.notes=[{text:'Private local notes',at:when}];t.runs=[result(t)];
 const source=structuredClone(t);source.notes=[{text:'Different notes',at:later}];source.runs=[result(t,'Different result')];source.updated=later;
 const plan=await planTransfer(l,transfer(createTaskPack(source)),later);
 assert.equal(plan.duplicates,1);assert.deepEqual(plan.state,l);
 source.steps=[{id:'a',text:'Test changed',done:false}];const fork=await planTransfer(l,transfer(createTaskPack(source)),later);
 assert.equal(fork.forks,1);assert.deepEqual(fork.state.tasks[0].notes,[]);assert.deepEqual(fork.state.tasks[0].runs,[]);assert.deepEqual(fork.state.tasks[0].transfer,{kind:'task-pack',notesIncluded:false,runsIncluded:false});assert.deepEqual(fork.state.tasks[1],t);assert.deepEqual(readBackup(encode(fork.state),false),fork.state);
});
test('full workspace and one-task exports never overwrite or merge foreign journal actions',async()=>{
 const l=blank(),old=make(l),s=blank(),t=make(s);
 for(let i=0;i<203;i++)addEvent(l,old,'note',later);
 const plan=await planTransfer(l,transfer(s),later);
 assert.equal(plan.state.events.length,200);assert.equal(plan.state.events[0].kind,'import');
 assert.deepEqual(plan.state.events.slice(1),l.events.slice(0,199));
 assert.equal(t.ref,101);assert.equal(plan.state.tasks[0].ref,l.next);
});
test('capacity and reference-range checks are all-or-nothing',async()=>{
 const l=blank();for(let i=0;i<199;i++)make(l,'T '+i);const s=blank();make(s,'Incoming 1');make(s,'Incoming 2');
 const before=encode(l);await assert.rejects(planTransfer(l,transfer(s),later),{message:'MERGE_LIMIT'});assert.equal(encode(l),before);
 const full=blank();full.next=1000000;await assert.rejects(planTransfer(full,transfer(s),later),{message:'MERGE_LIMIT'});
 const limit=blank(),existing=make(limit);limit.next=1000000;
 const dup=await planTransfer(limit,transfer(limit),later);assert.equal(dup.duplicates,1);assert.equal(dup.state.tasks[0].id,existing.id);
});
test('combined byte limit rejects the entire import, without partial writes',async()=>{
 const l=blank(),s=blank(),long='a'.repeat(49152),fill=t=>t.runs=Array.from({length:15},()=>result(t,long));
 fill(make(l,'A'));fill(make(l,'B'));fill(make(s,'C'));
 const before=encode(l);assert.ok(before.length<2_000_000);assert.ok(encode(s).length<2_000_000);
 await assert.rejects(planTransfer(l,transfer(s),later),{message:'MERGE_LIMIT'});assert.equal(encode(l),before);
});
