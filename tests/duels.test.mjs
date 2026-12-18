import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BlobsServer } from '@netlify/blobs/server';
import { setEnvironmentContext } from '@netlify/blobs';
import duels, { identify } from '../netlify/functions/duels.mjs';
import { change, level, transact } from '../netlify/lib/arena.mjs';
import { makeRound } from '../netlify/lib/questions.mjs';

const a = identify('test-a'), b = identify('test-b'), c = identify('test-c');
function fixture() {
  let now = 1_000_000;
  const store = {
    rev: 0,
    async getWithMetadata() {
      return this.rev ? { data: structuredClone(this.db), etag: String(this.rev) } : null;
    },
    async setJSON(key, state, condition) {
      if (this.rev ? condition.onlyIfMatch !== String(this.rev) : !condition.onlyIfNew) return { modified: false };
      this.db = structuredClone(state);
      this.rev++;
      return { modified: true };
    }
  };
  const ask = (user, action='state', fields={}) => transact(store, user, { action, ...fields }, () => now);
  const search = (user, grade = 9) => ask(user, 'search', { grade });
  const advance = ms => now += ms;
  const start = async () => {
    await search(a);
    const { game } = await search(b);
    advance(5000);
    return game.id;
  };
  return { ask, advance, start, store, search };
}

test('CS2 level boundaries, underdog, floor and zero-sum draws', () => {
  const thresholds = [100,501,751,901,1051,1201,1351,1531,1751,2001];
  for (const [i,n] of thresholds.entries()) {
    assert.equal(level(n), i+1);
    if (i) assert.equal(level(n-1), i);
  }
  assert.equal(level(1000), 4);
  assert.equal(level(5000), 10);
  assert.equal(change(1000,1000,1),25);
  assert.equal(change(1000,1000,0),-25);
  assert.equal(change(1000,1000,0.5),0);
  assert.ok(change(950,1100,1)>25);
  assert.ok(change(1100,950,1)<25);
  assert.ok(change(900,1000,0.5)>0);
  assert.equal(change(105,105,0),-5);
  assert.equal(change(120,100,1),0);
  assert.equal(change(2500,1000,1),1);
  assert.equal(change(1000,2500,0),-1);
});

test('only level 10 players in the top 1000 are Challengers', async () => {
  const { store, ask, search } = fixture();
  const { waiting } = await search(a);
  await ask(a,'cancel',{slot:waiting.id});
  const p = store.db.players[a.id];
  p.elo = 2000; p.wins = 10;
  assert.equal((await ask(a)).me.challenger,false);
  p.elo++;
  assert.equal((await ask(a)).me.challenger,true);
  for (let i=0;i<1000;i++) store.db.players['other'+i] = { ...p, elo: 2002 };
  assert.equal((await ask(a)).me.challenger,false);
});

test('every grade generates five distinct topics with four unique choices', () => {
  for (let grade = 7; grade <= 11; grade++) for (let i = 0; i < 25; i++) {
    const round = makeRound(grade);
    assert.equal(round.length,5);
    assert.equal(new Set(round.map(q=>q.topic[0])).size,5);
    for (const q of round) {
      assert.equal(q.topic.length,3);
      assert.equal(new Set(q.options).size,4);
      assert.ok(q.options[q.answer]>0 && q.law.includes('='));
    }
  }
});

test('public profile references follow verified players through queue, match, results and rankings', async () => {
  const {ask,store,search} = fixture();
  const aRef=a.id.slice(0,24), bRef=b.id.slice(0,24);
  const waiting=await ask(a,'search',{grade:9,ref:bRef,name:'fake',avatar:'fox'});
  assert.equal(waiting.me.ref,aRef);
  Object.assign(store.db.players[a.id],{wins:10,name:'Vega 4D5C'});
  const {game}=await search(b);
  assert.equal(game.opponent.ref,aRef);
  assert.equal(game.opponent.name,undefined);
  assert.equal(game.opponent.avatar,undefined);
  assert.equal((await ask(a)).game.opponent.ref,bRef);
  const result=await ask(b,'forfeit',{game:game.id});
  assert.equal(result.game.opponent.ref,aRef);
  const board=await ask(b,'dismiss',{game:game.id});
  assert.equal(board.top[0].ref,aRef);
  assert.ok(!JSON.stringify([game,result,board]).includes('Vega 4D5C'));
});

test('concurrent search creates one game, identical problems, no answers, no leaked IDs', async () => {
  const { ask, advance, search, store } = fixture();
  await Promise.all([search(a),search(b)]);
  assert.equal(Object.keys(store.db.games).length,1);
  const { game } = await ask(a);
  assert.equal(game.question,undefined);
  assert.equal((await ask(a,'answer',{game:game.id,index:0,choice:0})).game.count,0);
  advance(5000);
  const views = await Promise.all([ask(a),ask(b)]);
  assert.deepEqual(views[0].game.question, views[1].game.question);
  assert.ok(!JSON.stringify(views).includes(b.id));
  assert.ok(!JSON.stringify(views).includes('"answer"'));
  assert.ok(!JSON.stringify(views).includes('"law"'));
  assert.equal((await ask(c,'forfeit',{game:game.id})).game,undefined);
  assert.equal((await ask(a,'answer',{game:game.id,index:0,choice:5})).game.count,0);
  assert.equal((await ask(a,'answer',{game:'stale',index:0,choice:2})).game.count,0);
  const duplicate = () => ask(a,'answer',{game:game.id,index:0,choice:0});
  await Promise.all([duplicate(),duplicate()]);
  assert.equal((await ask(a)).game.count,1);
});

test('full placement match, simultaneous final answers and idempotent ELO settlement', async () => {
  const { start, ask, store } = fixture();
  const game = await start();
  const questions = store.db.games[game].questions;
  for (const [index,q] of questions.entries()) {
    await Promise.all([
      ask(a,'answer',{game,index,choice:q.answer,elo:9999}),
      ask(b,'answer',{game,index,choice:(q.answer+1)%4})
    ]);
  }
  for (let i=0;i<3;i++) {
    const x=await ask(a), y=await ask(b);
    assert.equal(x.game.result.mine,5);
    assert.equal(x.game.result.delta,undefined);
    assert.equal(x.me.placements,1);
    assert.equal(x.me.elo,undefined);
    assert.equal(y.me.elo,undefined);
    assert.equal(store.db.players[a.id].elo,1025);
    assert.equal(store.db.players[b.id].elo,975);
    assert.equal(y.me.losses,1);
    assert.equal(y.game.result.review.length,5);
    assert.equal(x.game.result.review[0].answer,questions[0].answer);
  }
  const lobby = await ask(a,'dismiss',{game});
  assert.equal(lobby.position,0);
  assert.equal(lobby.top.length,0);
  assert.ok((await ask(b)).game.result);
  assert.equal((await ask(a,'forfeit',{game})).me.placements,1);
});

test('rating appears on match ten, normal deltas start at eleven', async () => {
  const {ask, start, store} = fixture();
  const initial = await ask(a);
  assert.equal(initial.placementTotal,10);
  assert.equal(initial.me.placements,0);
  for (let n=1; n<=11; n++) {
    const game = await start();
    const pre = await ask(a);
    if (n<=10) {
      assert.equal(pre.me.elo,undefined);
      assert.equal(pre.game.opponent.level,undefined);
      assert.equal(pre.game.opponent.elo,undefined);
    }
    const loser = n%2 ? b : a;
    await Promise.all([ask(loser,'forfeit',{game}),ask(loser,'forfeit',{game})]);
    for (const player of [a,b]) {
      const {me,game:done} = await ask(player);
      assert.equal(me.placements,Math.min(10,n));
      assert.equal(me.wins+me.losses,n);
      assert.equal(!!done.result.placed,n===10);
      assert.equal(typeof done.result.delta==='number',n>10);
      if (n<10) {
        assert.equal(me.elo,undefined);
        assert.equal(me.level,undefined);
      } else {
        assert.equal(me.elo,store.db.players[player.id].elo);
        assert.equal(me.level,level(me.elo));
      }
      const lobby=await ask(player,'dismiss',{game});
      assert.equal(lobby.top.length,n<10 ? 0 : 2);
      assert.equal(lobby.position>0,n>=10);
    }
  }
});

test('legacy players keep ranked history and old match snapshots cannot expose provisional Elo', async () => {
  const {ask, search, store} = fixture();
  await search(a);
  Object.assign(store.db.players[a.id],{wins:3,draws:3,losses:4,elo:990});
  const {game}=await search(b);
  assert.equal(game.opponent.elo,990);
  Object.assign(store.db.games[game.id].players[1],{level:4,elo:1000});
  const view=await ask(a);
  assert.equal(view.game.opponent.elo,undefined);
  assert.equal(view.game.opponent.level,undefined);
  await ask(b,'forfeit',{game:game.id});
  assert.equal((await ask(a)).game.result.delta,change(990,1000,1));
  const lobby=await ask(b,'dismiss',{game:game.id});
  assert.equal(lobby.position,0);
  assert.equal(lobby.top.length,1);
  assert.equal(lobby.top[0].ref,a.id.slice(0,24));
});

test('class and Elo constraints, expanding search, heartbeat, cancellation and stale slots', async () => {
  const { ask, search, store, advance } = fixture();
  assert.equal((await search(a,15)).error,'grade');
  const first = await search(a,8);
  assert.ok((await search(a,8)).waiting);
  const second = await search(b,9);
  assert.ok(second.waiting);
  assert.ok((await ask(b,'cancel',{slot:first.waiting.id})).waiting);
  await ask(b,'cancel',{slot:second.waiting.id});
  store.db.players[b.id].elo = 1200;
  assert.ok((await search(b,8)).waiting);
  advance(11000);
  assert.ok((await ask(a)).game);
  await search(c,9);
  advance(19000);
  assert.equal((await ask(c)).waiting,undefined);
});

test('friend rooms cannot be stolen by a third player and do not affect rating', async () => {
  const { ask } = fixture();
  const { waiting } = await ask(a,'invite',{grade:11});
  const code = waiting.code;
  assert.match(code,/^[A-F0-9]{8}$/);
  assert.equal((await ask(b,'join',{code:'invalid'})).error,'code');
  assert.ok((await ask(a,'join',{code})).waiting);
  const { game } = await ask(b,'join',{code});
  assert.equal(game.grade,11);
  assert.equal(game.ranked,false);
  assert.equal((await ask(c,'join',{code})).error,'code');
  await ask(a,'forfeit',{game:game.id});
  const win = await ask(b);
  assert.equal(win.game.result.status,'win');
  assert.equal(win.me.wins,0);
  assert.equal(win.me.elo,undefined);
  assert.equal(win.me.placements,0);
  assert.equal(win.game.result.delta,undefined);
});

test('deadlines settle without a connected opponent, both idle voids, forfeit awards once', async () => {
  for (const mode of ['idle','one','draw','quit']) {
    const { ask, advance, start, store } = fixture();
    const game = await start();
    const choice = store.db.games[game].questions[0].answer;
    if (mode==='quit') await ask(b,'forfeit',{game});
    if (mode==='one' || mode==='draw') await ask(a,'answer',{game,index:0,choice});
    if (mode==='draw') await ask(b,'answer',{game,index:0,choice});
    advance(90001);
    const y = await ask(b,'answer',{game,index:mode==='draw'?1:0,choice});
    assert.equal(y.game.result.status,mode==='idle'?'void':mode==='draw'?'draw':'loss');
    assert.equal((await ask(a)).me.placements,mode==='idle'?0:1);
    assert.equal(store.db.players[a.id].elo,['idle','draw'].includes(mode)?1000:1025);
    advance(901_000);
    assert.equal((await ask(a)).game,undefined);
  }
});

test('HTTP handler rejects unauthenticated or invalid input before storage', async () => {
  const endpoint = 'https://local.test/duels';
  assert.equal((await duels(new Request(endpoint))).status,405);
  assert.equal((await duels(new Request(endpoint,{method:'POST'}))).status,401);
  for (const [body,status] of [['invalid',400],['{"action":"state"}',401],['x'.repeat(520),413]]) {
    const res = await duels(new Request(endpoint,{method:'POST',body,headers:{authorization:'Bearer invalid'}}));
    assert.equal(res.status,status);
  }
});

test('real Netlify Blobs emulator and signed local Firebase fixtures, isolated from production', async t => {
  const directory = await mkdtemp(join(tmpdir(),'fizai-duel-test-'));
  const server = new BlobsServer({ directory, token:'test-token', logger:()=>{} });
  const { port, address } = await server.start();
  t.after(async () => {
    await server.stop();
    await rm(directory,{recursive:true,force:true});
  });
  setEnvironmentContext({ siteID:'test-site',token:'test-token',apiURL:address });
  const { privateKey,publicKey } = generateKeyPairSync('rsa',{modulusLength:2048});
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis,'fetch',(url,opts)=>{
    if (String(url).startsWith('https://www.googleapis.com/robot/')) {
      return Promise.resolve(Response.json({'test-key':publicKey.export({type:'spki',format:'pem'})}));
    }
    const target = new URL(url.url || url);
    assert.equal(target.port, String(port));
    assert.ok(['localhost','127.0.0.1','[::1]'].includes(target.hostname));
    return realFetch(url,opts);
  });
  const enc = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now()/1000);
  async function send(sub,cmd,aud='fizai-838b9') {
    const payload = {sub,aud,iss:'https://securetoken.google.com/'+aud,auth_time:now,iat:now,exp:now+3600};
    const input = enc({alg:'RS256',kid:'test-key'}) + '.' + enc(payload);
    const jwt = input + '.' + sign('sha256',Buffer.from(input),privateKey).toString('base64url');
    const res = await duels(new Request('http://local.test/duels',{
      method:'POST',headers:{authorization:'Bearer '+jwt},body:JSON.stringify(cmd)
    }));
    return { status: res.status, body: await res.json() };
  }
  assert.equal((await send('alice',{action:'state'},'other-project')).status,401);
  const first = await send('alice',{action:'search',grade:7});
  assert.equal(first.status,200);
  assert.ok(first.body.waiting);
  const second = await send('bob',{action:'search',grade:7});
  assert.ok(second.body.game.ranked);
  assert.equal(second.body.game.opponent.ref,first.body.me.ref);
  assert.notEqual(second.body.me.ref,first.body.me.ref);
  const third = await send('alice',{action:'forfeit',game:second.body.game.id});
  assert.equal(third.body.me.elo,undefined);
  assert.equal(third.body.me.placements,1);
  const bob = await send('bob',{action:'state'});
  assert.equal(bob.body.me.elo,undefined);
  assert.equal(bob.body.me.placements,1);
});
