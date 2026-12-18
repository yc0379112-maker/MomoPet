// HTTP 边界：默认只允许本机回环访问；显式开放局域网时必须同时设置访问密码。
const crypto = require('crypto');

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);
const allowLan = process.env.STUDIO_ALLOW_LAN === '1';
const accessToken = String(process.env.STUDIO_API_TOKEN || '').trim();
const HOST = String(process.env.STUDIO_HOST || (allowLan ? '0.0.0.0' : '127.0.0.1')).trim();

if (allowLan && !accessToken) {
  throw new Error('开放局域网访问前必须设置 STUDIO_API_TOKEN；否则请移除 STUDIO_ALLOW_LAN=1');
}

function isLoopbackAddress(address) {
  const value = String(address || '').toLowerCase();
  return value === '127.0.0.1' || value === '::1' || value === '::ffff:127.0.0.1';
}

function requestHost(req) {
  const raw = String((req.headers && req.headers.host) || '').trim().toLowerCase();
  if (!raw) return '';
  if (raw[0] === '[') {
    const end = raw.indexOf(']');
    return end > 0 ? raw.slice(1, end) : '';
  }
  return raw.split(':')[0];
}

function localHostValid(req) {
  return LOOPBACK_HOSTS.has(requestHost(req));
}

function safeEqual(left, right) {
  const a = Buffer.from(String(left || ''));
  const b = Buffer.from(String(right || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function authorizedForLan(req) {
  if (!allowLan) return true;
  const header = String(req.headers.authorization || '');
  const match = /^Basic\s+(.+)$/i.exec(header);
  if (!match) return false;
  let user = '';
  let password = '';
  try {
    const decoded = Buffer.from(match[1], 'base64').toString('utf8');
    const colon = decoded.indexOf(':');
    user = colon >= 0 ? decoded.slice(0, colon) : decoded;
    password = colon >= 0 ? decoded.slice(colon + 1) : '';
  } catch (e) {
    return false;
  }
  return safeEqual(user, 'studio') && safeEqual(password, accessToken);
}

function middleware(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (String(req.url || '').indexOf('/api/') === 0) res.setHeader('Cache-Control', 'no-store');

  const loopback = isLoopbackAddress(req.socket && req.socket.remoteAddress);
  if (!allowLan) {
    // Host 校验挡住恶意网站用 DNS 重绑定把域名指向 127.0.0.1 的访问方式。
    if (!loopback || !localHostValid(req)) {
      res.status(403).json({ ok: false, error: '工作台默认只允许本机访问' });
      return;
    }
  } else if (!authorizedForLan(req)) {
    res.setHeader('WWW-Authenticate', 'Basic realm="Bodao Studio", charset="UTF-8"');
    res.status(401).json({ ok: false, error: '请输入工作台局域网访问密码（用户名 studio）' });
    return;
  }
  next();
}

function loopbackRequest(req) {
  return isLoopbackAddress(req.socket && req.socket.remoteAddress) && localHostValid(req);
}

module.exports = { HOST, allowLan, middleware, loopbackRequest };
