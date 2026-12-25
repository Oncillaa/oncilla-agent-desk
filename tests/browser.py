"""Entry-point smoke tests. Uses synthetic text and a provider fixture, never a real AI account.
Install Playwright + Chromium; CHROMIUM_PATH may override its bundled browser.
Run from the root of the repo: python tests/browser.py [--screenshots]
"""
import json, os, sys, tempfile, subprocess, time, urllib.request, socket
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
  p.get_by_role('button',name='Edit task').click();f.get_by_label('Task status (manual)').select_option('active');f.get_by_role('button',name='Save task').click();p.get_by_role('button',name='In progress',exact=True).click();assert p.locator('.task').count()==2
  p.reload();p.get_by_role('searchbox').fill('Review demo');assert p.locator('.task').count()==1;p.locator('.task').click();expect(p.locator('.detail h2')).to_have_text('Review demo layout');passed('Create/edit, filter, plan, notes, handoff download and persistence')
  p.get_by_role('button',name='Journal',exact=True).click();expect(p.get_by_text('Status changed',exact=False)).to_be_visible()
  p.get_by_role('button',name='Connections',exact=True).click()
  with p.expect_download() as out:p.get_by_role('button',name='Export JSON').click()
  exp=json.loads(Path(out.value.path()).read_text());assert len(exp['tasks'])==5
  def upload(v):p.locator('#file').set_input_files({'name':'test.json','mimeType':'application/json','buffer':json.dumps(v).encode()})
  upload({'bad':1});expect(p.get_by_role('status')).to_contain_text('Cannot import')
  exp['tasks'][0]['title']='<img src=x onerror=alert(1)>'
  exp['tasks'][0]['runs']=[dict(text='Only a fixture',model='sample',durationMs=2,at=exp['tasks'][0]['updated'],imported=False)]
  upload(exp);f.get_by_role('button',name='Cancel').click();expect(p.get_by_role('heading',name='Connections',exact=True)).to_be_visible();upload(exp);f.get_by_role('button',name='Replace',exact=True).click();expect(p.locator('.detail h2')).to_have_text(exp['tasks'][0]['title']);assert p.locator('.detail img').count()==0;p.get_by_role('button',name='Runs · 1').click();expect(p.get_by_text('Imported',exact=True)).to_be_visible()
  passed('Portable backup round trip, cancel, schema rejection, escaped content, imported result label')
  p.get_by_role('button',name='Edit task').click();f.get_by_role('button',name='Delete').click();f.get_by_role('button',name='Delete').click();assert p.locator('.task').count()==4;passed('Task deletion with explicit confirmation')
  p.close()
  for w,h in [(320,760),(390,844)]:
   q=b.new_page(viewport={'width':w,'height':h},device_scale_factor=1,is_mobile=True,has_touch=True);q.goto(base);expect(q.locator('.pane.queue')).to_be_visible();assert q.evaluate('document.documentElement.scrollWidth <= innerWidth')
   if '--screenshots' in sys.argv and w==390:q.screenshot(path=str(ROOT/'docs/mobile.png'),animations='disabled')
   q.locator('.task').first.click();expect(q.locator('.detail')).to_be_visible();assert q.evaluate('document.documentElement.scrollWidth <= innerWidth');q.get_by_role('button',name='Назад').click();expect(q.locator('.pane.queue')).to_be_visible()
   q.get_by_role('button',name='Switch to English').click();q.get_by_role('button',name='Connections',exact=True).click();assert q.evaluate('document.documentElement.scrollWidth <= innerWidth');q.close();passed(f'Mobile {w}px: responsive queue, details, navigation')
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
