import eligible from '../../standings.js';
// Public references only. Private identifiers never leave the arena.
export const ref = id => id.slice(0,24);
const DAY = 86400000, PERIOD = DAY * 30;
export const catalog = [
  ['ice','frame','Ледяная орбита',60,'обычный'],
  ['flare','frame','Солнечная корона',180,'редкий'],
  ['dawn','banner','Полярное сияние',100,'редкий'],
  ['eclipse','banner','Затмение',220,'эпический'],
  ['pulse','effect','Пульсар',140,'редкий'],
  ['shower','effect','Звёздный дождь',320,'эпический'],
  ['pilot','title','Пилот',50,'обычный'],
  ['astro','avatar','Космонавт',0,'сезонный',5],
  ['saturn','avatar','Сатурн',0,'сезонный',15],
  ['comet','avatar','Комета',0,'сезонный',25],
  ['satellite','avatar','Спутник',0,'сезонный',35],
  ['galaxy','avatar','Галактика',0,'легендарный',45],
  ['quantum','title','Квантовый механик',0,'сезонный',10],
  ['plasma','frame','Плазма',0,'сезонный',20],
  ['nebula','banner','Туманность',0,'сезонный',30],
  ['nova','effect','Сверхновая',0,'сезонный',40],
  ['legend','title','Легенда орбиты',0,'легендарный',50]
].map(([id,type,name,cost,rarity,level])=>({id,type,name,cost,rarity,level}));
const text = (value,max) => typeof value==='string' ? Array.from(value.replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,' ').trim()).slice(0,max).join('') : '';
const rank = db => Object.entries(db.players).filter(([id,p])=>eligible(id) && p.club?.xp>0)
  .sort(([a,x],[b,y])=>y.club.xp-x.club.xp || a.localeCompare(b));
export const member = p => p.club ??= {
  xp:0, balance:0, owned:[], wear:{}, history:[], streak:0, best:0, topics:{}, cups:0,
  friends:[], incoming:[], bio:'', clan:'', daily:-1
};
export function season(db,now) {
  db.clans ??= {};
  db.season ??= {number:1,end:now+PERIOD};
  if(now<db.season.end) return;
  rank(db).slice(0,10).forEach(([,p],i)=>{
    const coins = i===0 ? 500 : i<3 ? 300 : 100;
    p.club.balance += coins;
    p.club.prize = {season:db.season.number,place:i+1,coins};
  });
  for(const p of Object.values(db.players)) if(p.club) p.club.xp=0;
  for(const clan of Object.values(db.clans)) { clan.xp=0; clan.wins=0; }
  const count = 1+Math.floor((now-db.season.end)/PERIOD);
  db.season.number+=count;
  db.season.end+=count*PERIOD;
}
export const getPlayer = (db,key) => Object.keys(db.players).find(id=>ref(id)===key);
const cleanList = (list,x)=>list.filter(v=>v!==x);
const online = (p,now)=>p?.club?.seen!=null && now-p.club.seen<60000;
const members = (db,key)=>Object.entries(db.players).filter(([,p])=>p.club?.clan===key).map(([id])=>ref(id));
export const socialActions = ['daily','purchase','wear','edit','friend','accept','remove','createClan','joinClan','leaveClan','inspect'];
export function social(db,id,cmd,now) {
  const me=ref(id), c=member(db.players[id]);
  const target=getPlayer(db,cmd.ref);
  const item=catalog.find(x=>x.id===cmd.item);
  switch(cmd.action) {
    case 'inspect': return target ? null : 'missing';
    case 'daily':
      if(c.daily===Math.floor(now/DAY)) return 'claimed';
      c.daily=Math.floor(now/DAY); c.balance+=30; break;
    case 'purchase':
      if(!item?.cost || c.owned.includes(item.id)) return 'item';
      if(c.balance<item.cost) return 'funds';
      c.balance-=item.cost; c.owned.push(item.id); c.wear[item.type]=item.id; break;
    case 'wear':
      if(!item || !c.owned.includes(item.id)) return 'item';
      c.wear[item.type]=cmd.off ? '' : item.id; break;
    case 'edit': c.bio=text(cmd.bio,120); break;
    case 'friend': case 'accept': case 'remove': {
      if(!target || target===id) return 'missing';
      const other=member(db.players[target]), key=cmd.ref;
      if(cmd.action==='friend') {
        if(c.friends.includes(key)||other.incoming.includes(me)) return 'duplicate';
        if(other.incoming.length>=50) return 'full';
        other.incoming.push(me);
      } else if(cmd.action==='accept') {
        if(!c.incoming.includes(key)) return 'missing';
        if(c.friends.length>=100 || other.friends.length>=100) return 'full';
        c.incoming=cleanList(c.incoming,key); other.incoming=cleanList(other.incoming,me);
        c.friends.push(key); other.friends.push(me);
      } else {
        c.friends=cleanList(c.friends,key); other.friends=cleanList(other.friends,me);
        c.incoming=cleanList(c.incoming,key); other.incoming=cleanList(other.incoming,me);
      }
      break;
    }
    case 'createClan': {
      const name=text(cmd.name,28), school=text(cmd.school,40);
      if(c.clan || name.length<2 || school.length<2) return 'clan';
      if(Object.values(db.clans).some(x=>x.name.toLowerCase()===name.toLowerCase())) return 'duplicate';
      let key=me;
      while(db.clans[key]) key+='x';
      c.clan=key; db.clans[key]={name,school,xp:0,wins:0};
      break;
    }
    case 'joinClan':
      if(c.clan || typeof cmd.key!=='string' || !Object.hasOwn(db.clans,cmd.key)) return 'clan';
      if(members(db,cmd.key).length>=30) return 'full';
      c.clan=cmd.key; break;
    case 'leaveClan': {
      const old=c.clan; c.clan='';
      if(old && !members(db,old).length) delete db.clans[old];
      break;
    }
  }
}
export function progress(c,xp) {
  const old=Math.min(50,Math.floor(c.xp/100));
  c.xp+=xp;
  const level=Math.min(50,Math.floor(c.xp/100));
  const bonus=(level-old)*20;
  c.balance+=bonus;
  for(const item of catalog) if(item.level>old && item.level<=level && !c.owned.includes(item.id)) c.owned.push(item.id);
  return bonus;
}
export function reward(db,g,i,status,now,points) {
  const p=db.players[g.ids[i]], c=member(p);
  const correct=g.choices[i].filter((v,k)=>v===g.questions[k].answer).length;
  const win=status==='win';
  const mode=g.mode || (g.ranked?'classic':'friendly');
  const paid=mode!=='friendly' && !g.private && !g.retired?.includes(i) && g.done.quitter!==i;
  const xp=paid && correct ? correct*10 + (win?10:0) : 0;
  const bonus=progress(c,xp);
  const coins=bonus+(xp?correct*2:0);
  c.balance+=coins-bonus;
  if(xp && db.clans[c.clan] && eligible(g.ids[i])) db.clans[c.clan].xp+=xp;
  if(g.ranked) {
    c.streak=win?c.streak+1:0;
    c.best=Math.max(c.best,c.streak);
  }
  g.choices[i].forEach((v,k)=>{
    const q=g.questions[k];
    if(v===q.answer) c.topics[q.topic[0]]=(c.topics[q.topic[0]]||0)+1;
  });
  c.history.unshift({mode,grade:g.grade,at:now,status,points,correct,
    rival:ref(g.ids[(i+g.ids.length/2)%g.ids.length]),
    elo:g.ranked && p.wins+p.draws+p.losses>=10 ? p.elo : undefined});
  c.history.length=Math.min(30,c.history.length);
  return {xp,coins,levelUp:bonus>0};
}
export const medalNames=['Первый матч','Калибровка','Три подряд','Чемпион турнира','Топ-10 сезона','50 уровней','Знаток физики','Помощник команды','За вклад в FizAI'];
export function publicCard(db,id) {
  const p=db.players[id], c=p.club || {}, n=p.wins+p.draws+p.losses;
  const medals=[...(c.giftMedals || [])];
  if(n) medals.push('Первый матч');
  if(n>=10) medals.push('Калибровка');
  if(c.best>=3) medals.push('Три подряд');
  if(c.cups) medals.push('Чемпион турнира');
  if(c.prize) medals.push('Топ-10 сезона');
  if(c.owned?.includes('legend')) medals.push('50 уровней');
  return {ref:ref(id),bio:c.bio||'',wear:c.wear||{},clan:db.clans[c.clan]?.name,
    wins:p.wins,losses:p.losses,draws:p.draws,streak:c.streak||0,best:c.best||0,cups:c.cups||0,medals:[...new Set(medals)],
    topic:Object.entries(c.topics||{}).sort((a,b)=>b[1]-a[1])[0]?.[0],
    elo:n>=10?p.elo:undefined,chart:(c.history||[]).map(x=>x.elo).filter(Boolean).reverse()};
}
export function dashboard(db,id,now,inspect) {
  const c=member(db.players[id]), me=ref(id);
  const ranks=rank(db);
  const clans=Object.entries(db.clans).map(([key,v])=>({key,...v,members:members(db,key)})).sort((a,b)=>b.xp-a.xp);
  const schools=new Map();
  for(const row of clans) schools.set(row.school,(schools.get(row.school)||0)+row.xp);
  const viewed=getPlayer(db,inspect);
  return {season:db.season,xp:c.xp,coins:c.balance,prize:c.prize,catalog,owned:c.owned,
    daily:c.daily!==Math.floor(now/DAY),clan:c.clan,clans,schools:Array.from(schools).sort((a,b)=>b[1]-a[1]),
    friends:c.friends,incoming:c.incoming,history:c.history,card:publicCard(db,id),
    inspected:viewed?publicCard(db,viewed):undefined,
    people:Object.entries(db.players).map(([k,p])=>({ref:ref(k),online:online(p,now),wear:p.club?.wear,
      requested:p.club?.incoming.includes(me)})),
    invitations:Object.entries(db.queue).filter(([,s])=>s.target===me).map(([k,s])=>({ref:ref(k),code:s.code,grade:s.grade,mode:s.mode})),
    leaders:ranks.slice(0,10).map(([k,p])=>({ref:ref(k),xp:p.club.xp})),place:ranks.findIndex(([k])=>k===id)+1};
}
