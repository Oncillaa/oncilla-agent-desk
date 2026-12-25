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
 return {id:t.id,ref:t.ref,title:t.title,brief:t.brief,provider:t.provider,priority:t.priority,state:t.state,steps,notes,runs,created:t.created,updated:t.updated,sample:t.sample===true};
 });
 const events=x.events.map(v=>{need(v&&idok(v.id)&&idok(v.taskId)&&Number.isSafeInteger(v.ref)&&cap(v.title,140)&&EVENTS.includes(v.kind)&&okDate(v.at));return{id:v.id,taskId:v.taskId,ref:v.ref,title:v.title,kind:v.kind,at:v.at}});
 return{schema:1,next:x.next,tasks,events};
}
export function readBackup(str, imported=true){if(typeof str!=='string'||new TextEncoder().encode(str).length>MAX_FILE)throw Error('LIMIT');const s=validate(JSON.parse(str));if(imported)s.tasks.forEach(t=>t.runs.forEach(v=>v.imported=true));return s;}
export function findTasks(s,filter='all',query=''){const q=query.trim().toLowerCase();return s.tasks.filter(t=>(filter==='all'||t.state===filter)&&[t.title,t.provider,'AD-'+t.ref,t.brief].some(x=>x.toLowerCase().includes(q)));}

export function revisedPlan(previous,text){
 const lines=text.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
 if(lines.length>50||lines.some(x=>x.length>400))throw Error('PLAN_LIMIT');
 const pool=[...previous];
 return lines.map(line=>{const i=pool.findIndex(x=>x.text===line);if(i<0)return{id:uid(),text:line,done:false};return pool.splice(i,1)[0]});
}
