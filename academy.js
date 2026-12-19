// Academy screens share the duel session and the public FizAI profile directory.
window.createAcademy = function({stage, esc, face, nickname, render, request, user, state, getGrade, lookup, paint}) {
  let page='play', mode='classic', size=8, filter='', inspect='', detail, draft, clanName='', school='';
  const modes={
    classic:['Рейтинг','bolt','5 задач · 90 секунд · 1 × 1','Побеждает тот, кто решит больше задач. Матч учитывается в калибровке и ELO.'],
    blitz:['Блиц','stopwatch','10 задач · 60 секунд','Реши как можно больше задач за минуту. У обоих игроков одинаковые вопросы.'],
    survival:['Выживание','heart-pulse','До первой ошибки · 90 секунд','Ошибка завершает твою серию. Побеждает игрок с самой длинной серией верных ответов.'],
    duo:['2 × 2','user-group','4 игрока · по 5 задач','Две команды, 90 секунд. Баллы напарников складываются.'],
    war:['Война кланов','shield-halved','5 × 5 · 90 секунд','Встаньте в очередь впятером за один клан в одном классе. Победит команда с большей суммой баллов.'],
    cup:['Турнир','trophy','8–16 игроков · на выбывание','Выберите одинаковый класс и размер сетки. При равном счёте проходит тот, кто раньше отправил последний ответ. При полном совпадении решает жребий.'],
    friendly:['Игра с другом','user-group','5 задач · 90 секунд','']
  };
  const sections=[['play','Дуэли','bolt'],['pass','Сезон','medal'],['friends','Друзья','user-group'],['clans','Кланы','shield-halved'],['store','Магазин','bag-shopping'],['profile','Профиль','user']];
  const status={win:'Победа',loss:'Поражение',draw:'Ничья'};
  const messages={claimed:'Награда на сегодня уже получена.',funds:'Не хватает FizCoins.',item:'Этот предмет недоступен.',missing:'Игрок или заявка больше не доступны.',duplicate:'Такая заявка или название уже есть.',full:'Нет свободных мест.',clan:'Выбери клан или заполни название и школу (от 2 символов).',busy:'Игрок уже занят.',mode:'Выбери другой режим.'};
  const types={frame:'Рамка',banner:'Фон',effect:'Эффект победы',title:'Титул',avatar:'Аватар Академии'};
  function portrait(key) {
    const symbol={astro:'🧑‍🚀',saturn:'🪐',comet:'☄️',satellite:'🛰️',galaxy:'🌌'}[key];
    return symbol?`<div class="d-photo a-portrait ${key}">${symbol}</div>`:'';
  }
  const data=()=>state()?.academy;
  const icon=name=>`<i class="fa-solid fa-${name}" aria-hidden="true"></i>`;
  const action=(verb,label,value='',style='d-secondary')=>`<button type="button" class="d-btn ${style}" data-ac="${verb}" data-value="${esc(value)}">${label}</button>`;
  const coin=n=>`<span class="a-money">${icon('coins')} ${n} FC</span>`;
  const panel=(title,body)=>`<section class="d-panel a-panel"><h3>${title}</h3>${body}</section>`;
  const row=(id,extra='',tail='')=>`<div class="a-row"><button class="a-person" data-ac="inspect" data-value="${id}">${face({ref:id})}<span>${nickname({ref:id})}<small>${extra}</small></span></button>${tail}</div>`;
  const labels={daily:'Получено 30 FizCoins',edit:'Профиль сохранён',purchase:'Куплено и надето',friend:'Заявка отправлена',accept:'Теперь вы друзья',createClan:'Клан создан',joinClan:'Ты в клане',leaveClan:'Ты покинул клан'};
  const menu=()=>`<nav class="a-nav" aria-label="Академия">${sections.map(([key,title,i])=>action('open',icon(i)+title+(key==='friends' && data()?.incoming.length?' •':''),key,key===page?'on':'')).join('')}</nav>`;
  function choose() {
    return `<div class="a-modes">${Object.entries(modes).slice(0,-1).map(([key,[name,i]])=>action('mode',icon(i)+name,key,key===mode?'on':'')).join('')}</div>
      ${mode==='cup'?`<label class="a-size">Размер сетки <select id="cup-size">${Array.from({length:9},(_,i)=>`<option ${size===i+8?'selected':''}>${i+8}</option>`).join('')}</select></label>`:''}`;
  }
  function pass(a) {
    const level=Math.min(50,Math.floor(a.xp/100));
    const days=Math.max(0,Math.ceil((a.season.end-state().now)/86400000));
    const strip=Array.from({length:50},(_,i)=>{
      const n=i+1, item=a.catalog.find(x=>x.level===n);
      return `<div class="a-step ${n<=level?'won':n===level+1?'next':''}"><small>${n} ур. ${n<=level?'✓':''}</small>${icon(item?'gift':'coins')}<b>${item?esc(item.name):'20 FC'}</b></div>`;
    }).join('');
    return `<section class="d-panel a-pass"><div class="a-line"><span>СЕЗОН ${a.season.number} · Осталось дней — ${days}</span>${coin(a.coins)}</div>
      <h2>Звёздный путь</h2><b>Уровень ${level} / 50 · ${a.xp} XP</b><div class="d-meter"><i style="width:${level===50?100:a.xp%100}%"></i></div>
      <p>Каждый верный ответ в открытой игре приносит 10 XP и 2 FC. Победа с верным ответом даёт ещё 10 XP. За каждые 100 XP до 50-го уровня получишь 20 FC. Каждые 5 уровней открывается аватар или другой предмет.</p>
      ${a.daily?action('daily','Забрать 30 FC за сегодня','','d-primary'):'✓ Ежедневная награда получена'}
      ${a.prize?`<b>Сезон ${a.prize.season} · место ${a.prize.place} · +${a.prize.coins} FC</b>`:''}</section>
      ${panel('Бесплатный пропуск',`<div class="a-steps">${strip}</div>${action('open','Открыть коллекцию','store')}`)}
      ${panel('Топ сезона · '+(a.place?'твоё место #'+a.place:'без места'),`<p>Каждые 30 дней рейтинг XP начинается заново. За первое место — 500 FC, за 2–3-е — 300 FC, за 4–10-е — 100 FC. ELO сохраняется.</p>`+a.leaders.map((x,i)=>row(x.ref,'#'+(i+1),`<b>${x.xp} XP</b>`)).join(''))}`;
  }
  function friends(a) {
    const me=state().me.ref;
    const others=a.people.filter(p=>p.ref!==me);
    const line=p=>{
      const r=p.ref, incoming=a.incoming.includes(r), connected=a.friends.includes(r);
      const buttons=connected?action('challenge',icon('bolt')+' Вызвать',r,'d-primary')+action('remove','Убрать',r):
        incoming?action('accept','Принять',r,'d-primary')+action('remove','Отклонить',r):
        p.requested?action('remove','Отменить',r):action('friend','Добавить',r);
      return row(r,`<span class="${p.online?'d-good':''}">${p.online?'● В сети':'Не в сети'}</span>`,`<div class="a-actions">${buttons}</div>`);
    };
    const found=others.filter(p=>!a.friends.includes(p.ref)&&!a.incoming.includes(p.ref)&&
      (lookup(p.ref)||'').toLowerCase().includes(filter.trim().toLowerCase())).slice(0,24);
    return (a.incoming.length?panel('Входящие заявки',others.filter(p=>a.incoming.includes(p.ref)).map(line).join('')):'')+
      panel('Друзья · '+a.friends.length,`<p>Приглашение на дружескую дуэль · ${getGrade()} класс. Класс можно изменить в дуэлях.</p>`+others.filter(p=>a.friends.includes(p.ref)).map(line).join(''))+
      panel('Найти игрока',`<input id="a-find" type="search" placeholder="Поиск по нику" aria-label="Поиск по нику" value="${esc(filter)}"><div id="a-found">${found.map(line).join('')||'<p>Нет совпадений среди игроков Академии.</p>'}</div>`);
  }
  function clans(a) {
    const own=a.clans.find(x=>x.key===a.clan);
    const personal=own?panel(esc(own.name),`<p>${esc(own.school)} · ${own.members.length} / 30 · Победы 5 × 5 — ${own.wins}</p>
      <div class="a-actions">${action('mode','Играть 5 × 5','war','d-primary')}${action('leaveClan','Покинуть клан')}</div>${own.members.map(r=>row(r)).join('')}`):
      panel('Создать клан',`<p>Клан открыт для всех. Укажи короткое название школы без адреса и личных данных.</p><div class="a-fields"><input id="a-clan" maxlength="28" placeholder="Название клана" aria-label="Клан" value="${esc(clanName)}"><input id="a-school" maxlength="40" placeholder="Школа" aria-label="Школа" value="${esc(school)}">${action('createClan','Создать','','d-primary')}</div>`);
    return personal+panel('Кланы · сезонный опыт',a.clans.map((x,i)=>`<div class="a-row"><span>${i+1}</span><div class="a-grow"><b>${esc(x.name)}</b><small>${esc(x.school)} · ${x.members.length}/30 · ${x.wins} побед</small></div><b>${x.xp} XP</b>${!own?action('joinClan','Вступить',x.key):''}</div>`).join('')||'<p>Создай первый клан сезона.</p>')+
      panel('Рейтинг школ','<p>Сумма опыта действующих кланов с одинаковым названием школы.</p>'+a.schools.map(([s,x],i)=>`<div class="a-row"><span>${i+1}</span><b class="a-grow">${esc(s)}</b>${x} XP</div>`).join(''));
  }
  function store(a) {
    return `<section class="d-panel a-line"><h3>FizCoins</h3>${coin(a.coins)}${a.daily?action('daily','Забрать 30 FC','','d-primary'):'✓ Награда получена'}</section>
    <div class="a-store">${a.catalog.map(x=>{
      const have=a.owned.includes(x.id), on=a.card.wear[x.type]===x.id;
      const buy=have?action('wear',on?'Снять':'Надеть',x.id,on?'d-secondary':'d-primary'):
        x.cost?action('purchase','Купить · '+x.cost+' FC',x.id,'d-primary'):action('open','Уровень '+x.level,'pass');
      const preview=x.type==='avatar'?`<div class="d-face">${portrait(x.id)}</div>`:
        x.type==='frame'?face(a.card):x.type==='title'?esc(x.name):icon(x.type==='effect'?'burst':'mountain-sun');
      return `<article class="d-panel a-item"><div class="a-preview ${x.id}">${preview}</div><small>${types[x.type]} · ${x.rarity}</small><b>${esc(x.name)}</b>${buy}</article>`;
    }).join('')}</div>`;
  }
  function chart(values) {
    if(!values.length) return '<p>Здесь появится график после рейтинговой игры с открытым ELO.</p>';
    const min=Math.min(...values), max=Math.max(...values);
    const pts=values.map((v,i)=>[10+i*480/Math.max(1,values.length-1),max===min?55:95-(v-min)*80/(max-min)]);
    return `<div class="a-line"><small>Минимум ${min}</small><small>Максимум ${max}</small></div><svg viewBox="0 0 500 110" role="img" aria-label="ELO ${values.join(', ')}"><path d="M10 15H490M10 55H490M10 95H490" stroke="var(--line)"/><polyline fill="none" stroke="var(--cyan)" stroke-width="3" points="${pts.join(' ')}"/>${pts.map(([x,y],i)=>`<circle cx="${x}" cy="${y}" r="4" fill="var(--violet)"><title>${values[i]} ELO</title></circle>`).join('')}</svg>`;
  }
  function profile(a) {
    const p=detail||a.card, mine=p.ref===a.card.ref;
    const n=p.wins+p.losses+p.draws;
    const title=a.catalog.find(x=>x.id===p.wear.title)?.name;
    const stats=[[n,'Матчи ELO'],[n?Math.round(p.wins*100/n)+'%':'—','Победы'],[p.streak,'Серия'],[p.best,'Рекорд'],[p.cups,'Кубки']];
    return `<article class="d-panel a-profile ${p.wear.banner||''}">${face(p)}<div>${nickname(p)}<span>${esc([title,p.clan,p.elo?p.elo+' ELO':'Калибровка'].filter(Boolean).join(' · '))}</span></div>
      <p>${esc(p.bio)}</p><div class="a-actions">${mine?action('open','Сменить оформление','store'):action('open','Мой профиль','profile')}</div></article>
      ${mine?panel('О себе',`<div class="a-fields"><input id="a-bio" aria-label="Публичное описание" value="${esc(draft??p.bio)}" placeholder="Публичное описание без личных данных" maxlength="120">${action('edit','Сохранить','','d-primary')}</div>`):''}
      ${panel('Результаты',`<div class="a-stats">${stats.map(([v,label])=>`<div><b>${v}</b><small>${label}</small></div>`).join('')}</div><p>Любимая тема по верным ответам — ${esc(p.topic||'ещё нет данных')}</p>`)}
      ${panel('Динамика ELO',chart(p.chart))}
      ${panel('Витрина достижений',`<div class="a-actions">${p.medals.map(x=>`<span class="a-medal">${icon('medal')} ${esc(x)}</span>`).join('')||'<p>Первая медаль ждёт тебя после рейтинговой дуэли.</p>'}</div>`)}
      ${mine?panel('Последние 30 матчей',a.history.map(x=>row(x.rival,`${modes[x.mode]?.[0]} · ${new Date(x.at).toLocaleDateString('ru-RU')}`,`<b class="${x.status==='win'?'d-good':x.status==='loss'?'d-bad':''}">${status[x.status]} · ${x.points.join(' : ')}</b>`)).join('')||'<p>Заверши первую игру.</p>'):''}`;
  }
  function bracket(cup) {
    if(!cup) return '';
    return panel('Турнир · '+cup.size+' игроков',(cup.champion?row(cup.champion,'🏆 Победитель'):'')+
      cup.rounds.map((round,i)=>`<details ${i===cup.rounds.length-1?'open':''}><summary>Раунд ${i+1}</summary>${round.map(m=>`<div class="a-bracket">${m.refs.map(r=>`<div class="${m.winner===r?'d-good':''}">${nickname({ref:r})}${m.winner===r?'✓':''}</div>`).join('')}<b>${m.score?.join(' : ')|| (m.refs.length===1?'Проход':'Идёт игра')}</b></div>`).join('')}</details>`).join(''));
  }
  function teams(g) {
    return `<div class="a-teams">${g.teams.map((team,i)=>`<div class="d-panel"><b>${i?'Соперники':'Твоя команда'}</b>${team.map(p=>`<div class="a-player ${p.me?'d-good':''}">${face(p)}${nickname(p)}<small>${p.retired?'Вышел':p.count+'/5'}</small></div>`).join('')}</div>`).join('')}</div>`;
  }
  function hub(lobby) {
    const a=data(), cup=state()?.cup;
    if(cup?.playing) return panel('Следующий раунд','<p>Оставайся здесь. Следующая игра начнётся автоматически, когда завершатся остальные матчи.</p>')+bracket(cup);
    const invites=a?.invitations.map(x=>row(x.ref,'Приглашение · '+x.grade+' класс',action('join','Принять',x.code,'d-primary'))).join('')||'';
    if(page==='play') return menu()+invites+lobby();
    if(!a) return menu()+panel(sections.find(x=>x[0]===page)[1],user()?'<p>Загрузка…</p>':action('login','Войти в FizAI','','d-primary'));
    return menu()+invites+({pass,friends,clans,store,profile})[page](a);
  }
  function open(key) {
    page=key; detail=null; inspect='';
    stage.parentElement.parentElement.scrollTop=0;
    render(true);
  }
  function refreshFound() {
    const box=stage.querySelector('#a-found');
    if(!box || !data()) return;
    const tmp=document.createElement('div');
    tmp.innerHTML=friends(data());
    box.innerHTML=tmp.querySelector('#a-found').innerHTML;
  }
  stage.addEventListener('input',e=>{
    const v=e.target.value;
    switch(e.target.id){
      case 'a-find': filter=v; refreshFound(); paint(); break;
      case 'a-clan': clanName=v; break;
      case 'a-school': school=v; break;
      case 'a-bio': draft=v; break;
      case 'cup-size': size=Number(v); break;
    }
  });
  stage.addEventListener('click',e=>{
    const el=e.target.closest('[data-ac]');
    if(!el || el.disabled) return;
    const {ac:id,value:v}=el.dataset;
    if(id==='open') return open(v);
    if(id==='mode') { mode=v; return open('play'); }
    if(id==='login') return window.openAuthModal?.('login');
    if(id==='inspect') {
      if(v===state().me.ref) return open('profile');
      inspect=v;
    }
    if(id==='leaveClan' && !confirm('Покинуть клан? Если ты последний участник, клан будет удалён.')) return;
    if(id==='purchase' && !confirm('Купить «'+data().catalog.find(x=>x.id===v).name+'» за '+data().catalog.find(x=>x.id===v).cost+' FizCoins?')) return;
    const payload={
      purchase:{item:v},wear:{item:v,off:Object.values(data().card.wear).includes(v)},edit:{bio:draft??data().card.bio},
      createClan:{name:clanName,school},joinClan:{key:v},challenge:{ref:v,grade:getGrade()},join:{code:v}
    };
    request(id,payload[id]||{ref:v});
  });
  return {hub,open,teams,choose,bracket,modes,portrait,refreshFound,
    get mode(){return mode}, get size(){return size}, get page(){return page},
    reset(){page='play';mode='classic';filter=inspect=school=clanName='';detail=null;draft=undefined},
    message(next,id) {
      if(next.error) return messages[next.error];
      if(next.academy?.inspected?.ref===inspect && inspect) { detail=next.academy.inspected;page='profile'; }
      if(id==='edit') draft=undefined;
      if(next.game || next.waiting) page='play';
      return labels[id];
    }
  };
};
