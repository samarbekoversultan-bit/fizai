// Задача дня, серия (стрик) и достижения FizAI. Загружается после основного скрипта.
// Прогресс хранится в браузере (localStorage), как и статистика квизов.
(function () {
    'use strict';

    var KEY = 'fizai_daily_v1';

    function L(ru, en, kk) { return typeof pick === 'function' ? pick(ru, en, kk) : ru; }
    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }
    function tr(s) { return typeof T === 'function' ? T(s) : s; }

    // Номер календарного дня по местному времени
    function dayNum(d) { return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5); }
    function today() { return dayNum(new Date()); }

    function load() {
        var s = null;
        try { s = JSON.parse(localStorage.getItem(KEY)); } catch (e) {}
        s = s && typeof s === 'object' ? s : {};
        s.grade = QUIZ_GRADES.indexOf(s.grade) !== -1 ? s.grade : 7;
        s.days = s.days && typeof s.days === 'object' ? s.days : {}; // номер дня -> { grade, q, chosen, ok }
        s.unlocked = s.unlocked && typeof s.unlocked === 'object' ? s.unlocked : {}; // id -> дата открытия
        return s;
    }
    var memory = null; // работает и без localStorage (в пределах вкладки)
    function state() { return memory || (memory = load()); }
    function save() { try { localStorage.setItem(KEY, JSON.stringify(memory)); } catch (e) {} }

    function streaks(days, now) {
        var nums = Object.keys(days).map(Number).sort(function (a, b) { return a - b; });
        var best = 0, run = 0, prev = null;
        nums.forEach(function (n) {
            run = prev !== null && n === prev + 1 ? run + 1 : 1;
            if (run > best) best = run;
            prev = n;
        });
        // серия жива, если задача решена сегодня или вчера
        var current = 0, d = days[now] ? now : now - 1;
        while (days[d]) { current++; d--; }
        return { current: current, best: best };
    }

    // Простой детерминированный генератор: у всех один и тот же вопрос в течение дня
    function seeded(seed) {
        return function () {
            seed = (seed * 1103515245 + 12345) & 0x7fffffff;
            return seed / 0x7fffffff;
        };
    }
    function questionFor(grade, day) {
        var pool = quizDB.filter(function (q) { return q.grade === grade; });
        return pool[(day * 37 + grade * 11) % pool.length];
    }
    function optionsFor(q, day, grade) {
        var rnd = seeded(day * 31 + grade);
        var r = q.options.slice();
        for (var i = r.length - 1; i > 0; i--) {
            var j = Math.floor(rnd() * (i + 1));
            var t = r[i]; r[i] = r[j]; r[j] = t;
        }
        return r;
    }

    var ACHIEVEMENTS = [
        { id: 'first', icon: '🎯', goal: 1,  m: 'total',   name: ['Первый шаг', 'First step', 'Алғашқы қадам'], desc: ['Реши первую задачу дня', 'Answer your first daily task', 'Алғашқы күн тапсырмасын орында'] },
        { id: 's3',    icon: '🔥', goal: 3,  m: 'best',    name: ['Разогрев', 'Warm-up', 'Қызу'], desc: ['3 дня подряд', '3 days in a row', '3 күн қатарынан'] },
        { id: 's7',    icon: '⚡', goal: 7,  m: 'best',    name: ['Неделя силы', 'Power week', 'Күш аптасы'], desc: ['7 дней подряд', '7 days in a row', '7 күн қатарынан'] },
        { id: 's14',   icon: '🌗', goal: 14, m: 'best',    name: ['Полпути к орбите', 'Halfway to orbit', 'Орбитаға жарты жол'], desc: ['14 дней подряд', '14 days in a row', '14 күн қатарынан'] },
        { id: 's30',   icon: '🏆', goal: 30, m: 'best',    name: ['Железная воля', 'Iron will', 'Темірдей ерік'], desc: ['30 дней подряд', '30 days in a row', '30 күн қатарынан'] },
        { id: 'c10',   icon: '🧠', goal: 10, m: 'correct', name: ['Меткий ум', 'Sharp mind', 'Алғыр ой'], desc: ['10 верных задач дня', '10 correct daily tasks', '10 дұрыс күн тапсырмасы'] },
        { id: 'c30',   icon: '🔭', goal: 30, m: 'correct', name: ['Учёный', 'Scientist', 'Ғалым'], desc: ['30 верных задач дня', '30 correct daily tasks', '30 дұрыс күн тапсырмасы'] },
        { id: 'q1',    icon: '📘', goal: 1,  m: 'quizzes', name: ['Первый квиз', 'First quiz', 'Алғашқы квиз'], desc: ['Заверши квиз', 'Finish a quiz', 'Квизді аяқта'] },
        { id: 'q10',   icon: '🚀', goal: 10, m: 'quizzes', name: ['Исследователь', 'Explorer', 'Зерттеуші'], desc: ['Заверши 10 квизов', 'Finish 10 quizzes', '10 квизді аяқта'] },
        { id: 'q25',   icon: '🛰️', goal: 25, m: 'quizzes', name: ['Марафонец', 'Marathoner', 'Марафоншы'], desc: ['Заверши 25 квизов', 'Finish 25 quizzes', '25 квизді аяқта'] },
        { id: 'perf',  icon: '💎', goal: 1,  m: 'perfect', name: ['Без ошибок', 'Flawless', 'Қатесіз'], desc: ['Квиз на 100%', 'Score 100% in a quiz', 'Квизден 100%'] },
        { id: 'grades', icon: '🎓', goal: QUIZ_GRADES.length, m: 'grades', name: ['Вся программа', 'Full curriculum', 'Толық бағдарлама'], desc: ['Квизы во всех классах 7–11', 'Quizzes in every grade 7–11', '7–11 сыныптардың бәрінде квиз'] }
    ];

    function metrics(s, st) {
        var keys = Object.keys(s.days);
        var quizzes = typeof loadQuizProgress === 'function' ? loadQuizProgress() : [];
        var grades = {};
        quizzes.forEach(function (p) { if (p && p.grade) grades[p.grade] = true; });
        return {
            total: keys.length,
            correct: keys.filter(function (k) { return s.days[k].ok; }).length,
            best: st.best,
            quizzes: quizzes.length,
            perfect: quizzes.filter(function (p) { return p && p.total && p.score === p.total; }).length,
            grades: Object.keys(grades).length
        };
    }

    // Открывает новые достижения. Однажды открытое остаётся, даже если сбросить статистику.
    function unlockNew(s, m) {
        var fresh = [];
        ACHIEVEMENTS.forEach(function (a) {
            if (!s.unlocked[a.id] && m[a.m] >= a.goal) { s.unlocked[a.id] = Date.now(); fresh.push(a); }
        });
        if (fresh.length) save();
        return fresh;
    }

    // ---- Уведомление о новом достижении ----
    var toastQueue = [], toastBusy = false;
    function celebrate(list) {
        list.forEach(function (a) { toastQueue.push(a); });
        if (!toastBusy) nextToast();
    }
    function nextToast() {
        var a = toastQueue.shift();
        if (!a) { toastBusy = false; return; }
        toastBusy = true;
        var t = document.getElementById('fizai-ach-toast');
        if (!t) {
            t = document.createElement('div');
            t.id = 'fizai-ach-toast';
            t.setAttribute('role', 'status');
            t.style.cssText = 'position:fixed;left:50%;top:76px;transform:translate(-50%,-12px);z-index:10001;' +
                'max-width:calc(100vw - 32px);display:flex;align-items:center;gap:12px;' +
                'background:linear-gradient(135deg,rgba(245,158,11,.18),#111827 60%);color:#e5e7eb;' +
                'border:1px solid rgba(245,158,11,.5);padding:10px 16px;border-radius:14px;' +
                'font:14px/1.35 Inter,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.5);' +
                'opacity:0;transition:opacity .3s,transform .3s;pointer-events:none;';
            document.body.appendChild(t);
        }
        t.innerHTML = '<span style="font-size:28px;line-height:1">' + a.icon + '</span>' +
            '<span><span style="display:block;font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:#fbbf24">' +
            esc(L('Новое достижение', 'Achievement unlocked', 'Жаңа жетістік')) + '</span>' +
            '<b style="color:#fff">' + esc(L.apply(null, a.name)) + '</b></span>';
        requestAnimationFrame(function () { t.style.opacity = '1'; t.style.transform = 'translate(-50%,0)'; });
        setTimeout(function () {
            t.style.opacity = '0'; t.style.transform = 'translate(-50%,-12px)';
            setTimeout(nextToast, 350);
        }, 3200);
    }

    function untilMidnight() {
        var n = new Date();
        var mid = new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1);
        var mins = Math.max(1, Math.ceil((mid - n) / 60000));
        var h = Math.floor(mins / 60), m = mins % 60;
        return '⏳ ' + L('Новая задача через', 'Next task in', 'Жаңа тапсырмаға дейін') + ' ' + h + ':' + (m < 10 ? '0' : '') + m;
    }

    function weekHtml(s, now) {
        var names = [L('Вс', 'Su', 'Жс'), L('Пн', 'Mo', 'Дс'), L('Вт', 'Tu', 'Сс'), L('Ср', 'We', 'Ср'), L('Чт', 'Th', 'Бс'), L('Пт', 'Fr', 'Жм'), L('Сб', 'Sa', 'Сн')];
        var out = '';
        for (var d = now - 6; d <= now; d++) {
            var rec = s.days[d];
            var wd = new Date(d * 864e5).getUTCDay();
            var dot = rec
                ? (rec.ok ? 'bg-emerald-500 text-white border-emerald-400' : 'bg-orange-500/80 text-white border-orange-400')
                : (d === now ? 'bg-dark-900 text-gray-300 border-primary border-dashed' : 'bg-dark-900 text-gray-600 border-dark-600');
            out += '<div class="flex flex-col items-center gap-1">' +
                '<div class="w-8 h-8 rounded-full border flex items-center justify-center text-xs ' + dot + '">' +
                (rec ? (rec.ok ? '✓' : '•') : '') + '</div>' +
                '<span class="text-[10px] ' + (d === now ? 'text-primary-light font-semibold' : 'text-gray-500') + '">' + esc(names[wd]) + '</span></div>';
        }
        return out;
    }

    function updatePill(st) {
        var pill = document.getElementById('daily-streak-pill');
        if (!pill) return;
        var s = state();
        var doneToday = !!s.days[today()];
        var n = document.getElementById('daily-streak-count');
        if (n) n.textContent = st.current;
        pill.classList.remove('hidden');
        pill.classList.add('flex');
        pill.classList.toggle('opacity-60', !doneToday);
        pill.title = doneToday
            ? L('Серия дней. Задача дня решена!', 'Day streak. Daily task done!', 'Күндер сериясы. Күн тапсырмасы орындалды!')
            : L('Серия дней. Реши задачу дня, чтобы её продлить', 'Day streak. Solve the daily task to keep it', 'Күндер сериясы. Жалғастыру үшін күн тапсырмасын орында');
    }

    var lastDay = today();
    function render() {
        var s = state();
        var now = today();
        lastDay = now;
        var st = streaks(s.days, now);
        var m = metrics(s, st);
        var fresh = unlockNew(s, m);
        if (fresh.length) celebrate(fresh);
        updatePill(st);

        var el = document.getElementById('daily-card');
        if (!el) return;

        var done = s.days[now];
        var grade = done ? done.grade : s.grade;
        var q = (done && quizDB.filter(function (x) { return x.grade === grade && x.q === done.q; })[0]) || questionFor(grade, now);
        var right = q.options[q.correct];
        var opts = done && done.opts ? done.opts : optionsFor(q, now, grade);

        var optsHtml = opts.map(function (o, i) {
            var cls = 'bg-dark-700 hover:bg-dark-600 hover:border-primary/60 border-dark-600 text-gray-200';
            if (done) {
                if (o === right) cls = 'bg-emerald-600/20 border-emerald-500 text-emerald-300';
                else if (o === done.chosen) cls = 'bg-red-500/20 border-red-500 text-red-300';
                else cls = 'bg-dark-800 border-dark-600 text-gray-500';
            }
            return '<button type="button" data-daily="' + i + '"' + (done ? ' disabled' : '') +
                ' class="text-left text-sm px-4 py-3 rounded-xl border transition-all ' + cls + '">' +
                '<span class="text-gray-500 mr-2">' + 'ABCD'.charAt(i) + '</span>' + esc(tr(o)) + '</button>';
        }).join('');

        var gradeHtml = QUIZ_GRADES.map(function (g) {
            return '<option value="' + g + '"' + (g === grade ? ' selected' : '') + '>' + esc(L(g + ' класс', 'Grade ' + g, g + '-сынып')) + '</option>';
        }).join('');

        var status = !done
            ? '<p class="text-sm text-gray-400">' + esc(L('Одна попытка в день. Любой ответ продлевает серию.', 'One attempt per day. Any answer keeps your streak.', 'Күніне бір мүмкіндік. Кез келген жауап серияны жалғастырады.')) + '</p>'
            : '<div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">' +
                '<p class="text-sm ' + (done.ok ? 'text-emerald-400' : 'text-red-300') + '">' +
                  (done.ok ? '✓ ' + esc(L('Правильно! Серия продлена.', 'Correct! Streak extended.', 'Дұрыс! Серия жалғасты.'))
                           : '✗ ' + esc(L('Неверно — правильный ответ выделен зелёным. Серия всё равно продлена.', 'Wrong — the correct answer is green. Your streak still counts.', 'Қате — дұрыс жауап жасылмен белгіленген. Серия бәрібір жалғасты.'))) +
                  '<span id="daily-countdown" class="block text-xs text-gray-500 mt-1">' + esc(untilMidnight()) + '</span>' +
                '</p>' +
                '<button type="button" id="daily-explain" class="shrink-0 px-4 py-2 rounded-xl bg-primary/20 hover:bg-primary/30 border border-primary/40 text-primary-light text-sm font-medium transition-all flex items-center justify-center gap-2">' +
                  '<i class="fa-solid fa-wand-magic-sparkles"></i><span>' + esc(L('Разобрать с ИИ', 'Explain with AI', 'ЖИ-мен талдау')) + '</span></button>' +
              '</div>';

        var count = 0;
        var achHtml = ACHIEVEMENTS.map(function (a) {
            var got = !!s.unlocked[a.id];
            if (got) count++;
            var val = got ? a.goal : Math.min(m[a.m] || 0, a.goal);
            var pct = Math.round(val / a.goal * 100);
            return '<div class="rounded-xl border p-3 text-center flex flex-col ' + (got ? 'border-amber-500/40 bg-amber-500/10' : 'border-dark-600 bg-dark-900/60') + '">' +
                '<div class="text-2xl ' + (got ? '' : 'grayscale opacity-40') + '">' + a.icon + '</div>' +
                '<p class="text-xs font-semibold mt-1 ' + (got ? 'text-amber-300' : 'text-gray-300') + '">' + esc(L.apply(null, a.name)) + '</p>' +
                '<p class="text-[11px] text-gray-500 mt-0.5 flex-1">' + esc(L.apply(null, a.desc)) + '</p>' +
                (got
                    ? '<p class="text-[11px] mt-2 text-emerald-400">✓ ' + esc(L('Получено', 'Unlocked', 'Алынды')) + '</p>'
                    : '<div class="mt-2 h-1.5 rounded-full bg-dark-700 overflow-hidden"><div class="h-full bg-primary rounded-full" style="width:' + pct + '%"></div></div>' +
                      '<p class="text-[11px] mt-1 text-gray-400">' + val + ' / ' + a.goal + '</p>') +
                '</div>';
        }).join('');

        el.innerHTML =
            '<div class="grid lg:grid-cols-5 gap-4">' +
            '<div class="lg:col-span-3 bg-dark-800 border border-dark-600 rounded-2xl p-4 md:p-6 space-y-4">' +
              '<div class="flex flex-wrap items-center justify-between gap-3">' +
                '<div class="flex items-center gap-3">' +
                  '<div class="w-10 h-10 rounded-xl bg-primary/20 text-primary-light flex items-center justify-center"><i class="fa-solid fa-calendar-check"></i></div>' +
                  '<div><h3 class="text-lg font-bold text-white leading-tight">' + esc(L('Задача дня', 'Daily task', 'Күн тапсырмасы')) + '</h3>' +
                  '<p class="text-xs text-gray-500">' + esc(L('Новый вопрос каждый день', 'A new question every day', 'Күн сайын жаңа сұрақ')) + '</p></div>' +
                '</div>' +
                '<select id="daily-grade"' + (done ? ' disabled' : '') + ' aria-label="' + esc(L('Класс', 'Grade', 'Сынып')) + '" class="bg-dark-700 border border-dark-600 text-gray-200 text-xs rounded-lg px-2 py-1.5 disabled:opacity-60">' + gradeHtml + '</select>' +
              '</div>' +
              '<p class="text-white font-medium">' + esc(tr(q.q)) + '</p>' +
              '<div class="grid sm:grid-cols-2 gap-2">' + optsHtml + '</div>' +
              status +
            '</div>' +
            '<div class="lg:col-span-2 bg-gradient-to-br from-orange-500/15 via-dark-800 to-dark-800 border border-dark-600 rounded-2xl p-4 md:p-6 flex flex-col justify-between gap-4">' +
              '<div class="flex items-center gap-4">' +
                '<div class="text-5xl' + (done ? '' : ' grayscale opacity-60') + '">🔥</div>' +
                '<div><p class="text-4xl font-extrabold text-white leading-none">' + st.current + '</p>' +
                '<p class="text-sm text-orange-300 mt-1">' + esc(L('дней подряд', 'day streak', 'күн қатарынан')) + '</p></div>' +
                '<div class="ml-auto text-right"><p class="text-xs text-gray-500">' + esc(L('Рекорд', 'Best', 'Рекорд')) + '</p>' +
                '<p class="text-xl font-bold text-amber-300">' + st.best + '</p></div>' +
              '</div>' +
              '<div class="flex justify-between">' + weekHtml(s, now) + '</div>' +
              '<p class="text-xs text-gray-500">' + esc(done
                  ? L('Сегодня готово — возвращайся завтра!', 'Done for today — come back tomorrow!', 'Бүгінгі тапсырма дайын — ертең кел!')
                  : (st.current
                      ? L('Реши задачу сегодня, чтобы не потерять серию.', 'Solve today\'s task to keep your streak.', 'Серияны жоғалтпау үшін бүгінгі тапсырманы орында.')
                      : L('Реши задачу, чтобы начать серию.', 'Solve the task to start a streak.', 'Серияны бастау үшін тапсырманы орында.'))) + '</p>' +
            '</div>' +
            '</div>' +
            '<div class="bg-dark-800 border border-dark-600 rounded-2xl p-4 md:p-6 mt-4">' +
              '<div class="flex items-center justify-between gap-3 mb-3">' +
                '<h3 class="text-lg font-bold text-white">' + esc(L('Достижения', 'Achievements', 'Жетістіктер')) + '</h3>' +
                '<span class="text-sm text-gray-400">' + count + ' / ' + ACHIEVEMENTS.length + '</span>' +
              '</div>' +
              '<div class="h-1.5 rounded-full bg-dark-700 overflow-hidden mb-4"><div class="h-full bg-gradient-to-r from-amber-500 to-orange-500 rounded-full" style="width:' + Math.round(count / ACHIEVEMENTS.length * 100) + '%"></div></div>' +
              '<div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">' + achHtml + '</div>' +
            '</div>';

        el.querySelectorAll('[data-daily]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                var d = today();
                // наступил новый день, пока страница была открыта — показываем новую задачу
                if (d !== now || s.days[d]) { render(); return; }
                var chosen = opts[Number(btn.getAttribute('data-daily'))];
                s.days[d] = { grade: grade, q: q.q, chosen: chosen, ok: chosen === right, opts: opts };
                save();
                render();
            });
        });
        var sel = el.querySelector('#daily-grade');
        if (sel) sel.addEventListener('change', function (e) {
            s.grade = Number(e.target.value);
            save();
            render();
        });
        var explain = el.querySelector('#daily-explain');
        if (explain) explain.addEventListener('click', function () {
            if (!(window.fizaiAuth && window.fizaiAuth.isSignedIn())) {
                if (typeof window.openAuthModal === 'function') window.openAuthModal('login');
                return;
            }
            var prompt = L('Объясни, почему это правильный ответ.', 'Explain why this is the correct answer.', 'Неліктен бұл жауап дұрыс екенін түсіндір.') +
                ' ' + L('Вопрос', 'Question', 'Сұрақ') + ': ' + tr(q.q) +
                ' ' + L('Правильный ответ', 'Correct answer', 'Дұрыс жауап') + ': ' + tr(right) + '.' +
                (done.ok ? '' : ' ' + L('Мой ответ', 'My answer', 'Менің жауабым') + ': ' + tr(done.chosen) + '.');
            if (typeof window.sendPresetPrompt === 'function') window.sendPresetPrompt(prompt);
        });
    }

    window.renderDaily = render;

    // Строки модуля — чтобы автопереводчик интерфейса перевёл их на другие языки
    window.FIZAI_DAILY_KEYS = (function () {
        var keys = ['Задача дня', 'Новый вопрос каждый день', 'Достижения', 'Новое достижение', 'Получено', 'Класс', 'Рекорд',
            'дней подряд', 'Разобрать с ИИ', 'Правильно! Серия продлена.',
            'Одна попытка в день. Любой ответ продлевает серию.',
            'Неверно — правильный ответ выделен зелёным. Серия всё равно продлена.',
            'Сегодня готово — возвращайся завтра!', 'Реши задачу сегодня, чтобы не потерять серию.', 'Реши задачу, чтобы начать серию.',
            'Новая задача через', 'Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб',
            'Серия дней. Задача дня решена!', 'Серия дней. Реши задачу дня, чтобы её продлить',
            'Объясни, почему это правильный ответ.', 'Вопрос', 'Правильный ответ', 'Мой ответ'];
        QUIZ_GRADES.forEach(function (g) { keys.push(g + ' класс'); });
        ACHIEVEMENTS.forEach(function (a) { keys.push(a.name[0], a.desc[0]); });
        return keys;
    })();

    // Обновление при возврате на главную
    var switchTabOriginal = window.switchTab;
    if (typeof switchTabOriginal === 'function') {
        window.switchTab = function (tabId) {
            var r = switchTabOriginal.apply(this, arguments);
            if (tabId === 'dashboard') render();
            return r;
        };
    }
    // Достижения за квизы открываются сразу после завершения квиза
    if (typeof window.saveQuizProgress === 'function') {
        var saveQuizOriginal = window.saveQuizProgress;
        window.saveQuizProgress = function () {
            var r = saveQuizOriginal.apply(this, arguments);
            try { render(); } catch (e) {}
            return r;
        };
    }
    document.addEventListener('visibilitychange', function () { if (!document.hidden) { memory = null; render(); } });
    window.addEventListener('storage', function (e) { if (e.key === KEY) { memory = null; render(); } });

    // Таймер до новой задачи и смена дня, пока вкладка открыта
    setInterval(function () {
        if (today() !== lastDay) { render(); return; }
        var c = document.getElementById('daily-countdown');
        if (c) c.textContent = untilMidnight();
    }, 30000);

    var pill = document.getElementById('daily-streak-pill');
    if (pill) pill.addEventListener('click', function () {
        if (typeof window.switchTab === 'function') window.switchTab('dashboard');
        var card = document.getElementById('daily-card');
        if (card) setTimeout(function () { card.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 50);
    });

    render();
})();
