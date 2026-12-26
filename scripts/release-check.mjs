// Verifies allowlists only; never uploads, reads secrets from the environment, or contacts a host.
import {readFile,lstat,readdir} from 'node:fs/promises';
import {resolve,dirname,join,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const {runtime,source}=JSON.parse(await readFile(join(root,'release-files.json'),'utf8'));
assert.deepEqual([...runtime].sort(),['index.html','style.css','app.mjs','core.mjs','assets/mark.svg','assets/rainline-hero.jpg','assets/rainline-loop.webp','assets/signal.svg'].sort());
assert.equal(new Set(source).size,source.length);
const allowed=new Set(source); const ignored=new Set(['.git','node_modules','__pycache__','test-results','playwright-report']);
async function walk(dir){
 for(const e of await readdir(dir,{withFileTypes:true})){
  if(ignored.has(e.name)&&e.isDirectory())continue;
  const path=join(dir,e.name);if(e.isDirectory()){await walk(path);continue}
  const rel=relative(root,path).split('\\').join('/');
  assert(allowed.has(rel),'Unlisted source file: '+rel);
  assert(!e.isSymbolicLink(),'Symlinks not allowed: '+rel);
 }
}
for(const p of source){assert.match(p,/^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9._/-]+$/);const st=await lstat(join(root,p));assert(st.isFile()&&!st.isSymbolicLink(),p);assert(st.size>0&&st.size<2_000_000,p)}
assert(runtime.every(p=>allowed.has(p)));
for(const name of ['desktop','mobile']){const p=await readFile(join(root,'docs',name+'.png'));assert.equal(p.readUInt32BE(0),0x89504e47);assert.equal(p.readUInt32BE(16),name==='desktop'?1440:390);assert.equal(p.readUInt32BE(20),name==='desktop'?900:844)}
await walk(root);console.log(`Release check passed: ${source.length} source files; ${runtime.length} static runtime files.`);
