// =====================================================================
// FizAI — аватарки пользователей (Netlify Function v2 + Netlify Blobs)
//
// GET    /.netlify/functions/avatar?uid=<uid>&v=<version>  — публичная выдача фото
// POST   /.netlify/functions/avatar                        — загрузка своего фото
//        body: { idToken: "<Firebase ID token>", dataUrl: "data:image/jpeg;base64,..." }
// DELETE /.netlify/functions/avatar                        — удаление своего фото
//        header: Authorization: Bearer <Firebase ID token>
//
// Фото хранится в Netlify Blobs, поэтому его видят все посетители сайта.
// Загружать можно только JPEG / PNG / WebP / GIF (без SVG) размером до 600 КБ.
// =====================================================================

import crypto from 'node:crypto';
import { getStore } from '@netlify/blobs';

const PROJECT_ID = 'fizai-838b9';
const STORE_NAME = 'fizai-avatars';
const MAX_AVATAR_BYTES = 600 * 1024;
const MAX_BODY_CHARS = 1100 * 1024;
const CERTS_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let certCache = { keys: null, expiresAt: 0 };

function json(status, payload, extraHeaders) {
    return new Response(JSON.stringify(payload), {
        status,
        headers: Object.assign({
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff'
        }, extraHeaders || {})
    });
}

function errorMessage(status, message) {
    return json(status, { error: { message } });
}

function sanitizeUid(value) {
    const uid = String(value || '').trim();
    return /^[A-Za-z0-9_-]{1,128}$/.test(uid) ? uid : '';
}

function base64UrlJson(part) {
    return JSON.parse(Buffer.from(String(part), 'base64url').toString('utf8'));
}

async function getGoogleCerts() {
    const now = Date.now();
    if (certCache.keys && now < certCache.expiresAt) return certCache.keys;
    try {
        const res = await fetch(CERTS_URL, { headers: { accept: 'application/json' } });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const keys = await res.json();
        const cc = res.headers.get('cache-control') || '';
        const m = /max-age=(\d+)/i.exec(cc);
        const ttl = m ? parseInt(m[1], 10) : 3600;
        certCache = {
            keys: keys,
            expiresAt: now + Math.max(60, ttl - 60) * 1000
        };
        return keys;
    } catch (e) {
        if (certCache.keys) return certCache.keys;
        throw new Error('Не удалось получить ключи Firebase для проверки входа');
    }
}

async function verifyFirebaseToken(idToken) {
    const token = String(idToken || '').trim();
    if (!token || token.length > 4096) throw new Error('Нет токена входа');
    const parts = token.split('.');
    if (parts.length !== 3) throw new Error('Некорректный токен входа');

    let header, payload;
    try {
        header = base64UrlJson(parts[0]);
        payload = base64UrlJson(parts[1]);
    } catch (e) {
        throw new Error('Некорректный токен входа');
    }
    if (!header || header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
        throw new Error('Неподдерживаемый токен входа');
    }

    const certs = await getGoogleCerts();
    const cert = certs && certs[header.kid];
    if (!cert) throw new Error('Ключ подписи токена не найден');

    let valid = false;
    try {
        valid = crypto.verify(
            'RSA-SHA256',
            Buffer.from(parts[0] + '.' + parts[1], 'utf8'),
            cert,
            Buffer.from(parts[2], 'base64url')
        );
    } catch (e) {
        valid = false;
    }
    if (!valid) throw new Error('Подпись токена не совпала');

    const nowSec = Date.now() / 1000;
    if (!payload || typeof payload !== 'object') throw new Error('Пустой токен входа');
    const uid = sanitizeUid(payload.sub || payload.user_id || '');
    if (!uid) throw new Error('В токене нет ID пользователя');
    if (payload.aud !== PROJECT_ID) throw new Error('Токен выдан для другого проекта');
    if (payload.iss !== ('https://securetoken.google.com/' + PROJECT_ID)) throw new Error('Неверный издатель токена');
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) throw new Error('Сессия истекла — войдите заново');
    if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) throw new Error('Некорректное время выдачи токена');
    if (typeof payload.auth_time === 'number' && payload.auth_time > nowSec + 300) throw new Error('Некорректное время входа');
    return uid;
}

function detectImageType(buf) {
    if (!buf || buf.length < 4) return '';
    if (buf.length >= 3 && buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'image/jpeg';
    if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47 &&
        buf[4] === 0x0D && buf[5] === 0x0A && buf[6] === 0x1A && buf[7] === 0x0A) return 'image/png';
    if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
    if (buf.length >= 6) {
        const sig = buf.toString('ascii', 0, 6);
        if (sig === 'GIF87a' || sig === 'GIF89a') return 'image/gif';
    }
    return '';
}

function parseDataUrl(dataUrl) {
    const raw = String(dataUrl || '');
    const m = /^data:image\/(?:jpeg|jpg|png|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/i.exec(raw);
    if (!m) throw new Error('Формат фото не поддерживается (нужен JPEG, PNG, WebP или GIF)');
    const b64 = m[1].replace(/\s+/g, '');
    if (b64.length > Math.ceil(MAX_AVATAR_BYTES * 4 / 3) + 16) throw new Error('Фото слишком большое — максимум 600 КБ');
    let buf;
    try {
        buf = Buffer.from(b64, 'base64');
    } catch (e) {
        throw new Error('Не удалось прочитать фото');
    }
    if (!buf || !buf.length) throw new Error('Пустое фото');
    if (buf.length > MAX_AVATAR_BYTES) throw new Error('Фото слишком большое — максимум 600 КБ');
    const contentType = detectImageType(buf);
    if (!contentType) throw new Error('Файл не похож на изображение JPEG, PNG, WebP или GIF');
    return { buf, contentType };
}

async function handleGet(url) {
    const uid = sanitizeUid(url.searchParams.get('uid'));
    if (!uid) {
        return json(200, {
            ok: true,
            service: 'fizai-avatar',
            storage: 'netlify-blobs',
            methods: ['GET', 'POST', 'DELETE']
        });
    }
    try {
        const store = getStore({ name: STORE_NAME, consistency: 'strong' });
        const item = await store.getWithMetadata(uid, { type: 'arrayBuffer', consistency: 'strong' });
        if (!item || !item.data || !item.data.byteLength) {
            return errorMessage(404, 'Аватарка не найдена');
        }
        const meta = item.metadata || {};
        const contentType = typeof meta.contentType === 'string' && /^image\/(jpeg|png|webp|gif)$/.test(meta.contentType)
            ? meta.contentType : 'image/jpeg';
        const versioned = url.searchParams.has('v');
        const headers = {
            'Content-Type': contentType,
            'Content-Length': String(item.data.byteLength),
            'Cache-Control': versioned ? 'public, max-age=31536000, immutable' : 'public, max-age=300',
            'X-Content-Type-Options': 'nosniff',
            'Content-Disposition': 'inline',
            'Access-Control-Allow-Origin': '*',
            'Cross-Origin-Resource-Policy': 'cross-origin'
        };
        if (meta.version) headers['ETag'] = '"' + String(meta.version).replace(/[^A-Za-z0-9._-]/g, '') + '"';
        return new Response(item.data, { status: 200, headers });
    } catch (e) {
        console.error('avatar GET error:', e && e.message);
        return errorMessage(500, 'Хранилище аватарок временно недоступно');
    }
}

async function handlePost(req) {
    const len = Number(req.headers.get('content-length') || 0);
    if (len && len > 1400 * 1024) return errorMessage(413, 'Слишком большой запрос');

    let bodyText = '';
    try {
        bodyText = await req.text();
    } catch (e) {
        return errorMessage(400, 'Не удалось прочитать запрос');
    }
    if (!bodyText || bodyText.length > MAX_BODY_CHARS) return errorMessage(413, 'Слишком большое фото — максимум 600 КБ');

    let payload;
    try {
        payload = JSON.parse(bodyText);
    } catch (e) {
        return errorMessage(400, 'Некорректный JSON');
    }

    let uid;
    try {
        uid = await verifyFirebaseToken(payload && payload.idToken);
    } catch (e) {
        return errorMessage(401, (e && e.message) || 'Требуется вход в аккаунт');
    }

    let parsed;
    try {
        parsed = parseDataUrl(payload && payload.dataUrl);
    } catch (e) {
        return errorMessage(400, (e && e.message) || 'Некорректное фото');
    }

    const version = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const now = Date.now();
    try {
        const store = getStore({ name: STORE_NAME, consistency: 'strong' });
        await store.set(uid, parsed.buf, {
            metadata: {
                contentType: parsed.contentType,
                version: version,
                updatedAt: now,
                size: parsed.buf.length
            }
        });
    } catch (e) {
        console.error('avatar POST error:', e && e.message);
        return errorMessage(500, 'Не удалось сохранить аватарку. Попробуйте ещё раз.');
    }

    return json(200, {
        ok: true,
        url: '/.netlify/functions/avatar?uid=' + encodeURIComponent(uid) + '&v=' + encodeURIComponent(version),
        version: version,
        contentType: parsed.contentType,
        size: parsed.buf.length
    });
}

async function handleDelete(req, url) {
    let token = '';
    const auth = req.headers.get('authorization') || '';
    const m = /^Bearer\s+(.+)$/i.exec(auth);
    if (m) token = m[1].trim();
    if (!token) {
        try {
            const payload = await req.json();
            token = String((payload && payload.idToken) || '').trim();
        } catch (e) { /* нет тела */ }
    }
    let uid;
    try {
        uid = await verifyFirebaseToken(token);
    } catch (e) {
        return errorMessage(401, (e && e.message) || 'Требуется вход в аккаунт');
    }
    const requestedUid = sanitizeUid(url.searchParams.get('uid'));
    if (requestedUid && requestedUid !== uid) return errorMessage(403, 'Можно удалить только свою аватарку');
    try {
        const store = getStore({ name: STORE_NAME, consistency: 'strong' });
        await store.delete(uid);
    } catch (e) {
        console.error('avatar DELETE error:', e && e.message);
        return errorMessage(500, 'Не удалось удалить аватарку');
    }
    return json(200, { ok: true, deleted: true });
}

export default async function handler(req) {
    const url = new URL(req.url);

    if (req.method === 'OPTIONS') {
        return new Response(null, {
            status: 204,
            headers: {
                'Access-Control-Allow-Origin': '*',
                'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
                'Access-Control-Allow-Headers': 'Content-Type, Authorization',
                'Access-Control-Max-Age': '86400'
            }
        });
    }

    if (req.method === 'GET' || req.method === 'HEAD') return handleGet(url);
    if (req.method === 'POST') return handlePost(req);
    if (req.method === 'DELETE') return handleDelete(req, url);
    return errorMessage(405, 'Метод не поддерживается');
}
