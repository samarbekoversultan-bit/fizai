import test from 'node:test';
import assert from 'node:assert/strict';
import adminHandler, { administer } from '../netlify/functions/academy-admin.mjs';
import { updateArena } from '../netlify/lib/arena.mjs';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BlobsServer } from '@netlify/blobs/server';
import { setEnvironmentContext } from '@netlify/blobs';
import duels, { identify } from '../netlify/functions/duels.mjs';
import { change, level, play, transact } from '../netlify/lib/arena.mjs';
import { makeRound } from '../netlify/lib/questions.mjs';
import { reward, season } from '../netlify/lib/academy.mjs';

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
  async function send(sub,cmd,aud='fizai-838b9',handler=duels) {
    const payload = {sub,aud,iss:'https://securetoken.google.com/'+aud,auth_time:now,iat:now,exp:now+3600};
    const input = enc({alg:'RS256',kid:'test-key'}) + '.' + enc(payload);
    const jwt = input + '.' + sign('sha256',Buffer.from(input),privateKey).toString('base64url');
    const res = await handler(new Request('http://local.test/duels',{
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
  const api = (id,cmd) => send(id,cmd,undefined,adminHandler);
  const old=process.env.FIZAI_ADMIN_UID;
  try {
    process.env.FIZAI_ADMIN_UID='alice';
    assert.equal((await adminHandler(new Request('http://local.test/admin',{method:'POST'}))).status,401);
    assert.equal((await send('alice',{action:'read'},'other-project',adminHandler)).status,401);
    assert.equal((await api('bob',{action:'read',actor:'alice'})).status,403);
    assert.equal((await api('alice',{action:'access'})).body.authorized,true);
    assert.equal((await send('alice',{action:'grant'})).status,400);
    const before=await send('bob',{action:'dismiss',game:second.body.game.id});
    const gift={action:'grant',kind:'coins',amount:100,version:0,ref:bob.body.me.ref};
    assert.equal((await api('bob',gift)).status,403);
    assert.equal((await api('alice',gift)).body.log[0].value,100);
    assert.equal((await api('alice',gift)).status,409);
    assert.equal((await send('bob',{action:'state'})).body.academy.coins,before.body.academy.coins+100);
  } finally {
    if (old===undefined) delete process.env.FIZAI_ADMIN_UID;
    else process.env.FIZAI_ADMIN_UID=old;
  }
});

function seasonFixture() {
  const db={players:{},queue:{},games:{},last:{}};
  let now=1_000_000;
  const users=Array.from({length:16},(_,i)=>identify('academy-'+i));
  const send=(i,action='state',opts={})=>play(db,users[i],{action,...opts},now);
  const queue=(i,mode,size)=>send(i,'search',{mode,size,grade:9});
  const advance=ms=>now+=ms;
  const player=i=>db.players[users[i].id];
  function answer(i,correct=true) {
    const {game}=send(i);
    const choice=db.games[game.id].questions[game.count].answer;
    return send(i,'answer',{game:game.id,index:game.count,choice:correct?choice:(choice+1)%4});
  }
  return {db,users,send,queue,advance,player,answer};
}

test('daily reward, one-time purchase, equip check, pass and rollover',()=>{
  const {send,player,queue,advance,answer,db}=seasonFixture();
  assert.equal(send(0,'daily').academy.coins,30);
  assert.equal(send(0,'daily').error,'claimed');
  assert.equal(send(0,'purchase',{item:'ice'}).error,'funds');
  assert.equal(send(0,'wear',{item:'legend'}).error,'item');
  advance(86400000);
  send(0,'daily');
  assert.equal(send(0,'purchase',{item:'ice'}).academy.coins,0);
  assert.equal(send(0,'purchase',{item:'ice'}).error,'item');
  assert.equal(send(0).me.wear.frame,'ice');
  player(0).club.xp=990;
  queue(0,'blitz'); queue(1,'blitz'); advance(5100);
  answer(0); advance(60000);
  assert.equal(send(0).game.result.award.coins,22);
  assert.ok(player(0).club.owned.includes('quantum'));
  assert.equal(player(0).club.balance,22);
  send(0); assert.equal(player(0).club.history.length,1);
  advance(30*86400000);
  send(0);
  assert.equal(db.season.number,2);
  assert.equal(player(0).club.balance,522);
  assert.equal(player(0).club.xp,0);
  assert.equal(player(0).club.wear.frame,'ice');
});

test('friends require consent and private challenges and rematches check the target',()=>{
  const {send,users,advance,answer}=seasonFixture();
  const r=i=>users[i].id.slice(0,24);
  send(0);send(1);
  assert.equal(send(0,'challenge',{ref:r(1),grade:9}).error,'missing');
  send(0,'friend',{ref:r(1)});
  assert.deepEqual(send(1).academy.incoming,[r(0)]);
  send(1,'accept',{ref:r(0)});
  assert.ok(send(0).academy.friends.includes(r(1)));
  const {waiting}=send(1,'challenge',{grade:8,ref:r(0)});
  assert.equal(send(2,'join',{code:waiting.code}).error,'code');
  assert.equal(send(0).academy.invitations.length,1);
  const {game}=send(0,'join',{code:waiting.code});
  advance(5000);answer(0);send(1,'forfeit',{game:game.id});
  assert.equal(send(0).game.result.award.xp,0);
  assert.ok(send(0,'rematch',{game:game.id}).waiting);
  const next=send(1,'rematch',{game:game.id});
  assert.equal(next.game.ranked,false);
  assert.notEqual(next.game.id,game.id);
});

test('blitz has 10 tasks in 60s, survival terminates on the first mistake and queues are isolated',()=>{
  const {send,queue,advance,answer}=seasonFixture();
  queue(0,'blitz'); assert.ok(queue(1,'survival').waiting);
  const {game}=queue(2,'blitz');queue(3,'survival');
  assert.equal(game.total,10);assert.equal(game.end-game.start,60000);
  advance(5000);
  for(let i=0;i<6;i++) answer(1);
  assert.equal(answer(1,false).game.stopped,true);
  assert.equal(send(1).game.question,undefined);
  assert.equal(answer(3,false).game.result.status,'loss');
  assert.equal(send(1).me.placements,0);
  assert.equal(send(1).game.result.mine,6);
});

test('2v2 totals use all four players, and one player cannot resign for the whole team',()=>{
  const {send,queue,advance,answer}=seasonFixture();
  for(let i=0;i<4;i++)queue(i,'duo');
  advance(5000);
  const {game}=send(0);
  assert.equal(game.teams[0].length,2);
  answer(0);answer(1);answer(2);
  assert.ok(!send(3,'forfeit',{game:game.id}).game.result);
  advance(91000);
  assert.equal(send(0).game.result.mine,2);
  assert.equal(send(3).game.result.status,'loss');
});

test('clan wars only start with two different full clans and count school XP',()=>{
  const {send,queue,advance,answer}=seasonFixture();
  assert.equal(queue(0,'war').error,'clan');
  for(const i of [0,5]){
    const key=send(i,'createClan',{name:'Clan '+i,school:'School'}).academy.clan;
    for(let k=1;k<5;k++) send(i+k,'joinClan',{key});
  }
  for(let i=0;i<9;i++)assert.ok(queue(i,'war').waiting);
  const {game}=queue(9,'war');
  assert.equal(game.teams[0].length,5);
  advance(5000); answer(4); advance(91000);
  assert.equal(send(0).game.result.status,'win');
  const {academy}=send(0,'dismiss',{game:game.id});
  assert.equal(academy.clans[0].wins,1);
  assert.deepEqual(academy.schools,[['School',20]]);
});

test('8 through 16 player cups advance automatically and award exactly one trophy',()=>{
  for(let size=8;size<=16;size++){
    const {db,queue,users,send,player}=seasonFixture();
    for(let i=0;i<size;i++) queue(i,'cup',size);
    const cup=Object.values(db.cups)[0];
    for(let round=0;round<5 && !cup.ended;round++) {
      for(const g of Object.values(db.games).filter(x=>!x.done)) {
        const i=users.findIndex(x=>x.id===g.ids[1]);
        send(i,'forfeit',{game:g.id});
      }
    }
    assert.equal(cup.live.length,0);
    assert.ok(cup.champion);
    assert.equal(users.slice(0,size).reduce((sum,_,i)=>sum+player(i).club.cups,0),1);
    assert.equal(cup.rounds.flat().filter(x=>x.game).length,size-1);
  }
});

test('concurrent daily claims and purchases cannot duplicate coins or inventory',async()=>{
  const {ask,advance}=fixture();
  await Promise.all([ask(a,'daily'),ask(a,'daily')]);
  assert.equal((await ask(a)).academy.coins,30);
  advance(86400000);
  await ask(a,'daily');
  await Promise.all([ask(a,'purchase',{item:'ice',cost:-300}),ask(a,'purchase',{item:'ice'})]);
  const {academy}=await ask(a);
  assert.equal(academy.coins,0);
  assert.deepEqual(academy.owned,['ice']);
  assert.equal(academy.card.wear.frame,'ice');
});

test('last pass level unlocks a permanent prize and season reset preserves placement and inventory',()=>{
  const {send,player,queue,advance,answer}=seasonFixture();
  send(0);
  const p=player(0);
  p.wins=10;p.club.xp=4990;
  queue(0,'classic');queue(1,'classic');advance(5000);
  answer(0);advance(91000);
  const {game}=send(0);
  assert.equal(game.result.award.levelUp,true);
  send(0,'dismiss',{game:game.id});
  send(0,'wear',{item:'legend'});
  assert.equal(send(0).academy.card.wear.title,'legend');
  advance(30*86400000);
  const view=send(0);
  assert.equal(view.academy.xp,0);
  assert.equal(view.me.elo,1025);
  assert.equal(view.academy.card.wear.title,'legend');
  assert.ok(view.academy.card.medals.includes('50 уровней'));
  assert.equal(view.academy.prize.place,1);
  assert.equal(view.academy.card.chart.at(-1),1025);
});

test('presence payloads are minimal, requests expire from online status, and public cards omit wallet and private history',()=>{
  const {send,advance,users}=seasonFixture();
  const r=users[1].id.slice(0,24);
  send(1,'presence');send(0,'friend',{ref:r});
  assert.deepEqual(send(1,'presence'),{requests:1,invites:0,playing:false});
  assert.ok(send(0).academy.people.find(x=>x.ref===r).online);
  advance(61000);
  assert.ok(!send(0).academy.people.find(x=>x.ref===r).online);
  const {inspected}=send(0,'inspect',{ref:r}).academy;
  for(const k of ['history','balance','owned','incoming','friends','seen']) assert.equal(inspected[k],undefined);
});

const testCode='b'.repeat(48);
const fingerprint=createHash('sha256').update(testCode).digest('hex');
test('only one verified account can claim ownership even if two bind concurrently', async () => {
  const {store}=fixture();
  const api=(user,action,code)=>updateArena(store,db=>administer(db,user.id,{action,code},123,fingerprint));
  assert.deepEqual(await api(a,'access'),{setup:true});
  assert.equal((await api(a,'bind','a'.repeat(48))).status,403);
  assert.equal((await api(a,'read')).status,403);
  const results=await Promise.all([api(a,'bind',testCode),api(b,'bind',testCode)]);
  assert.equal(results.filter(x=>x.authorized).length,1);
  const owner=store.db.owner===a.id?a:b, other=owner===a?b:a;
  assert.equal((await api(owner,'access')).authorized,true);
  assert.equal((await api(other,'bind',testCode)).status,403);
  assert.equal((await api(other,'grant')).status,403);
  assert.equal((await api(other,'read')).status,403);
  assert.ok(!JSON.stringify(store.db).includes(testCode));
});

test('grants are bounded, atomic, versioned, and respect calibration and pass rewards',async()=>{
  const {store,ask,search}=fixture();
  const api=cmd=>updateArena(store,db=>administer(db,a.id,cmd,123,fingerprint));
  await api({action:'bind',code:testCode});
  const ref=b.id.slice(0,24);
  const give=(kind,opts={})=>api({action:'grant',ref,uid:'test-b',kind,version:store.db.players[b.id]?.giftVersion||0,...opts});
  assert.equal((await give('coins',{uid:'test-c',amount:1})).error,'player');
  for (const amount of [0,-1,0.1,100001,'10']) assert.equal((await give('coins',{amount})).error,'amount');
  assert.equal((await give('owner',{amount:1})).error,'kind');
  const results=await Promise.all([give('coins',{amount:7}),give('coins',{amount:7})]);
  assert.equal(results.filter(x=>x.status===409).length,1);
  assert.equal(store.db.players[b.id].club.balance,7);
  assert.equal((await give('elo',{amount:50})).error,'placement');
  assert.equal((await give('xp',{amount:130})).players[0].coins,27);
  const pass=await give('level',{amount:10});
  assert.equal(pass.players[0].xp,1000);
  assert.equal(pass.players[0].coins,207);
  assert.ok(pass.players[0].owned.length);
  assert.equal((await give('level',{amount:9})).error,'owned');
  assert.equal((await give('item',{item:'missing'})).error,'item');
  assert.ok((await give('item',{item:'ice'})).players[0].owned.includes('ice'));
  assert.equal((await give('item',{item:'ice'})).error,'owned');
  assert.equal((await give('collection')).players[0].owned.length,pass.catalog.length);
  assert.equal((await give('cups',{amount:2})).players[0].cups,2);
  const medal=pass.medalNames.at(-1);
  assert.ok((await give('medal',{item:medal})).players[0].medals.includes(medal));
  assert.equal((await give('medal',{item:medal})).error,'owned');
  assert.ok((await ask(b)).academy.card.medals.includes(medal));
  store.db.players[b.id].wins=10;
  assert.equal((await give('elo',{amount:70})).players[0].elo,1070);
  await search(b);
  assert.equal((await give('elo',{amount:1})).error,'playing');
  assert.equal(store.db.grants.length,8);
  assert.equal(store.db.grants[0].recipient,ref);
  assert.ok(!JSON.stringify(await ask(c)).includes('"grants"'));
});

test('activity is opt-in, ephemeral, limited to section and position, and owner-only',async()=>{
  const {store,ask,start}=fixture();
  await start();
  const inspect=now=>administer(store.db,a.id,{action:'read'},now,fingerprint,a.id).players.find(p=>p.ref===b.id.slice(0,24));
  assert.equal(inspect(1005000).live,undefined);
  await ask(b,'activity',{section:'quizzes',step:3,answer:'never-store-this',text:'never-store-this'});
  assert.deepEqual(inspect(1005000).live,{section:'quizzes',step:3,at:1005000});
  assert.ok(!JSON.stringify(await ask(a)).includes('quizzes'));
  assert.ok(!JSON.stringify(store.db).includes('never-store-this'));
  await ask(b,'activity',{section:'play',step:2});
  assert.deepEqual(inspect(1005000).live.game,{mode:'classic',answered:0});
  await ask(b,'activity',{section:null});
  assert.equal(inspect(1005000).live,undefined);
  await ask(b,'activity',{section:'arbitrary input'});
  assert.equal(inspect(1005000).live,undefined);
  await ask(b,'activity',{section:'quizzes',step:500});
  assert.equal(inspect(1005000).live.step,undefined);
  assert.equal(inspect(1050000).live,undefined);
  assert.equal(inspect(1065000).online,false);
});

test('staff keep their own progress but never occupy duel or season places and prizes',()=>{
  const db={players:{},queue:{},games:{},last:{}};
  const staff=['c94d5ce4a1ca0b0899dd574f','7c4690250726bcb399b97a0e'].map(prefix=>({id:prefix.padEnd(64,'0')}));
  const players=Array.from({length:11},(_,i)=>identify('competitor-'+i));
  const read=user=>play(db,user,{action:'state'},1000);
  for (const [i,user] of [...staff,...players].entries()) {
    read(user);
    const p=db.players[user.id];
    p.elo=2500-i;
    p.wins=10;
    p.club.xp=500-i;
  }
  for (const user of staff) {
    const view=read(user);
    assert.equal(view.position,0);
    assert.equal(view.me.challenger,false);
    assert.equal(view.me.elo,db.players[user.id].elo);
    assert.equal(view.academy.place,0);
    assert.equal(view.academy.xp,db.players[user.id].club.xp);
    assert.ok(view.academy.people.some(p=>p.ref===user.id.slice(0,24)));
  }
  const first=read(players[0]), expected=players.slice(0,10).map(p=>p.id.slice(0,24));
  assert.deepEqual(first.top.map(p=>p.ref),expected);
  assert.deepEqual(first.academy.leaders.map(p=>p.ref),expected);
  assert.equal(first.position,1);
  assert.equal(first.academy.place,1);
  assert.equal(read(players[10]).position,11);
  db.clans.test={name:'Test',school:'Test',xp:0,wins:0};
  const ids=[staff[0].id,players[0].id];
  const game={ids,mode:'classic',ranked:true,grade:9,questions:[{answer:0,topic:['x']}],choices:[[0],[0]],done:{}};
  for (const [i,id] of ids.entries()) {
    db.players[id].club.clan='test';
    assert.equal(reward(db,game,i,'draw',1000,1).xp,10);
  }
  assert.equal(db.clans.test.xp,10);
  assert.equal(read(players[0]).academy.schools[0][1],10);
  season(db,db.season.end);
  for (const user of staff) assert.equal(db.players[user.id].club.prize,undefined);
  assert.equal(db.players[players[0].id].club.prize.coins,500);
  assert.equal(db.players[players[9].id].club.prize.place,10);
  assert.equal(db.players[players[10].id].club.prize,undefined);
});
