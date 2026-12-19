(() => {
  'use strict';
  const root = document.getElementById('view-duels');
  const stage = document.getElementById('duel-stage');
  const notice = document.getElementById('duel-notice');
  const t = (...a) => pick(...a);
  const user = () => window.fizaiAuth?.getUser();
  const active = () => !root.classList.contains('hidden');
  const esc = v => String(v).replace(/[&<>"']/g, c => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
  })[c]);
  const button = (id, label, cls = '') =>
    `<button type="button" data-duel="${id}" class="d-btn ${cls}">${label}</button>`;
  const gradeText = n => t(n+' класс','Grade '+n,n+' сынып');
  const lvl = n => t('Уровень ','Level ','Деңгей ') + n;
  const inviteCode = () => /^#duel=([A-F0-9]{8})$/i.exec(location.hash)?.[1].toUpperCase() || '';
  const paint = n => ['#b8c4da','#6ce5a1','#6ce5a1','#6ce5a1','#ffdb68','#ffcb55','#ffab4f','#ff974d','#ff7749','#ff5159'][n-1];
  const badge = n => `<span class="d-level" style="--rank:${paint(n)}" aria-label="${lvl(n)}">${n}</span>`;
  const startLevels = [100,501,751,901,1051,1201,1351,1531,1751,2001];
  let code = inviteCode(), grade = 9, data, timer, pending, ticker;
  let stamp = '', offset = 0, failures = 0, confirmQuit = false;
  const now = () => Date.now() + offset;
  const time = ms => {
    const n = Math.max(0, Math.ceil(ms / 1000));
    return Math.floor(n/60) + ':' + String(n%60).padStart(2,'0');
  };

  const calibration = () => t('Калибровка','Placement','Калибрлеу');
  const total = () => data?.placementTotal ?? 10;
  const progress = () => (data?.me.placements ?? 0) + ' / ' + total();
  const ranked = p => Number.isFinite(p?.elo) && !!p.level;

  // Reuse the public profile directory already loaded by FizAI. No extra reads
  // during polling and no copies of names or photos in the match history.
  const refs = new Map();
  let directory = new Map(), revision = 0;
  async function playerRef(uid) {
    const bytes = new TextEncoder().encode('fizai-duel:' + uid);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest,0,12), n => n.toString(16).padStart(2,'0')).join('');
  }

  async function profilesChanged() {
    if (!active() || !window.fizaiElo?.getPlayers || !window.crypto?.subtle) return;
    const version = ++revision;
    const players = window.fizaiElo.getPlayers();
    try {
      const entries = await Promise.all(players.map(async p => {
        if (!refs.has(p.uid)) refs.set(p.uid, playerRef(p.uid));
        return [await refs.get(p.uid), {name:p.name, avatar:p.avatar}];
      }));
      if (version !== revision) return;
      directory = new Map(entries);
      academy.refreshFound();
      paintProfiles();
    } catch {
      refs.clear();
    }
  }

  const face = p => `<div class="d-face" data-face="${esc(p.ref)}"></div>`;
  const nickname = p => `<bdi class="d-nick" data-nick="${esc(p.ref)}"></bdi>`;
  function paintProfiles() {
    if (!data || !active()) return;
    for (const el of stage.querySelectorAll('[data-nick],[data-face]')) {
      const ref = el.dataset.nick || el.dataset.face;
      const mine = ref === data.me.ref;
      const player = mine ? window.fizaiElo?.getMe?.() : directory.get(ref);
      const label = (mine && user()?.displayName) || player?.name;
      const name = label?.trim() || (mine ? t('Ты','You','Сен') : t('Игрок','Player','Ойыншы'));
      if (el.hasAttribute('data-nick')) {
        el.textContent = name;
        el.title = name;
      } else {
        const avatar = player?.avatar || '';
        const wear = (mine ? data.me : data.game?.opponent.ref===ref ? data.game.opponent :
          data.game?.teams?.flat().find(p=>p.ref===ref) || data.academy?.people.find(p=>p.ref===ref))?.wear;
        el.dataset.frame = wear?.frame || '';
        const key = JSON.stringify([name,avatar,wear?.avatar]);
        if (el.profileKey === key) continue;
        el.profileKey = key;
        el.innerHTML = academy.portrait(wear?.avatar) || window.fizaiAvatarHtml(avatar, name, 'd-photo rounded-full', 'd-photo-text');
      }
    }
  }

  const academy=window.createAcademy({stage,esc,face,nickname,render,request,user,state:()=>data,
    getGrade:()=>grade,lookup:key=>directory.get(key)?.name,paint:paintProfiles});
  function rankHeader() {
    const p = data?.me;
    const levels = data?.levels || startLevels;
    const ready = ranked(p);
    const {elo, level} = p || {};
    const min = levels[level-1], next = levels[level];
    const pct = !ready ? (p?.placements ?? 0)*100/total() : next ? (elo-min)*100/(next-min) : 100;
    const summary = ready ? t('Рейтинг дуэлей','Duel rating','Дуэль рейтингі') : calibration();
    return `<header class="d-rank">
      <div class="d-orbit" aria-hidden="true" style="--rank:${ready ? paint(level) : '#68edf5'}">
        <svg viewBox="0 0 196 155" fill="none" aria-hidden="true">
          <g stroke="currentColor" stroke-width="1.4">
            <ellipse cx="98" cy="77" rx="103" ry="36" transform="rotate(-34 98 77)" opacity=".7"/>
            <ellipse cx="98" cy="77" rx="103" ry="36" transform="rotate(34 98 77)" opacity=".38"/>
            <circle cx="98" cy="77" r="62" stroke-dasharray="1 5" opacity=".6"/>
          </g>
          <circle cx="175" cy="22" r="4" fill="#8ce9ed"/>
          <circle cx="27" cy="130" r="3" fill="#bab2ff"/>
          <circle cx="98" cy="77" r="47" stroke="#2f3859" stroke-width="6" fill="#10182b"/>
          <circle cx="98" cy="77" r="47" stroke="var(--rank)" stroke-width="6" stroke-linecap="round" stroke-dasharray="${pct} 100" pathLength="100" transform="rotate(-90 98 77)"/>
        </svg>
        ${p ? face(p) : '<span>?</span>'}
      </div>
      <div class="d-intro">
        ${p ? nickname(p) : ''}
        <div class="d-kicker">${summary}${ready ? ' · ' + lvl(level) : ''}</div>
        <h2>${ready ? `${elo} <small>ELO</small>` : `${progress()} <small>${t('матчей','matches','матч')}</small>`}</h2>
        <div class="d-meter ${ready ? '' : 'd-placements'}"><i style="width:${pct}%"></i></div>
        <div>${!ready ? t('Сыграй 10 дуэлей на рейтинг, чтобы узнать свой ELO.','Complete 10 ranked duels to get your rating.','Рейтинг 10 рейтингтік дуэльден кейін беріледі.') :
          next ? t(`До уровня ${level+1} ещё ${next-elo} ELO`,`${next-elo} ELO to level ${level+1}`,`${level+1}-деңгейге дейін ${next-elo} ELO`) :
          p?.challenger ? '★ Challenger · Top 1000' : t('Максимальный уровень','Maximum level','Ең жоғары деңгей')}</div>
      </div>
      ${p ? `<div class="d-stats">${[
        [data.position ? '#' + data.position : '—', t('Место','Rank','Орын')],
        [p.wins,t('Победы','Wins','Жеңіс')],[p.draws,t('Ничьи','Draws','Тең')],
        [p.losses,t('Поражения','Losses','Жеңіліс')]].map(([n,l]) => `<div><b>${n}</b>${l}</div>`).join('')}</div>` : ''}
    </header>`;
  }

  function lobby() {
    const signed = !!user();
    const levels = data?.levels || startLevels;
    const roomCode = t('Код комнаты','Room code','Бөлме коды');
    const m=academy.modes[academy.mode];
    return `${rankHeader()}${academy.choose()}
    <div class="d-line d-grade">
      <label for="duel-grade">${t('Класс','Grade','Сынып')}</label>
      <select id="duel-grade">${[7,8,9,10,11].map(n => `<option ${n===grade?'selected':''} value="${n}">${gradeText(n)}</option>`).join('')}</select>
      <span>${m[2]}</span>
    </div>
    <div class="d-modes">
      <article class="d-panel d-ranked">
        <div class="d-icon"><i class="fa-solid fa-${m[1]}"></i></div>
        <h3>${academy.mode==='classic'?t('Рейтинговая дуэль','Ranked duel','Рейтингтік дуэль'):m[0]}</h3>
        <p>${m[3]}</p>
        ${button(signed?'search':'login',signed?(academy.mode==='cup'?'Встать в очередь':t('Найти соперника','Find opponent','Қарсылас табу')):t('Войти и играть','Sign in to play','Кіріп ойнау'),'d-primary')}
      </article>
      <article class="d-panel d-friendly">
        <div class="d-icon"><i class="fa-solid fa-user-group"></i></div>
        <h3>${t('Игра с другом','Play a friend','Досыңмен ойна') + (['blitz','survival'].includes(academy.mode)?' · '+m[0]:'')}</h3>
        <p>${t('Отправь другу код или ссылку. Матч не влияет на калибровку и рейтинг.','Share a code or link. This match won’t affect placements or Elo.','Кодты не сілтемені бөліс. Ойын калибрлеу мен рейтингке әсер етпейді.')}</p>
        ${button(signed?'invite':'login',t('Создать комнату','Create room','Бөлме ашу'),'d-secondary')}
        <form class="d-line" id="duel-join">
          <input id="duel-code" value="${esc(code)}" required maxlength="8" minlength="8" autocomplete="off" spellcheck="false" placeholder="${roomCode}" aria-label="${roomCode}"/>
          <button class="d-btn d-small" type="submit">${t('Войти по коду','Join by code','Кодпен кіру')}</button>
        </form>
      </article>
    </div>
    <details class="d-panel d-rules">
      <summary>${t('Как меняется ELO · 10 уровней','Elo rules · 10 levels','ELO ережесі · 10 деңгей')}</summary>
      <p>${t('Первые 10 рейтинговых дуэлей определяют твой ELO и уровень. Ничьи учитываются, отменённые матчи и игры с друзьями пропускаются. При равном рейтинге победа даёт 25 очков, поражение снимает 25. Победа над более сильным соперником ценится выше.',
      'Your first 10 ranked duels determine your Elo and level. Draws count. Friendly and void games do not. Even opponents gain or lose 25. Beat a stronger player to earn more.',
      'Алғашқы 10 рейтингтік дуэль ELO ұпайың мен деңгейіңді анықтайды. Тең ойындар есептеледі. Достық және тоқтатылған ойындар есептелмейді. Тең қарсыластар жеңгенде 25 ұпай алады, жеңілсе 25 жоғалтады.')}</p>
      <p>${t('Если связь прервётся, вернись в «Дуэли» до конца таймера. Пропущенные задачи не дают баллов. Сдача означает поражение.',
      'If disconnected, reopen Duels before time runs out. Skipped problems earn no points. Resigning counts as a loss.',
      'Байланыс үзілсе, уақыт біткенше орал. Өткізіп алған есепке ұпай берілмейді. Берілсең, жеңілесің.')}</p>
      <div class="d-bands">${levels.map((n,i)=>`<div>${badge(i+1)} ${n}${levels[i+1]?'–'+(levels[i+1]-1):'+'}</div>`).join('')}</div>
      <p>★ Challenger · ${t('Первые 1000 игроков десятого уровня','Top 1,000 level 10 players','10-деңгейдегі үздік 1000 ойыншы')}</p>
    </details>
    ${data ? `<section class="d-panel d-board"><h3>${t('Лидеры дуэлей','Duel leaders','Дуэль көшбасшылары')}</h3>
      ${data.top.length ? data.top.map((p,i)=>`<div class="d-line ${p.self?'d-self':''}">
        <span>${i+1}</span>${face(p)} <strong>${p.challenger?'★ ':''}${nickname(p)}</strong>${badge(p.level)}<b>${p.elo} ELO</b></div>`).join('') :
        `<p>${t('Здесь появятся игроки, прошедшие калибровку.','Players appear here after placement.','Мұнда калибрлеуден өткен ойыншылар көрінеді.')}</p>`}
    </section>` : ''}`;
  }

  function waiting(w) {
    return `<section class="d-panel d-center">
      <div class="d-radar"><i class="fa-solid ${w.code?'fa-user-group':'fa-bolt'}"></i></div>
      <div class="d-kicker">${gradeText(w.grade)} · <span id="d-clock" role="timer"></span></div>
      <h2>${w.code ? t('Комната готова','Room ready','Бөлме дайын') : t('Ищем соперника','Finding an opponent','Қарсылас іздеудеміз')}</h2>
      <b>${academy.modes[w.mode]?.[0]||''}</b>
      ${w.target ? '<p>Приглашение отправлено. Дождись ответа игрока.</p>' : w.code ? `<p>${t('Отправь другу код или ссылку и оставайся здесь.','Send your friend the code or link and stay here.','Кодты не сілтемені досыңа жіберіп, осы бетте қал.')}</p>
      <strong class="d-code">${w.code}</strong>
      ${button('copy', t('Скопировать ссылку','Copy link','Сілтемені көшіру'),'d-primary')}
      <input id="d-link" readonly aria-label="URL" hidden value="${esc(location.origin + location.pathname + '#duel=' + w.code)}">` :
      w.mode && w.mode!=='classic' ? `<p>В очереди · ${w.joined} / ${w.needed}${w.mode==='war'?' · Из твоего клана '+w.allies+'/5':''}</p>` :
      `<p>${t('Поиск расширяется каждые 10 секунд. Оставайся на этой странице.','Search expands every 10 seconds. Stay on this page.','Іздеу әр 10 секунд сайын кеңейеді. Осы бетте қал.')}</p>
      <strong>${ranked(data.me) ? `${data.me.elo} ± <span id="d-range">${w.range}</span> ELO` : calibration() + ' · ' + progress()}</strong>`}
      ${button('cancel',t('Отменить','Cancel','Бас тарту'),'d-quiet')}
    </section>`;
  }

  const gameType = g => g.ranked ? t('Рейтинговая дуэль','Ranked duel','Рейтингтік дуэль') : academy.modes[g.mode]?.[0] || 'Игра с другом';
  const participant = (p, n) => `<div class="d-player">
    <div class="d-portrait">${face(p)}${ranked(p) ? badge(p.level) : ''}</div>
    <div>${nickname(p)}<small>${ranked(p) ? p.elo + ' ELO' : calibration()}</small></div><strong>${n}${data.game.mode==='survival'?'':'/'+data.game.total}</strong></div>`;
  function match(g) {
    const q = g.question;
    const header = `<div class="d-line d-game-info"><b>${gameType(g)} · ${gradeText(g.grade)}</b><strong id="d-clock" role="timer"></strong></div>
    ${g.teams?academy.teams(g):`<div class="d-panel d-pair">
      ${participant(data.me,g.count)}<span>VS</span>${participant(g.opponent,g.theirs)}
    </div>`}`;
    const quit = confirmQuit ? `<div class="d-confirm d-line">${t('Сдаться и проиграть?','Resign and lose?','Жеңілісті мойындайсың ба?')}
      ${button('stay',t('Продолжить','Keep playing','Жалғастыру'),'d-secondary')}
      ${button('forfeit',t('Сдаться','Resign','Берілу'),'d-danger')}</div>` :
      button('confirm',t('Сдаться','Resign','Берілу'),'d-quiet');
    if (!q) return header + `<div class="d-panel d-center"><div class="d-radar"><i class="fa-solid fa-bolt"></i></div>
      <h2>${g.stopped ? t('Ждём соперника','Waiting for your opponent','Қарсыласты күтеміз') :
      t('Соперник найден','Opponent found','Қарсылас табылды')}</h2>
      <p>${g.stopped ? t('Все ответы приняты. Результат появится, когда оба закончат или истечёт время.','All answers saved. Results appear when both finish or time runs out.','Барлық жауап сақталды. Нәтиже екеуің аяқтағанда немесе уақыт біткенде көрінеді.') :
      academy.modes[g.mode]?.[2] || '5 задач за 90 секунд'}</p></div>${academy.bracket(data.cup)}`;
    return header + `<article class="d-panel d-task">
      <div class="d-meter"><i style="width:${g.count/g.total*100}%"></i></div>
      <div class="d-kicker">${t('Задача','Question','Есеп')} ${g.count+1}${g.mode==='survival'?'':' / '+g.total}</div>
      <h2>${esc(t(...q.topic))}</h2>
      <div class="d-given">${esc(q.given)}<b>${esc(q.find)} = ?</b></div>
      <div class="d-options">${q.options.map((v,i) =>
        button('answer',`<span>${'ABCD'[i]}</span>${v} ${esc(q.unit)}`,'d-option')).join('')}</div>
    </article>${quit}`;
  }

  function ratingResult(g) {
    const r = g.result;
    if (!g.ranked || r.status === 'void') return `<p>${t('Рейтинг и калибровка без изменений','Rating and placements unchanged','Рейтинг пен калибрлеу өзгеріссіз')}</p>`;
    if (!ranked(data.me)) return `<strong class="d-progress">${calibration()} · ${progress()}</strong>`;
    const message = r.placed ? `<strong class="d-good">${t('Калибровка завершена! Твой первый рейтинг','Placement complete! Your first rating','Калибрлеу аяқталды! Алғашқы рейтингің')}</strong>` : '';
    const delta = r.placed ? '' : `<strong class="${r.delta<0?'d-bad':'d-good'}">${r.delta ? (r.delta>0?'+':'')+r.delta : t('Без изменений','Unchanged','Өзгеріссіз')}</strong>`;
    return `${message}<div class="d-line">${badge(data.me.level)} <b>${data.me.elo} ELO</b> ${delta}</div>`;
  }

  function result(g) {
    const r = g.result;
    const title = {
      win: t('Победа!','Victory!','Жеңіс!'), loss: t('Поражение','Defeat','Жеңіліс'),
      draw: t('Ничья','Draw','Тең ойын'), void: t('Матч не состоялся','Match void','Ойын өтпеді')
    };
    return `<div class="d-panel d-center d-finish ${r.status==='win'?data.me.wear?.effect||'':''}">
      <div class="d-kicker">${gameType(g)} · ${gradeText(g.grade)}</div>
      <h2>${title[r.status]}</h2>
      <div class="d-score">${r.mine} <span>:</span> ${r.theirs}</div>
      ${g.teams?academy.teams(g):`<div class="d-finalists">${[data.me,g.opponent].map(p => `<div>${face(p)}${nickname(p)}</div>`).join('')}</div>`}
      ${r.champion?'<strong class="d-good">🏆 Победа в турнире!</strong>':''}
      ${r.award?.xp?`<strong class="d-good">+${r.award.xp} XP · +${r.award.coins} FC ${r.award.levelUp?'· Новый уровень!':''}</strong>`:''}
      ${r.quit && !g.teams ? `<p>${r.status==='win'?t('Соперник сдался','Your opponent resigned','Қарсылас берілді'):t('Ты сдался','You resigned','Сен берілдің')}</p>` : ''}
      ${ratingResult(g)}
      ${!data.cup&&!g.teams?button('rematch','Дружеский реванш','d-secondary'):''}
      ${button('dismiss',t('К дуэлям','Back to duels','Дуэльдерге оралу'),'d-primary')}
    </div>
    ${academy.bracket(data.cup)}
    <div class="d-panel d-review"><h3>${t('Разбор задач','Solutions','Есептерді талдау')}</h3>
      ${r.review.map((q,i) => `<div>
        <b class="${q.answer===q.choice?'d-good':'d-bad'}">${q.answer===q.choice?'✓':'×'} ${i+1}. ${esc(t(...q.topic))}</b>
        <p>${esc(q.given)}</p>
        <strong>${esc(q.law)} = ${q.options[q.answer]} ${esc(q.unit)}</strong>
        ${q.choice !== q.answer ? `<p>${t('Твой ответ','Your answer','Жауабың')} · ${q.choice===null?'—':q.options[q.choice]+' '+esc(q.unit)}</p>` : ''}
      </div>`).join('')}
    </div>`;
  }

  const txt = (selector, value) => {
    const el = stage.querySelector(selector);
    if (el && el.textContent !== String(value)) el.textContent = value;
  };
  function clock() {
    const g = data?.game, w = data?.waiting;
    if (g && !g.result) {
      const left = (g.question || g.count || g.stopped ? g.end : g.start) - now();
      txt('#d-clock', left <= 0 ? '…' : time(left));
      stage.querySelector('#d-clock')?.classList.toggle('d-bad',!!g.question && left <= 15000);
      if (g.question && left <= 0) stage.querySelectorAll('.d-option').forEach(b => b.disabled = true);
    } else if (w) {
      txt('#d-clock', time(w.expires - now()));
      txt('#d-range', w.range);
    }
  }

  function render(force = false) {
    if (!active()) return;
    const g = data?.game, w = data?.waiting;
    const key = g ? [g.id, g.count, !!g.question, !!g.result, confirmQuit,JSON.stringify(g.teams),data.cup?.rounds.length].join('/') : w ? [w.id,w.joined,w.allies].join('/') : data?.cup?'round':'lobby';
    if (stamp !== key || force) {
      stage.innerHTML = g ? (g.result ? result(g) : match(g)) : w ? waiting(w) : academy.hub(lobby);
      paintProfiles();
      if (stamp !== key && (!g?.teams || !stamp.startsWith(g.id) || g.result)) root.parentElement.scrollTop = 0;
      stamp = key;
    }
    if (g && !g.result) txt('.d-player:last-child strong', g.mode==='survival'?g.theirs:g.theirs + '/' + g.total);
    clock();
  }

  function schedule() {
    clearTimeout(timer);
    if (!active() || !user()) return;
    const g = data?.game;
    let wait;
    if (failures) wait = Math.min(1000 * 2 ** failures, 12000);
    else if (data?.waiting) wait = 2400;
    else if (g && !g.result) {
      const boundary = (g.question || g.count || g.stopped ? g.end : g.start) - now();
      wait = Math.max(200, Math.min(boundary+50, g.stopped ? 1800 : 3500));
    }
    else if (data?.cup?.playing) wait=2000;
    else if (!g) wait=12000;
    if (wait) timer = setTimeout(() => request('state'), wait);
  }

  async function request(action, extra = {}) {
    const account = user();
    if (!account) return window.openAuthModal?.('login');
    if (pending && (pending.action !== 'state' || action === 'state')) return;
    clearTimeout(timer);
    const job = pending = { action };
    const previously = data?.waiting;
    if (action !== 'state') {
      notice.textContent = '';
      stage.querySelectorAll('button').forEach(b => b.disabled = true);
    }
    try {
      const token = await account.getIdToken();
      if (job !== pending) return;
      const sent = Date.now();
      const response = await fetch('/.netlify/functions/duels', {
        method: 'POST', cache: 'no-store',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...extra }),
        signal: AbortSignal.timeout(10000)
      });
      if (response.status === 401) throw new Error('auth');
      if (!response.ok) throw new Error('offline');
      const next = await response.json();
      if (job !== pending) return;
      failures = 0;
      offset = next.now - (sent + Date.now()) / 2;
      data = next;
      if (action !== 'state') confirmQuit = false;
      if (data.game && code) {
        code = '';
        if (active()) history.replaceState(null, '', '#duels');
      }
      const errors = {
        code: t('Проверь код. Возможно, комната закрыта или уже занята.','Check the code. The room may be closed or full.','Кодты тексер. Бөлме жабық немесе толы болуы мүмкін.'),
        expired: t('Матч уже завершён.','The match has ended.','Ойын аяқталды.')
      };
      const msg=academy.message(next,action);
      notice.textContent = errors[next.error] || msg || (previously && !data.waiting && !data.game && action !== 'cancel'
        ? t('Время ожидания истекло. Запусти поиск ещё раз.','Search expired. Try again.','Күту уақыты бітті. Қайта іздеп көр.') : '');
      if (msg || next.error) root.parentElement.scrollTop=0;
      const editing=stage.contains(document.activeElement) && /INPUT|SELECT/.test(document.activeElement.tagName);
      const freeze=editing || stage.querySelector('details[open]');
      render(!data.game && !data.waiting && (action!=='state' || !freeze));
    } catch (err) {
      if (job !== pending) return;
      failures++;
      notice.textContent = err.message === 'auth' ?
        t('Не удалось подтвердить вход. Войди снова.','Please sign in again.','Қайта кір.') :
        t('Нет связи с сервером дуэлей. Восстанавливаем подключение…','Cannot reach duels. Reconnecting…','Байланыс үзілді. Қайта қосылуда…');
    } finally {
      if (pending === job) {
        pending = null;
        if (action !== 'state') stage.querySelectorAll('button').forEach(b => b.disabled = false);
        clock();
        schedule();
        if (!active() && data?.waiting && !failures && action !== 'cancel') request('cancel', { slot: data.waiting.id });
      }
    }
  }

  stage.addEventListener('click', async e => {
    const el = e.target.closest('[data-duel]');
    if (!el || el.disabled) return;
    const id = el.dataset.duel;
    const game = data?.game?.id;
    if (id === 'login') return window.openAuthModal?.('login');
    if (id === 'copy') {
      const input = stage.querySelector('#d-link');
      try {
        await navigator.clipboard.writeText(input.value);
        el.textContent = t('Ссылка скопирована','Link copied','Сілтеме көшірілді');
      } catch {
        input.hidden = false;
        input.select();
      }
    } else if (id === 'confirm' || id === 'stay') {
      confirmQuit = id === 'confirm';
      render();
    } else if (id === 'answer') {
      const choice = Array.from(stage.querySelectorAll('.d-option')).indexOf(el);
      el.classList.add('d-chosen');
      await request('answer', { game, index: data.game.count, choice });
      el.classList.remove('d-chosen');
    } else if (id === 'cancel') request(id, { slot: data.waiting.id });
    else if (id === 'search' || id === 'invite') request(id, { grade,mode:academy.mode,size:academy.size });
    else request(id, { game });
  });
  stage.addEventListener('submit', e => {
    e.preventDefault();
    request('join', { code });
  });
  stage.addEventListener('input', e => {
    if (e.target.id === 'duel-grade') grade = Number(e.target.value);
    if (e.target.id === 'duel-code') {
      code = e.target.value.toUpperCase().replace(/[^A-F0-9]/g,'');
      e.target.value = code;
    }
  });

  // The dashboard and study tabs need only counts, never the full arena state.
  const inbox = document.getElementById('academy-inbox');
  async function presence() {
    const account = user();
    if (!inbox || !account || active() || document.hidden) return;
    try {
      const token = await account.getIdToken();
      const res = await fetch('/.netlify/functions/duels', {
        method:'POST', cache:'no-store', signal:AbortSignal.timeout(8000),
        headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
        body:JSON.stringify({action:'presence'})
      });
      if (!res.ok || user()?.uid!==account.uid || active()) return;
      const stats=await res.json();
      if (user()?.uid!==account.uid || active()) return;
      inbox.hidden=!(stats.invites || stats.requests || stats.playing);
      inbox.textContent=stats.playing?'Вернуться в матч ↗':stats.invites?'Тебя зовут в дуэль ↗':'Новые заявки в друзья ↗';
    } catch { /* Keep learning available when the arena is offline. */ }
  }
  setInterval(presence,35000);
  function enter() {
    if (inbox) inbox.hidden=true;
    profilesChanged();
    clearInterval(ticker);
    ticker = setInterval(clock, 250);
    confirmQuit = false;
    render(true);
    if (user()) request('state');
  }
  window.fizaiDuels = {
    playerRef,
    section: () => academy.page,
    profilesChanged,
    open(key) { window.switchTab('duels'); academy.open(key); },
    navigate(tabId, previous) {
      if (tabId === 'duels') {
        if (!inviteCode()) history.replaceState(null, '', '#duels');
        root.parentElement.scrollTop = 0;
        enter();
      } else if (previous === 'duels') {
        clearInterval(ticker);
        presence();
        clearTimeout(timer);
        if (data?.waiting && user()) request('cancel', { slot: data.waiting.id });
        if (location.hash === '#duels' || inviteCode()) history.replaceState(null, '', location.pathname + location.search);
      }
    },
    translate() { render(true); },
    authChanged() {
      academy.reset();
      revision++;
      directory.clear();
      data = pending = null;
      clearTimeout(timer);
      notice.textContent = '';
      stage.replaceChildren();
      stamp = '';
      if (inbox) inbox.hidden=true;
      if (active()) enter(); else presence();
    }
  };
  function followLink() {
    if (inviteCode() || location.hash === '#duels') {
      code = inviteCode();
      academy.reset();
      window.switchTab('duels');
    }
  }
  window.addEventListener('hashchange', followLink);
  window.addEventListener('online', () => { if (active() && user()) request('state'); });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && active() && user()) request('state');
    else presence();
  });
  followLink();
  presence();
})();
