import crypto from 'node:crypto';

const PROJECT_ID = 'fizai-838b9';
const CERTS_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let certCache = { keys: null, expiresAt: 0 };

export function sanitizeUid(value) {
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
        const res = await fetch(CERTS_URL, { signal: AbortSignal.timeout(5000), headers: { accept: 'application/json' } });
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
        throw new Error('Не удалось получить ключи Firebase для проверки входа');
    }
}

export async function verifyFirebaseToken(idToken) {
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
    const cert = Object.hasOwn(certs, header.kid) && certs[header.kid];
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
    const uid = sanitizeUid(payload.sub || '');
    if (!uid) throw new Error('В токене нет ID пользователя');
    if (payload.aud !== PROJECT_ID) throw new Error('Токен выдан для другого проекта');
    if (payload.iss !== ('https://securetoken.google.com/' + PROJECT_ID)) throw new Error('Неверный издатель токена');
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) throw new Error('Сессия истекла — войдите заново');
    if (typeof payload.iat !== 'number' || payload.iat > nowSec + 30) throw new Error('Некорректное время выдачи токена');
    if (typeof payload.auth_time !== 'number' || payload.auth_time > nowSec + 30) throw new Error('Некорректное время входа');
    return uid;
}
