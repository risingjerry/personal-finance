"""Real-time WeChat Pay / bank-card / transfer ingestion: react to new local-DB messages instead of polling.

Where the events come from:
  config.json "wechat_event_socket"   the Unix socket of a resident read service that is already running (line JSON:
                                      {"op":"subscribe"} -> one event per line). No child process, nothing to do while
                                      idle; when the service is away it reconnects with backoff.
  otherwise                           `<wechat_reader> db-watch` as a child process (config.json "wechat_reader").
When a new message lands in a notice chat, or a transfer / red-packet card arrives in any chat, it runs
collect -> import -> library after a short quiet period, and once after every (re)connect to pick up what was missed.
Read-only on WeChat. Run: python3 -m pfin.collectors.wechat_watch
"""
import datetime,json,os,socket,subprocess,sys,threading,time
from ..config import cfg
from .wechat_notices import notice_chats,reader
QUIET=3.0  # seconds without new relevant events before ingesting (cards often arrive in bursts)
TRANSFER_SUBTYPES={2000,2001}  # 微信转账 / 红包 app messages
PING_IDLE=300.0  # quiet seconds on the socket before checking the service still answers


def log(msg):print(datetime.datetime.now(cfg().tz).strftime('%F %T'),msg,flush=True)


def relevant(ev):
 d=ev.get('data') or {};chat=d.get('chat') or '';watched=notice_chats()
 if ev.get('event')=='gap':return chat in watched or chat=='brandservicesessionholder'
 if ev.get('event')!='message':return False
 m=d.get('message') or {}
 return chat in watched or (m.get('kind')==49 and m.get('subtype') in TRANSFER_SUBTYPES)


def ping(path):
 """Raise OSError unless the service answers a ping within 5 seconds."""
 with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as s:
  s.settimeout(5);s.connect(path);s.sendall(b'{"id":1,"op":"ping","args":{}}\n')
  if not s.recv(1<<16):raise ConnectionError('no answer to ping')


def socket_events(path,idle=None):
 """Events of a resident read service, shaped like db-watch lines ({'event','data'}); raises OSError when it goes away."""
 idle=PING_IDLE if idle is None else idle
 with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as s:
  s.settimeout(10);s.connect(path);s.sendall(b'{"op":"subscribe"}\n');s.settimeout(idle);buf=b''
  while True:
   try:chunk=s.recv(1<<16)
   except socket.timeout:ping(path);continue
   if not chunk:raise ConnectionError('service closed the stream')
   *lines,buf=(buf+chunk).split(b'\n')
   for line in lines:
    try:e=json.loads(line)
    except ValueError:continue
    if not isinstance(e,dict):continue
    if e.get('event')=='error':raise ConnectionError(f"service watcher failed: {e.get('reason')}")
    yield {'event':e.get('event'),'data':e}


def ingest():
 """collect -> import -> library; the lock dir keeps it from overlapping the scheduled SMS job."""
 lock=cfg().home/'.ingest.lock'
 try:lock.mkdir()
 except FileExistsError:log('ingest skipped: another run holds the lock');return
 try:
  py=cfg().python if cfg().python and os.path.exists(cfg().python) else sys.executable
  for cmd in ([sys.executable,'-m','pfin.collectors.wechat_notices'],[py,'-m','pfin','import'],[sys.executable,'-m','pfin','library']):
   r=subprocess.run(cmd,cwd=os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),capture_output=True,text=True,timeout=600)
   if r.returncode:log(f'{" ".join(cmd[1:])} failed: {r.stderr.strip()[-300:]}');return
  log('ingested')
 finally:lock.rmdir()


def follow(path,note,catch_up):
 """Follow the read service until it goes away; returns why it ended."""
 try:
  for ev in socket_events(path):
   # Subscribed first, then catch up: nothing committed in between can be missed.
   if ev['event']=='subscribed':log('watching (socket)');catch_up()
   elif relevant(ev):note()
 except OSError as e:return f'socket {type(e).__name__}: {e}'
 return 'socket stream ended'


def follow_child(note):
 """Follow `<wechat_reader> db-watch` until it exits; returns why it ended."""
 proc=subprocess.Popen([*reader(),'db-watch','--client',cfg().wechat_client,'--seconds','0'],stdout=subprocess.PIPE,text=True)
 log('watching')
 try:
  for line in proc.stdout:
   try:ev=json.loads(line)
   except ValueError:continue
   if relevant(ev):note()
  proc.wait()
 except KeyboardInterrupt:
  proc.terminate();proc.wait();raise
 return f'db-watch exited {proc.returncode}'


def main():
 pending=threading.Event();last=[0.0];caught=[False]
 def note():last[0]=time.monotonic();pending.set()
 def catch_up():caught[0]=True;last[0]=time.monotonic()-QUIET;pending.set()
 def worker():
  while True:
   pending.wait()
   while time.monotonic()-last[0]<QUIET:time.sleep(0.5)
   pending.clear();ingest()
 threading.Thread(target=worker,daemon=True).start()
 path=getattr(cfg(),'wechat_event_socket',None)
 path=os.path.expanduser(path) if path else None
 if not path:catch_up()  # once on start; with a socket, the moment it is subscribed
 backoff=2.0
 while True:
  started=time.monotonic()
  try:why=follow(path,note,catch_up) if path else follow_child(note)
  except KeyboardInterrupt:return
  lived=time.monotonic()-started
  if lived>=60.0:backoff=2.0
  log(f'{why} after {lived:.1f}s; reconnecting in {backoff:.0f}s')
  time.sleep(backoff)
  backoff=min(30.0,backoff*2)
  # The child has no "subscribed" moment: catch up before it restarts, in case events landed meanwhile.
  # A socket that was never reachable still gets its one catch-up on start.
  if not path or not caught[0]:catch_up()


if __name__=='__main__':main()
