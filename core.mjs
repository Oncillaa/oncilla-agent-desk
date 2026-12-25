export const SCHEMA = 1, STORAGE = 'oncilla.agentdesk.v1', MAX_FILE = 2_000_000;
export const PROVIDERS = ['Codex','Claude','Ollama'], STATES = ['queue','active','done'], PRIORITIES = ['normal','high','low'];
export const EVENTS = ['created','updated','state','step','note','handoff','run','error','import','remove'];
const cap=(v,n)=> typeof v==='string' && v.length<=n, okDate=v=>cap(v,40)&&!Number.isNaN(Date.parse(v));
const idok=v=>cap(v,60)&&/^[A-Za-z0-9_-]+$/.test(v);
export const uid=()=>globalThis.crypto?.randomUUID?.()||('local-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2));
export const blank=()=>({schema:SCHEMA,next:101,tasks:[],events:[]});
export function createTask(s, v, now=new Date().toISOString()){
 const title=String(v.title||'').trim(); if(!title||title.length>140) throw Error('TITLE');
 if(!PROVIDERS.includes(v.provider)||!PRIORITIES.includes(v.priority)||!cap(v.brief??'',8000)) throw Error('INVALID');
 if(s.tasks.length>=200||s.next>999999) throw Error('LIMIT');
 const t={id:uid(),ref:s.next++,title,brief:v.brief??'',provider:v.provider,priority:v.priority,state:'queue',steps:[],notes:[],runs:[],sample:false,created:now,updated:now};
 s.tasks.unshift(t); addEvent(s,t,'created',now);return t;
}
export function addEvent(s,t,kind,now=new Date().toISOString()){ t.updated=now;s.events.unshift({id:uid(),taskId:t.id,ref:t.ref,title:t.title,kind,at:now});s.events=s.events.slice(0,200); }
export const prompts={
 ru:[
 ['Проверить сборку перед релизом','Подготовь план проверки офлайн-приложения перед релизом. Не меняй файлы: нужны шаги, ожидаемые результаты и критерии готовности.',['Проверить чистый старт','Пройти основной сценарий','Записать критерии приёмки']],
 ['Собрать заметки к релизу','Собери из списка изменений краткие заметки для пользователя. Отдели новые функции от исправлений.',['Сгруппировать изменения','Сверить формулировки']],
 ['Разобрать отзывы локально','Определи повторяющиеся темы из примера: «Нужен экспорт», «Хочу сохранять копию», «Добавьте поиск». Не придумывай новые отзывы.',['Выделить темы','Отметить ограничения выборки']],
 ['Уточнить мобильный сценарий','Составь короткий сценарий ручной проверки очереди задач на узком экране.',['Пройти путь одной рукой']]
 ],
 en:[
 ['Review the release build','Prepare an offline app release check. Do not edit files: list the steps, expected outcomes and acceptance criteria.',['Check a clean start','Walk the primary flow','Write acceptance criteria']],
 ['Draft release notes','Turn a changelog into concise release notes. Separate new features from fixes.',['Group the changes','Review the wording']],
 ['Triage feedback locally','Find common themes in this sample: “Need an export”, “I want a backup”, “Please add search”. Do not invent extra responses.',['Identify common themes','Call out sample limits']],
 ['Map the mobile flow','Design a quick manual check of the task queue on a narrow screen.',['Test the one-handed flow']]
 ]};
export function seeded(lang='ru'){
 const s=blank(); const now='2026-01-01T12:00:00.000Z';
 prompts[lang].forEach(([title,brief,steps],i)=>{const t=createTask(s,{title,brief,provider:['Codex','Claude','Ollama','Codex'][i],priority:['high','normal','normal','low'][i]},now);t.id='sample-'+i;t.sample=true;t.steps=steps.map((text,j)=>({id:'s'+j,text,done:i===0&&j===0}));t.state=i===1?'active':i===3?'done':'queue';if(i===3)t.steps.forEach(x=>x.done=true);});
 s.tasks.reverse();s.events=[];return s;
}
export function translateSamples(s,from,to){
 s.tasks.forEach(t=>{if(!t.sample||!/^sample-[0-3]$/.test(t.id))return;const i=+t.id.slice(-1),a=prompts[from][i],b=prompts[to][i];if(t.title===a[0])t.title=b[0]; if(t.brief===a[1])t.brief=b[1];t.steps.forEach(step=>{const j=a[2].indexOf(step.text);if(j>=0)step.text=b[2][j]})});
}
export function handoff(t,lang='en'){
 const r=lang==='ru';return [`# AD-${t.ref} / ${t.title}`,`${r?'Профиль':'Profile'}: ${t.provider}`,t.brief,...(t.steps.length?['',r?'План:':'Plan:',...t.steps.map(x=>`- [${x.done?'x':' '}] ${x.text}`)]:[])].filter(x=>x!=null).join('\n');
}
function need(q){if(!q)throw Error('INVALID_BACKUP');}
export function validate(x){
 need(x&&typeof x==='object'&&x.schema===1&&Number.isSafeInteger(x.next)&&x.next>=101&&x.next<=1e6&&Array.isArray(x.tasks)&&x.tasks.length<=200&&Array.isArray(x.events)&&x.events.length<=200);
 const us=new Set,rs=new Set;
 const tasks=x.tasks.map(t=>{
 need(t&&idok(t.id)&&!us.has(t.id)&&Number.isSafeInteger(t.ref)&&t.ref>=101&&t.ref<x.next&&!rs.has(t.ref)&&cap(t.title,140)&&t.title.trim().length&&cap(t.brief,8000)&&PROVIDERS.includes(t.provider)&&PRIORITIES.includes(t.priority)&&STATES.includes(t.state)&&okDate(t.created)&&okDate(t.updated));
 us.add(t.id);rs.add(t.ref);need(Array.isArray(t.steps)&&t.steps.length<=50&&Array.isArray(t.notes)&&t.notes.length<=50&&Array.isArray(t.runs)&&t.runs.length<=15);
 const ids=new Set;
 const steps=t.steps.map(v=>{need(v&&idok(v.id)&&!ids.has(v.id)&&cap(v.text,400)&&v.text.trim().length&&typeof v.done==='boolean');ids.add(v.id);return {id:v.id,text:v.text,done:v.done}});
 const notes=t.notes.map(v=>{need(v&&cap(v.text,2000)&&v.text.trim().length&&okDate(v.at));return{text:v.text,at:v.at}});
 const runs=t.runs.map(v=>{need(v&&cap(v.text,49152)&&cap(v.model,160)&&okDate(v.at)&&Number.isFinite(v.durationMs)&&v.durationMs>=0);return{text:v.text,model:v.model,durationMs:v.durationMs,at:v.at,imported:!!v.imported}});
 const transfer=t.transfer;
 if(transfer!==undefined)need(transfer&&transfer.kind==='task-pack'&&typeof transfer.notesIncluded==='boolean'&&typeof transfer.runsIncluded==='boolean');
 return {id:t.id,ref:t.ref,title:t.title,brief:t.brief,provider:t.provider,priority:t.priority,state:t.state,steps,notes,runs,created:t.created,updated:t.updated,sample:t.sample===true,...(transfer?{transfer:{kind:'task-pack',notesIncluded:transfer.notesIncluded,runsIncluded:transfer.runsIncluded}}:{})};
 });
 const events=x.events.map(v=>{need(v&&idok(v.id)&&idok(v.taskId)&&Number.isSafeInteger(v.ref)&&cap(v.title,140)&&EVENTS.includes(v.kind)&&okDate(v.at));return{id:v.id,taskId:v.taskId,ref:v.ref,title:v.title,kind:v.kind,at:v.at}});
 return{schema:1,next:x.next,tasks,events};
}
function decodeBackup(str){if(typeof str!=='string'||new TextEncoder().encode(str).length>MAX_FILE)throw Error('LIMIT');return JSON.parse(str);}
function markImported(s){s.tasks.forEach(t=>t.runs.forEach(v=>v.imported=true));return s;}
export function readBackup(str, imported=true){const s=validate(decodeBackup(str));return imported?markImported(s):s;}

// A task pack is intentionally partial: it holds exactly one task, never an
// operator journal, and by default leaves notes and model results out. It is
// an ordinary schema-1 backup with an explicit scope marker, so older readers
// can still parse the task without understanding the new UI.
export function createTaskPack(task,{notes=false,runs=false}={}){
 need(typeof notes==='boolean'&&typeof runs==='boolean');
 const s=validate({schema:SCHEMA,next:task.ref+1,tasks:[task],events:[]});
 if(!notes)s.tasks[0].notes=[];
 if(!runs)s.tasks[0].runs=[];
 return {...s,pack:{kind:'task',version:1,scope:'partial',included:{notes,runs,journal:false}}};
}

export function parseTransfer(str){
 const raw=decodeBackup(str),s=markImported(validate(raw));
 if(!Object.hasOwn(raw,'pack'))return {kind:'workspace',state:s,notes:true,runs:true};
 const p=raw.pack;
 need(p&&p.kind==='task'&&p.version===1&&p.scope==='partial'&&p.included&&
  typeof p.included.notes==='boolean'&&typeof p.included.runs==='boolean'&&p.included.journal===false&&
  s.tasks.length===1&&s.events.length===0&&
  (p.included.notes||s.tasks[0].notes.length===0)&&(p.included.runs||s.tasks[0].runs.length===0));
 return {kind:'task',state:s,notes:p.included.notes,runs:p.included.runs};
}

// Local references are reassigned for newly imported tasks. Compare the
// actual included content, not the reference, timestamp of an edit, or
// imported-result labels. Omitted private fields are not evidence of conflict.
function transferContent(t,notes,runs){
 return JSON.stringify({
  title:t.title,brief:t.brief,provider:t.provider,priority:t.priority,state:t.state,
  steps:t.steps,created:t.created,sample:t.sample,
  ...(notes?{notes:t.notes}:{}),
  ...(runs?{runs:t.runs.map(({imported,...r})=>r)}:{})
 });
}
async function conflictId(source,content,notes,runs){
 // Backend is never contacted. Secure contexts (HTTPS or localhost) provide
 // Web Crypto; if unavailable, stop rather than invent a conflicting ID.
 if(!globalThis.crypto?.subtle)throw Error('MERGE_CRYPTO');
 const data=new TextEncoder().encode(JSON.stringify([source,notes,runs,content]));
 const digest=new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',data));
 return 'fork-'+Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('').slice(0,55);
}

// Dry-run the whole merge on validated copies. No source journal is replayed;
// new local journal entries track the imported tasks. A fork gets a stable
// identity, so retrying the exact same conflicting packet cannot add a second
// copy. Existing work is never overwritten, even if a fork was later edited.
export async function planTransfer(local,transfer,now=new Date().toISOString()){
 const s=validate(local),incoming=markImported(validate(transfer.state));
 const {kind,notes,runs}=transfer;
 need(['workspace','task'].includes(kind)&&typeof notes==='boolean'&&typeof runs==='boolean'&&okDate(now));
 if(kind==='workspace')need(notes&&runs);
 else need(incoming.tasks.length===1&&incoming.events.length===0&&(notes||incoming.tasks[0].notes.length===0)&&(runs||incoming.tasks[0].runs.length===0));
 const byId=new Map(s.tasks.map(t=>[t.id,t])),mapping=[];
 const existingContent=new Map(s.tasks.map(t=>[t.id,transferContent(t,notes,runs)])),addedTasks=[];
 for(const t of incoming.tasks){
  const sourceRef=t.ref,content=transferContent(t,notes,runs),old=byId.get(t.id);
  if(old&&existingContent.get(t.id)===content){mapping.push({type:'duplicate',from:sourceRef,to:old.ref,title:t.title});continue}
  let type='added',id=t.id;
  if(old){
   type='fork';id=await conflictId(t.id,content,notes,runs);
   if(byId.has(id)){
    const copy=byId.get(id);
    mapping.push({type:existingContent.get(id)===content?'duplicate':'held',from:sourceRef,to:copy.ref,title:t.title});
    continue;
   }
  }
  if(s.tasks.length+addedTasks.length>=200||s.next>999999)throw Error('MERGE_LIMIT');
  const copy={...t,id,ref:s.next++,...(kind==='task'?{transfer:{kind:'task-pack',notesIncluded:notes,runsIncluded:runs}}:{})};
  addedTasks.push(copy);byId.set(id,copy);existingContent.set(id,content);
  mapping.push({type,from:sourceRef,to:copy.ref,title:copy.title});
  // Journal entry must not update the source task timestamp: a later import
  // compares the original content, and imported files retain their own dates.
  s.events.unshift({id:uid(),taskId:copy.id,ref:copy.ref,title:copy.title,kind:'import',at:now});
 }
 s.tasks.unshift(...addedTasks);s.events=s.events.slice(0,200);
 if(new TextEncoder().encode(JSON.stringify(s)).length>MAX_FILE)throw Error('MERGE_LIMIT');
 return {state:validate(s),mapping,added:mapping.filter(m=>m.type==='added').length,
  forks:mapping.filter(m=>m.type==='fork').length,duplicates:mapping.filter(m=>m.type==='duplicate').length,held:mapping.filter(m=>m.type==='held').length};
}
export function findTasks(s,filter='all',query=''){const q=query.trim().toLowerCase();return s.tasks.filter(t=>(filter==='all'||t.state===filter)&&[t.title,t.provider,'AD-'+t.ref,t.brief].some(x=>x.toLowerCase().includes(q)));}

export function revisedPlan(previous,text){
 const lines=text.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
 if(lines.length>50||lines.some(x=>x.length>400))throw Error('PLAN_LIMIT');
 const pool=[...previous];
 return lines.map(line=>{const i=pool.findIndex(x=>x.text===line);if(i<0)return{id:uid(),text:line,done:false};return pool.splice(i,1)[0]});
}
