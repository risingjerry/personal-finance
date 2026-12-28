import json,os,socket,sys,tempfile,threading,unittest
from pathlib import Path
import _env
import pfin.collectors.wechat_watch as W
def msg(chat,kind=1,subtype=0):return {'event':'message','data':{'chat':chat,'message':{'kind':kind,'subtype':subtype}}}
class WatchFilterTests(unittest.TestCase):
 def test_notice_chats_transfers_and_gaps_trigger(self):
  self.assertTrue(W.relevant(msg('gh_3dfda90e39d6')))          # 微信支付
  self.assertTrue(W.relevant(msg('gh_4496ecf4647e')))          # 买单吧
  self.assertTrue(W.relevant(msg('gh_7aa751c79952')))          # 信用卡还款
  self.assertTrue(W.relevant(msg('wxid_x',49,2000)))           # transfer card in a chat
  self.assertTrue(W.relevant({'event':'gap','data':{'chat':'gh_3dfda90e39d6'}}))
 def test_extra_config_bank_chat_triggers(self):
  _env.isolated(wechat_notice_chats={'gh_demo_bank':'bank_notice'})
  self.assertTrue(W.relevant(msg('gh_demo_bank')))
  self.assertTrue(W.relevant({'event':'gap','data':{'chat':'gh_demo_bank'}}))
 def test_ordinary_chat_and_group_messages_do_not(self):
  self.assertFalse(W.relevant(msg('wxid_x')))
  self.assertFalse(W.relevant(msg('123@chatroom',3)))
  self.assertFalse(W.relevant({'event':'gap','data':{'chat':'wxid_x'}}))


class Service:
 """A stand-in read service on a Unix socket: answers ping, and plays `script` to a subscriber then closes."""
 def __init__(self,script,ping_ok=True):
  # A short path: Unix socket paths are limited to ~100 bytes.
  self.dir=tempfile.mkdtemp(dir='/tmp');self.path=os.path.join(self.dir,'s.sock');self.script=script;self.ping_ok=ping_ok;self.pings=0
  self.srv=socket.socket(socket.AF_UNIX,socket.SOCK_STREAM);self.srv.bind(self.path);self.srv.listen(8)
  threading.Thread(target=self.run,daemon=True).start()
 def run(self):
  while True:
   try:c,_=self.srv.accept()
   except OSError:return
   threading.Thread(target=self.serve,args=(c,),daemon=True).start()
 def serve(self,c):
  with c:
   op=json.loads(c.makefile().readline()).get('op')
   if op=='ping':
    self.pings+=1
    if self.ping_ok:c.sendall(b'{"id":1,"ok":true,"data":{}}\n')
    return
   for step in self.script:
    if step is None:threading.Event().wait(0.4)  # quiet long enough for the idle check
    else:c.sendall(step if isinstance(step,bytes) else (json.dumps(step)+'\n').encode())
 def close(self):self.srv.close();os.unlink(self.path);os.rmdir(self.dir)


class SocketEventTests(unittest.TestCase):
 def collect(self,svc,idle=None):
  got=[]
  try:
   for ev in W.socket_events(svc.path,idle):got.append(ev)
  except OSError as e:return got,e
  finally:svc.close()
  return got,None
 def test_events_arrive_in_db_watch_shape_and_pass_the_same_filter(self):
  pay={'event':'message','chat':'gh_3dfda90e39d6','message':{'kind':49,'subtype':5}}
  chat={'event':'message','chat':'wxid_x','message':{'kind':1,'subtype':0}}
  card={'event':'message','chat':'wxid_x','message':{'kind':49,'subtype':2000}}
  gap={'event':'gap','chat':'brandservicesessionholder','reason':'history_behind_session_list'}
  got,err=self.collect(Service([{'event':'subscribed'},pay,chat,card,gap]))
  self.assertEqual([e['event'] for e in got],['subscribed','message','message','message','gap'])
  self.assertEqual(got[1],{'event':'message','data':pay})
  self.assertEqual([W.relevant(e) for e in got],[False,True,False,True,True])
  self.assertIsInstance(err,ConnectionError)  # the service closing the stream ends the follow
 def test_split_lines_and_garbage_are_handled(self):
  line=(json.dumps({'event':'message','chat':'gh_4496ecf4647e','message':{'kind':49}})+'\n').encode()
  got,_=self.collect(Service([{'event':'subscribed'},line[:9],line[9:],b'not json\n',b'[1]\n',line]))
  self.assertEqual([e['event'] for e in got],['subscribed','message','message'])
 def test_watcher_error_ends_the_follow(self):
  got,err=self.collect(Service([{'event':'subscribed'},{'event':'error','reason':'boom'},{'event':'message','chat':'gh_3dfda90e39d6'}]))
  self.assertEqual([e['event'] for e in got],['subscribed']);self.assertIn('boom',str(err))
 def test_quiet_stream_pings_and_keeps_following(self):
  svc=Service([{'event':'subscribed'},None,{'event':'gap','chat':'gh_3dfda90e39d6'}])
  got,_=self.collect(svc,idle=0.1)
  self.assertEqual([e['event'] for e in got],['subscribed','gap']);self.assertGreaterEqual(svc.pings,1)
 def test_quiet_stream_with_a_dead_service_ends_the_follow(self):
  got,err=self.collect(Service([{'event':'subscribed'},None,None,None],ping_ok=False),idle=0.1)
  self.assertEqual([e['event'] for e in got],['subscribed']);self.assertIsInstance(err,OSError)
 def test_missing_socket_is_an_oserror(self):
  with self.assertRaises(OSError):next(W.socket_events('/tmp/pfin-no-such.sock'))


class FollowTests(unittest.TestCase):
 def test_catches_up_on_subscribe_and_notes_only_relevant_events(self):
  svc=Service([{'event':'subscribed'},{'event':'message','chat':'wxid_x','message':{'kind':1}},{'event':'message','chat':'gh_3dfda90e39d6','message':{'kind':49}}])
  calls=[];W_log,W.log=W.log,lambda m:None
  try:why=W.follow(svc.path,lambda:calls.append('note'),lambda:calls.append('catch_up'))
  finally:W.log=W_log;svc.close()
  self.assertEqual(calls,['catch_up','note']);self.assertIn('socket',why)
if __name__=='__main__':unittest.main()
