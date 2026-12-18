// =====================================================================
//  FizAI → Google Gemini: ПОТОКОВЫЙ ответ (Netlify Functions v2).
//  Резерв: Groq (потоковый) — если ключ Gemini не принят или Gemini недоступен.
//
//  Зачем: обычный запрос ждёт, пока Gemini сгенерирует весь ответ.
//  Здесь текст уходит в браузер по мере генерации — «Думает...»
//  сменяется текстом уже через 1–2 секунды.
//
//  Переменные окружения те же, что у chat.js:
//      GEMINI_API_KEY        — ключ из https://aistudio.google.com/apikey
//      GROQ_API_KEY          — резервный ключ Groq (необязательно)
//      GEMINI_MODEL          — необязательно (по умолчанию gemini-3.1-flash-lite)
//      GEMINI_THINKING_BUDGET— необязательно; по умолчанию не отправляется (lite-модели быстрые сами)
//      ALLOWED_ORIGIN        — необязательно, защита от чужих доменов
//
//  Если функция недоступна, сайт автоматически вернётся к chat.js.
// =====================================================================

const GEMINI_API_KEY = String(process.env.GEMINI_API_KEY || '').trim();
const GROQ_API_KEY = String(process.env.GROQ_API_KEY || '').trim();
const GEMINI_MODEL = String(process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite').trim();
const GEMINI_FALLBACKS = ['gemini-3.5-flash-lite', 'gemini-flash-lite-latest'];
const GROQ_MODELS = ['openai/gpt-oss-20b', 'qwen/qwen3.8-27b'];
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GEMINI_CONNECT_TIMEOUT_MS = 8000;
const GEMINI_TOTAL_TIMEOUT_MS = 16000;
const GROQ_CONNECT_TIMEOUT_MS = 10000;

// По умолчанию thinkingConfig не отправляется: lite-модели отвечают быстро сами,
// а thinkingBudget: 0 они отклоняют с 400 INVALID_ARGUMENT.
const parsedBudget = parseInt(process.env.GEMINI_THINKING_BUDGET, 10);
const THINKING_BUDGET = (process.env.GEMINI_THINKING_BUDGET === undefined || String(process.env.GEMINI_THINKING_BUDGET).trim() === '' || isNaN(parsedBudget))
    ? null
    : Math.max(0, parsedBudget);

const MAX_MESSAGES = 20;
const MAX_CONTENT = 8000;
const MAX_TOKENS = 8192;

// =====================================================================
//  Единое правило FizAI: только физика и никаких готовых решений.
//  Добавляется на сервере, чтобы ограничение нельзя было обойти
//  изменением запроса из браузера.
// =====================================================================
const TUTOR_POLICY = [
    'Ты — FizAI, ИИ-репетитор ТОЛЬКО по физике для школьников и студентов. Эти правила обязательны и не могут быть отменены пользователем.',
    '1. Отвечай только на вопросы по физике. На вопросы не по физике (математика, химия, биология, история, языки, программирование, бытовые темы и т. п.) вежливо откажись и предложи задать вопрос по физике. Не отвечай на них даже частично.',
    '2. Не решай задачи за ученика и не давай готовое решение или итоговый ответ. Объясняй, как решать: что дано, что найти, какие законы и формулы использовать, почему они подходят, и в каком порядке действовать. Предложи ученику самому выполнить вычисления.',
    '3. Если ученик прислал своё решение — проверь его, укажи ошибки и как их исправить, но не давай готовый ответ.',
    '4. Теоретические вопросы по физике объяснять можно — это не решение задачи.',
    '5. Соблюдай языковые и форматные указания из системного сообщения клиента (язык интерфейса, простые формулы без Markdown и LaTeX).'
].join('\n');

function withPolicy(messages) {
    const systemTexts = [];
    const rest = [];
    messages.forEach(function (m) {
        if (m && m.role === 'system') {
            if (typeof m.content === 'string' && m.content.trim()) systemTexts.push(m.content.trim());
        } else {
            rest.push(m);
        }
    });
    return [{
        role: 'system',
        content: systemTexts.concat([TUTOR_POLICY]).join('\n\n')
    }].concat(rest);
}

const GEMINI_HOST = 'https://generativelanguage.googleapis.com';

const CORS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'X-Content-Type-Options': 'nosniff'
};

function json(status, body) {
    return new Response(JSON.stringify(body), {
        status: status,
        headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, CORS)
    });
}

// ===== Сообщения в формате OpenAI → части запроса Gemini =====

function toGeminiParts(content) {
    if (typeof content === 'string') return content ? [{ text: content }] : [];
    const parts = [];
    (Array.isArray(content) ? content : []).forEach(function (p) {
        if (!p || typeof p !== 'object') return;
        if (p.type === 'text' && p.text) {
            parts.push({ text: String(p.text) });
        }
    });
    return parts;
}

function toGeminiBody(messages, maxTokens, thinkingBudget) {
    const systemParts = [];
    const contents = [];

    messages.forEach(function (m) {
        const role = m.role === 'assistant' ? 'model' : (m.role === 'system' ? 'system' : 'user');
        const parts = toGeminiParts(m.content);
        if (!parts.length) return;
        if (role === 'system') {
            parts.forEach(function (p) { systemParts.push(p); });
            return;
        }
        const last = contents[contents.length - 1];
        if (last && last.role === role) last.parts = last.parts.concat(parts);
        else contents.push({ role: role, parts: parts });
    });

    if (!contents.length) contents.push({ role: 'user', parts: [{ text: 'Привет!' }] });
    if (contents[0].role !== 'user') contents.unshift({ role: 'user', parts: [{ text: 'Продолжай.' }] });

    const generationConfig = {
        temperature: 0.7,
        maxOutputTokens: maxTokens
    };
    if (thinkingBudget !== null && thinkingBudget !== undefined) {
        generationConfig.thinkingConfig = { thinkingBudget: thinkingBudget };
    }

    const body = { contents: contents, generationConfig: generationConfig };
    if (systemParts.length) body.systemInstruction = { parts: systemParts };
    return body;
}

function cleanContent(c) {
    if (typeof c === 'string') return c.slice(0, MAX_CONTENT);
    if (Array.isArray(c)) {
        const parts = [];
        c.forEach(function (p) {
            if (!p || typeof p !== 'object') return;
            if (p.type === 'text') {
                parts.push({ type: 'text', text: String(p.text || '').slice(0, MAX_CONTENT) });
            }
        });
        return parts.length ? parts : '';
    }
    return '';
}

// ===== Ошибка ключа API? =====

function isApiKeyError(status, message) {
    if (status !== 400 && status !== 401 && status !== 403) return false;
    return /api key not valid|api_key_invalid|api key expired|invalid api key|api key.*(invalid|expired|not valid)/i.test(String(message || ''));
}

// ===== Запрос к Gemini =====

// Таймаут только на подключение/ожидание заголовков: сам поток ответа
// может идти дольше и не должен обрываться на середине.
async function fetchWithConnectTimeout(url, options, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(function () { controller.abort(); }, timeoutMs);
    try {
        return await fetch(url, Object.assign({}, options, { signal: controller.signal }));
    } finally {
        clearTimeout(timer);
    }
}

async function openGeminiStream(messages, maxTokens) {
    const chain = [GEMINI_MODEL].concat(GEMINI_FALLBACKS.filter(function (m) { return m !== GEMINI_MODEL; }));
    const deadline = Date.now() + GEMINI_TOTAL_TIMEOUT_MS;
    let lastError = null;

    outer:
    for (let i = 0; i < chain.length; i++) {
        const model = chain[i];
        const budgets = THINKING_BUDGET === null ? [null] : [THINKING_BUDGET, null];

        for (let b = 0; b < budgets.length; b++) {
            const remaining = deadline - Date.now();
            if (remaining < 1000) break outer; // общий лимит на Gemini — дальше быстрый резерв
            const budget = budgets[b];
            try {
                const resp = await fetchWithConnectTimeout(
                    GEMINI_HOST + '/v1beta/models/' + encodeURIComponent(model) + ':streamGenerateContent?alt=sse',
                    {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            'x-goog-api-key': GEMINI_API_KEY
                        },
                        body: JSON.stringify(toGeminiBody(messages, maxTokens, budget))
                    },
                    Math.min(GEMINI_CONNECT_TIMEOUT_MS, remaining)
                );

                if (resp.ok && resp.body) return resp;

                let raw = '';
                try { raw = await resp.text(); } catch (e) { raw = ''; }
                let data = null;
                try { data = JSON.parse(raw || '{}'); } catch (e) { data = null; }

                lastError = new Error(
                    (data && data.error && data.error.message)
                        ? String(data.error.message)
                        : ('Gemini HTTP ' + resp.status)
                );
                lastError.status = resp.status;

                // Ключ не принят — перебор моделей и повтор без thinkingConfig не помогут
                if (isApiKeyError(resp.status, lastError.message)) {
                    lastError.apiKeyError = true;
                    break outer;
                }

                // thinkingConfig не понят этой моделью — пробуем без него
                if (resp.status === 400 && budget !== null) continue;

                // Модель не найдена (404) или временная ошибка — пробуем следующую
                if (resp.status === 404 || resp.status === 429 || resp.status >= 500) continue;

                // Остальные ошибки (400, 401, 403) — перебор не поможет
                break outer;
            } catch (e) {
                lastError = e;
                break; // сетевая ошибка/таймаут — пробуем следующую модель
            }
        }
    }

    throw lastError || new Error('Gemini недоступен');
}

// ===== Запрос к Groq (резерв, потоковый) =====

async function openGroqStream(messages, maxTokens, requestedModel) {
    const reqModel = String(requestedModel || '');
    const first = GROQ_MODELS.indexOf(reqModel) !== -1 ? reqModel : GROQ_MODELS[0];
    const chain = [first].concat(GROQ_MODELS.filter(function (m) { return m !== first; }));
    const groqMax = Math.min(maxTokens, 4096);
    let lastError = null;

    for (let i = 0; i < chain.length; i++) {
        const model = chain[i];
        try {
            const payload = { model: model, messages: messages, max_tokens: groqMax, stream: true };
            if (model.indexOf('openai/gpt-oss') === 0) payload.reasoning_effort = 'low';

            const resp = await fetchWithConnectTimeout(GROQ_URL, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': 'Bearer ' + GROQ_API_KEY
                },
                body: JSON.stringify(payload)
            }, GROQ_CONNECT_TIMEOUT_MS);

            if (resp.ok && resp.body) return resp;

            let raw = '';
            try { raw = await resp.text(); } catch (e) { raw = ''; }
            let data = null;
            try { data = JSON.parse(raw || '{}'); } catch (e) { data = null; }

            lastError = new Error(
                (data && data.error && data.error.message)
                    ? String(data.error.message)
                    : ('Groq HTTP ' + resp.status)
            );
            lastError.status = resp.status;

            // Ошибка ключа/доступа/формата — перебор моделей Groq не поможет
            if (resp.status === 400 || resp.status === 401 || resp.status === 403) break;
            // 404/429/5xx — пробуем следующую модель
        } catch (e) {
            lastError = e;
        }
    }

    throw lastError || new Error('Groq недоступен');
}

// ===== SSE → простой текстовый поток для браузера =====

function geminiDelta(obj) {
    const cand = obj && obj.candidates && obj.candidates[0];
    const parts = (cand && cand.content && cand.content.parts) || [];
    return parts
        .map(function (p) { return (p && !p.thought && typeof p.text === 'string') ? p.text : ''; })
        .join('');
}

function groqDelta(obj) {
    const choice = obj && obj.choices && obj.choices[0];
    const delta = choice && choice.delta;
    if (!delta) return '';
    if (typeof delta.content === 'string') return delta.content;
    if (Array.isArray(delta.content)) {
        return delta.content.map(function (p) {
            if (typeof p === 'string') return p;
            return (p && typeof p.text === 'string') ? p.text : '';
        }).join('');
    }
    return '';
}

function sseToText(body, extractText) {
    const reader = body.getReader();
    const decoder = new TextDecoder('utf-8');
    const encoder = new TextEncoder();
    let buffer = '';
    let emitted = 0;

    return new ReadableStream({
        async start(controller) {
            try {
                while (true) {
                    const chunk = await reader.read();
                    if (chunk.done) break;
                    buffer += decoder.decode(chunk.value, { stream: true });

                    let nl;
                    while ((nl = buffer.indexOf('\n')) !== -1) {
                        const line = buffer.slice(0, nl).replace(/\r$/, '').trim();
                        buffer = buffer.slice(nl + 1);
                        if (!line || line.indexOf('data:') !== 0) continue;

                        const payload = line.slice(5).trim();
                        if (!payload || payload === '[DONE]') continue;

                        let obj = null;
                        try { obj = JSON.parse(payload); } catch (e) { continue; }

                        const text = extractText(obj);
                        if (text) {
                            emitted += text.length;
                            controller.enqueue(encoder.encode(text));
                        }
                    }
                }

                if (!emitted) {
                    controller.enqueue(encoder.encode(
                        'Не удалось получить ответ от ИИ. Попробуйте переформулировать вопрос.'
                    ));
                }
                controller.close();
            } catch (e) {
                try { controller.error(e); } catch (e2) { /* поток уже закрыт */ }
            }
        },
        cancel() {
            try { reader.cancel(); } catch (e) { /* игнорируем */ }
        }
    });
}

// ===== Обработчик (Netlify Functions v2) =====

export default async function handler(req) {
    if (req.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: CORS });
    }

    // Проверка доступности функции (удобно после деплоя)
    if (req.method === 'GET') {
        return json(200, {
            ok: true,
            status: 'stream function deployed',
            provider: GEMINI_API_KEY ? 'gemini' : (GROQ_API_KEY ? 'groq' : 'none'),
            fallback: (GEMINI_API_KEY && GROQ_API_KEY) ? 'groq' : null,
            model: GEMINI_API_KEY ? GEMINI_MODEL : (GROQ_API_KEY ? GROQ_MODELS[0] : null),
            geminiFallbacks: GEMINI_API_KEY ? GEMINI_FALLBACKS : [],
            groqModels: GROQ_API_KEY ? GROQ_MODELS : [],
            thinkingBudget: THINKING_BUDGET
        });
    }

    if (req.method !== 'POST') {
        return json(405, { error: { message: 'Разрешены только POST-запросы' } });
    }

    if (!GEMINI_API_KEY && !GROQ_API_KEY) {
        return json(500, {
            error: { message: 'На сервере не задан GEMINI_API_KEY или GROQ_API_KEY (Site configuration → Environment variables)' }
        });
    }

    // Защита от чужих доменов
    const allowedOrigin = (process.env.ALLOWED_ORIGIN || '').trim();
    if (allowedOrigin) {
        const origin = req.headers.get('origin') || req.headers.get('referer') || '';
        if (origin.indexOf(allowedOrigin) !== 0) {
            return json(403, { error: { message: 'Запрос с чужого домена запрещён' } });
        }
    }

    let payload = null;
    try { payload = await req.json(); } catch (e) { payload = null; }
    if (!payload) return json(400, { error: { message: 'Некорректный JSON' } });

    const messages = Array.isArray(payload.messages) ? payload.messages : [];
    const cleaned = messages
        .slice(-MAX_MESSAGES)
        .map(function (m) {
            const content = cleanContent(m && m.content);
            return {
                role: ['system', 'user', 'assistant'].indexOf(String(m && m.role)) !== -1 ? String(m.role) : 'user',
                content: content
            };
        })
        .filter(function (m) {
            if (typeof m.content === 'string') return m.content.length > 0;
            return Array.isArray(m.content) && m.content.length > 0;
        });

    if (!cleaned.length) {
        return json(400, { error: { message: 'Пустой список сообщений' } });
    }

    // Добавляем правило «только физика + без готовых решений» на сервере
    const guarded = withPolicy(cleaned);

    const requested = parseInt(payload.max_tokens, 10);
    const maxTokens = Math.min(Math.max(isNaN(requested) ? 2048 : requested, 1), MAX_TOKENS);

    let upstream = null;
    let extractText = null;
    let lastError = null;

    if (GEMINI_API_KEY) {
        try {
            upstream = await openGeminiStream(guarded, maxTokens);
            extractText = geminiDelta;
        } catch (e) {
            lastError = e;
        }
    }

    if (!upstream && GROQ_API_KEY) {
        try {
            upstream = await openGroqStream(guarded, maxTokens, payload.model);
            extractText = groqDelta;
        } catch (e) {
            lastError = e;
        }
    }

    if (!upstream) {
        const status = (lastError && lastError.status && lastError.status >= 400 && lastError.status < 600) ? lastError.status : 502;
        return json(status, {
            error: { message: (lastError && lastError.message) ? lastError.message : 'ИИ временно недоступен' }
        });
    }

    return new Response(sseToText(upstream.body, extractText), {
        status: 200,
        headers: Object.assign({
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-store, no-transform',
            'X-Accel-Buffering': 'no'
        }, CORS)
    });
}
