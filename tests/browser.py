"""Entry-point smoke tests. Uses synthetic text and a provider fixture, never a real AI account.
Install Playwright + Chromium; CHROMIUM_PATH may override its bundled browser.
Run from the root of the repo: python tests/browser.py [--screenshots]
"""
import copy, json, os, sys, tempfile, subprocess, time, urllib.request, socket
from functools import partial
from pathlib import Path
from threading import Thread
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[1]
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*args): pass
def port():
 with socket.socket() as sock:
  sock.bind(('127.0.0.1',0))
  return sock.getsockname()[1]
def main():
 srv=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(ROOT)));Thread(target=srv.serve_forever,daemon=True).start()
 base=f'http://127.0.0.1:{srv.server_port}/'
 results=[]
 def passed(name): results.append(name);print('PASS',name)
 with sync_playwright() as pw:
  b=pw.chromium.launch(headless=True,executable_path=os.environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox'])
  p=b.new_page(viewport={'width':1440,'height':900})
  errors=[];p.on('pageerror',lambda e: errors.append(str(e)))
  p.goto(base);expect(p.get_by_role('heading',name='Рабочий стол')).to_be_visible();assert p.locator('.task').count()==4
  assert p.locator('main#main').count()==1
  p.keyboard.press('Tab');expect(p.locator('.skip')).to_be_focused();p.keyboard.press('Enter');expect(p.locator('main#main')).to_be_focused()
  assert p.evaluate("location.hash")=='#main';passed('Keyboard skip link reaches the one rendered main landmark')
  if '--screenshots' in sys.argv:p.screenshot(path=str(ROOT/'docs/desktop.png'),animations='disabled')
  passed('Desktop: sample tasks, no model runs')
  p.get_by_role('button',name='Switch to English').click()
  p.get_by_role('button',name='New task',exact=True).click();f=p.get_by_role('dialog');f.get_by_label('Title',exact=True).fill('Review demo layout');f.get_by_label('Brief',exact=True).fill('Check keyboard navigation.');f.get_by_label('Profile').select_option('Claude');f.get_by_role('button',name='Save task').click()
  expect(p.locator('.detail h2')).to_have_text('Review demo layout')
  p.get_by_role('textbox',name='New step').fill('Review tab order');p.get_by_role('button',name='Add step').click();p.get_by_role('checkbox',name='Review tab order').check()
  p.get_by_role('button',name='Notes · 0').click();p.get_by_role('textbox',name='New note').fill('Keep this note out of the brief.');p.get_by_role('button',name='Add note').click()
  p.get_by_role('button',name='Handoff',exact=True).click();expect(f.locator('textarea')).to_contain_text('[x] Review tab order');assert 'Keep this note' not in f.locator('textarea').input_value()
  with p.expect_download() as dl:f.get_by_role('button',name='Download .md').click()
  assert dl.value.suggested_filename=='AD-105.md';f.get_by_role('button',name='Cancel').click()
  # A single task pack previews precisely the bytes to download; private
  # notes and results are excluded unless the operator chooses them.
  p.get_by_role('button',name='Review pack').click();expect(f.get_by_role('heading')).to_have_text('Review task pack')
  preview=f.locator('#packPreview');raw_pack=preview.input_value();pack=json.loads(raw_pack)
  assert pack['pack']['scope']=='partial' and pack['pack']['included']=={'notes':False,'runs':False,'journal':False}
  assert len(pack['tasks'])==1 and pack['tasks'][0]['title']=='Review demo layout' and not pack['events']
  assert 'Keep this note' not in raw_pack and not pack['tasks'][0]['runs']
  f.get_by_role('checkbox',name='Include private notes').check();assert 'Keep this note' in preview.input_value()
  f.get_by_role('checkbox',name='Include private notes').uncheck();raw_pack=preview.input_value();assert 'Keep this note' not in raw_pack
  with p.expect_download() as downloaded:f.get_by_role('button',name='Download task JSON').click()
  assert downloaded.value.suggested_filename=='AD-105-handoff.json' and Path(downloaded.value.path()).read_text()==raw_pack
  passed('Exact single-task packet preview and download; private fields excluded by default')
  p.get_by_role('button',name='Edit task').click();f.get_by_label('Task status (manual)').select_option('active');f.get_by_role('button',name='Save task').click();p.get_by_role('button',name='In progress',exact=True).click();assert p.locator('.task').count()==2
  p.reload();p.get_by_role('searchbox').fill('Review demo');assert p.locator('.task').count()==1;p.locator('.task').click();expect(p.locator('.detail h2')).to_have_text('Review demo layout');passed('Create/edit, filter, plan, notes, handoff download and persistence')
  p.get_by_role('button',name='Journal',exact=True).click();expect(p.get_by_text('Status changed',exact=False)).to_be_visible()
  p.get_by_role('button',name='Connections',exact=True).click()
  with p.expect_download() as out:p.get_by_role('button',name='Export JSON').click()
  exp=json.loads(Path(out.value.path()).read_text());assert len(exp['tasks'])==5
  def upload(v,target='#file'):p.locator(target).set_input_files({'name':'test.json','mimeType':'application/json','buffer':json.dumps(v).encode()})
  saved=lambda page:json.loads(page.evaluate("localStorage.getItem('oncilla.agentdesk.v1')"))
  # Same task edited on another device plus an independent task whose ref
  # collides. The preview is read-only and the merge never replaces the desk.
  original=copy.deepcopy(exp['tasks'][0]);assert original['title']=='Review demo layout'
  changed=copy.deepcopy(original);changed['title']='<img src=x onerror=alert(1)>';changed['notes']=[{'text':'Separate source note','at':changed['updated']}]
  imported=copy.deepcopy(original);imported['id']='other-device-1';imported['ref']=106;imported['title']='New incoming task';imported['runs']=[dict(text='Only a fixture',model='sample',durationMs=2,at=imported['updated'],imported=False)]
  incoming=dict(schema=1,next=107,tasks=[changed,imported],events=[])
  before=saved(p);upload(incoming,'#mergeFile');expect(f.get_by_role('heading')).to_have_text('Merge workspaces?')
  assert f.locator('.merge-type.fork').count()==1 and f.locator('.merge-type.added').count()==1 and f.locator('img').count()==0
  assert p.evaluate("localStorage.getItem('oncilla.agentdesk.v1')")==json.dumps(before,separators=(',',':'),ensure_ascii=False)
  f.get_by_role('button',name='Cancel').click();assert saved(p)==before
  upload(incoming,'#mergeFile');f.get_by_role('button',name='Merge',exact=True).click();expect(p.get_by_role('status')).to_contain_text('Merged')
  current=saved(p);assert len(current['tasks'])==7;expect(p.get_by_text('Conflict copy',exact=True)).to_be_visible()
  assert next(t for t in current['tasks'] if t['id']==original['id'])==original
  new=next(t for t in current['tasks'] if t['id']=='other-device-1');assert new['runs'][0]['imported'] and new['ref']!=imported['ref']
  assert len({t['ref'] for t in current['tasks']})==7
  p.get_by_role('button',name='Connections',exact=True).click();upload(incoming,'#mergeFile');expect(f.locator('.merge-type.duplicate')).to_have_count(2)
  f.get_by_role('button',name='Close').click();assert saved(p)==current;passed('Merge preview and cancel; conflicts fork, refs remapped, repeats do not duplicate')
  # A partial packet is forced to merge, even if mistakenly chosen via the
  # legacy Replace-from-backup input.
  packet=copy.deepcopy(pack);packet['tasks'][0].update(id='partial-other',title='Partial handoff')
  upload(packet);expect(f.get_by_role('heading')).to_have_text('Merge workspaces?');expect(f.get_by_text('A partial, single-task pack.',exact=False)).to_be_visible()
  f.get_by_role('button',name='Merge',exact=True).click();expect(p.get_by_role('status')).to_contain_text('Merged');assert len(saved(p)['tasks'])==8
  expect(p.get_by_text('Partial import',exact=True)).to_be_visible();expect(p.get_by_text('notes not included',exact=False)).to_be_visible()
  p.reload();p.locator('.task').first.click();expect(p.get_by_text('Partial import',exact=True)).to_be_visible()
  p.get_by_role('button',name='Connections',exact=True).click();passed('Single-task packet always merges, including via replacement input')
  upload({'bad':1});expect(p.get_by_role('status')).to_contain_text('Cannot import')
  exp['tasks'][0]['title']='<img src=x onerror=alert(1)>'
  exp['tasks'][0]['runs']=[dict(text='Only a fixture',model='sample',durationMs=2,at=exp['tasks'][0]['updated'],imported=False)]
  upload(exp);f.get_by_role('button',name='Cancel').click();expect(p.get_by_role('heading',name='Connections',exact=True)).to_be_visible();upload(exp);f.get_by_role('button',name='Replace',exact=True).click();expect(p.locator('.detail h2')).to_have_text(exp['tasks'][0]['title']);assert p.locator('.detail img').count()==0;p.get_by_role('button',name='Runs · 1').click();expect(p.get_by_text('Imported',exact=True)).to_be_visible()
  passed('Portable backup round trip, cancel, schema rejection, escaped content, imported result label')
  p.get_by_role('button',name='Edit task').click();f.get_by_role('button',name='Delete').click();f.get_by_role('button',name='Delete').click();expect(p.locator('.task')).to_have_count(4);passed('Task deletion with explicit confirmation')
  p.close()
  for w,h in [(320,760),(390,844)]:
   q=b.new_page(viewport={'width':w,'height':h},device_scale_factor=1,is_mobile=True,has_touch=True);q.goto(base);expect(q.locator('.pane.queue')).to_be_visible();assert q.evaluate('document.documentElement.scrollWidth <= innerWidth')
   if '--screenshots' in sys.argv and w==390:q.screenshot(path=str(ROOT/'docs/mobile.png'),animations='disabled')
   q.locator('.task').first.click();expect(q.locator('.detail')).to_be_visible();assert q.evaluate('document.documentElement.scrollWidth <= innerWidth')
   q.get_by_role('button',name='Подготовить пакет').click();dialog=q.get_by_role('dialog');expect(dialog.get_by_role('button',name='Скачать пакет JSON')).to_be_visible()
   assert dialog.evaluate('(d)=>d.scrollWidth <= d.clientWidth+1');dialog.get_by_role('button',name='Отмена').click()
   q.get_by_role('button',name='Назад').click();expect(q.locator('.pane.queue')).to_be_visible()
   q.get_by_role('button',name='Switch to English').click();q.get_by_role('button',name='Connections',exact=True).click();assert q.evaluate('document.documentElement.scrollWidth <= innerWidth')
   q.locator('#mergeFile').set_input_files({'name':'mobile-pack.json','mimeType':'application/json','buffer':json.dumps(packet).encode()});expect(dialog.get_by_role('heading')).to_have_text('Merge workspaces?')
   assert dialog.evaluate('(d)=>d.scrollWidth <= d.clientWidth+1');dialog.get_by_role('button',name='Merge',exact=True).click();expect(q.get_by_role('status')).to_contain_text('Merged');assert saved(q)['tasks'][0]['title']=='Partial handoff'
   q.close();passed(f'Mobile {w}px: responsive queue, details, pack preview and merge')
  # Two real tabs on one browser origin: stale writes must not erase the
  # saved tab, even though the stale tab can still export its own unsaved work.
  ctx=b.new_context(viewport={'width':1280,'height':800});first=ctx.new_page();stale=ctx.new_page()
  first.goto(base);stale.goto(base);first.get_by_role('button',name='Switch to English').click();expect(stale.get_by_role('alert')).to_contain_text('В другой вкладке')
  # Reload to sync the language and same saved baseline; retain a query while
  # the other tab changes data.
  stale.reload();stale.get_by_role('searchbox').fill('keep draft search')
  def new_task(page,title):
   page.get_by_role('button',name='New task',exact=True).click();dialog=page.get_by_role('dialog');dialog.get_by_label('Title',exact=True).fill(title);dialog.get_by_role('button',name='Save task').click()
  new_task(first,'First-tab change');expect(first.get_by_role('status')).to_contain_text('Saved')
  expect(stale.get_by_role('alert')).to_contain_text('Another tab changed the saved desk');expect(stale.get_by_role('searchbox')).to_have_value('keep draft search')
  new_task(stale,'Stale-tab change');expect(stale.get_by_role('status')).to_contain_text('only in this tab')
  assert {x['title'] for x in saved(first)['tasks']}.issuperset({'First-tab change'})
  assert 'Stale-tab change' not in {x['title'] for x in saved(first)['tasks']}
  with stale.expect_download() as rescue:stale.get_by_role('button',name='Export this tab').click()
  recovered=json.loads(Path(rescue.value.path()).read_text());assert 'Stale-tab change' in {x['title'] for x in recovered['tasks']}
  stale.get_by_role('button',name='Reopen saved desk').click();stale.get_by_role('dialog').get_by_role('button',name='Reopen').click()
  expect(stale.locator('.tasktitle').first).to_have_text('First-tab change');assert stale.get_by_role('alert').count()==0
  stale.get_by_role('button',name='Connections',exact=True).click()
  stale.locator('#mergeFile').set_input_files({'name':'rescue.json','mimeType':'application/json','buffer':json.dumps(recovered).encode()})
  stale.get_by_role('dialog').get_by_role('button',name='Merge',exact=True).click();expect(stale.get_by_role('status')).to_contain_text('Merged')
  assert {x['title'] for x in saved(stale)['tasks']}.issuperset({'First-tab change','Stale-tab change'})
  ctx.close();passed('Two real tabs: stale writes blocked, draft field retained, export/reopen/merge recovers both tasks')
  # Corrupt/unavailable storage is never overwritten by an in-memory edit.
  ctx=b.new_context();ctx.add_init_script("localStorage.setItem('oncilla.agentdesk.v1','INVALID_ORIGINAL');localStorage.setItem('agentdesk.lang','en');")
  q=ctx.new_page();q.goto(base);expect(q.get_by_role('alert')).to_contain_text('Original data was not overwritten');new_task(q,'Recover in memory')
  expect(q.get_by_role('status')).to_contain_text('only in this tab');assert q.evaluate("localStorage.getItem('oncilla.agentdesk.v1')")=='INVALID_ORIGINAL'
  with q.expect_download() as recovery:q.get_by_role('button',name='Export this tab').click()
  assert json.loads(Path(recovery.value.path()).read_text())['tasks'][0]['title']=='Recover in memory';ctx.close();passed('Invalid saved data preserved; memory-only recovery exports successfully')
  # A same-origin fixture verifies explicit UI approval and saved response, not real inference.
  p=b.new_page();p.goto(base);p.get_by_role('button',name='Switch to English').click()
  calls=[]
  def mock(route):
   path=route.request.url.split('/api/')[-1];calls.append((path,route.request.post_data_json if route.request.method=='POST' else None))
   bodies={'health':{'ok':True,'version':1,'ollama':{'enabled':True}},'ollama/models':{'ok':True,'models':[{'name':'fixture-local','size':1000}]},'ollama/run':{'ok':True,'result':{'model':'fixture-local','text':'UI fixture reply','durationMs':123}}}
   route.fulfill(json=bodies[path])
  p.route('**/api/**',mock);p.get_by_role('button',name='Connections',exact=True).click();assert not calls
  p.get_by_role('button',name='Check bridge').click();p.get_by_role('button',name='List models').click();expect(p.get_by_text('fixture-local',exact=True)).to_be_visible()
  p.get_by_role('button',name='Desk',exact=True).click();p.locator('[data-id="sample-2"]').click();p.get_by_role('button',name='Review request').click();f=p.get_by_role('dialog');f.get_by_role('button',name='Send to Ollama').click();assert len(calls)==2;f.get_by_role('checkbox').check();f.get_by_role('button',name='Send to Ollama').click();expect(p.get_by_text('UI fixture reply',exact=True)).to_be_visible();assert [x[0] for x in calls]==['health','ollama/models','ollama/run'];assert calls[-1][1]['consent'] is True
  passed('Local inference UX with fixture: no implicit network call, explicit consent, displayed result')
  p.get_by_role('button',name='Review pack').click();pack_dialog=p.get_by_role('dialog');preview=pack_dialog.locator('#packPreview')
  assert 'UI fixture reply' not in preview.input_value();pack_dialog.get_by_role('checkbox',name='Include model results').check();assert 'UI fixture reply' in preview.input_value()
  pack_dialog.get_by_role('button',name='Cancel').click();assert [x[0] for x in calls]==['health','ollama/models','ollama/run'];passed('Model results can be included only by explicit selection; preview adds no provider calls')
  p.close()
  # Built-in bridge is tested unmocked, provider disabled (no model needed).
  hp=port();proc=subprocess.Popen(['node','bridge/server.mjs','--port',str(hp)],cwd=ROOT,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True)
  try:
   u=f'http://127.0.0.1:{hp}/'
   for _ in range(60):
    try:
     with urllib.request.urlopen(u,timeout=.25) as response:
      if response.status==200:break
    except OSError:time.sleep(.08)
   else:raise RuntimeError('bridge failed: '+(proc.stdout.read() if proc.poll() is not None else 'timeout'))
   p=b.new_page();p.goto(u);p.get_by_role('button',name='Подключения',exact=True).click();p.get_by_role('button',name='Проверить мост').click();expect(p.get_by_text('Модель отключена',exact=True)).to_be_visible();p.close();passed('Real bridge serves UI; health reports disabled provider')
  finally:proc.terminate();proc.wait(timeout=5)
  b.close()
  assert not errors,errors
 srv.shutdown()
 print(f'{len(results)} scenario groups passed.')
if __name__=='__main__':main()
