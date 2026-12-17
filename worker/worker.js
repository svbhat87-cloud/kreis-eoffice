const CHUNK = 300000;
const MAX_CHARS = 8000000;
const ID_RE = /^[A-Za-z0-9_\-]{1,120}$/;

function splitSafe(text) {
  const parts = [];
  let i = 0;
  while (i < text.length) {
    let end = Math.min(i + CHUNK, text.length);
    if (end < text.length) {
      const c = text.charCodeAt(end - 1);
      if (c >= 0xD800 && c <= 0xDBFF) end--;
    }
    parts.push(text.slice(i, end));
    i = end;
  }
  if (!parts.length) parts.push('');
  return parts;
}

function corsInfo(request, env) {
  const origin = request.headers.get('Origin') || '';
  const list = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const headers = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Expose-Headers': 'X-Updated-At',
    'Access-Control-Max-Age': '7200',
    'Cache-Control': 'no-store',
    'Vary': 'Origin',
  };
  // ALLOWED_ORIGINS ಸೆಟ್ ಆಗದಿದ್ದರೆ ಶಾಲೆಯ ಡೊಮೇನ್‌ಗಳಿಗೆ ಮಾತ್ರ ಅನುಮತಿ (ಹಿಂದೆ ಎಲ್ಲರಿಗೂ ತೆರೆದಿತ್ತು)
  const allow = list.length ? list : ['https://mdrsshedbarieoffice.in', 'https://www.mdrsshedbarieoffice.in', 'https://svbhat87-cloud.github.io'];
  if (origin && allow.includes(origin)) headers['Access-Control-Allow-Origin'] = origin;
  return { headers, blocked: !!(origin && !allow.includes(origin)) };
}

function reply(obj, status, headers) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function isAdmin(request, url, env) {
  if (!env.ADMIN_TOKEN) return false;
  const h = request.headers.get('Authorization') || '';
  const given = h.startsWith('Bearer ') ? h.slice(7) : (url.searchParams.get('token') || '');
  return given === env.ADMIN_TOKEN;
}

async function getData(env, id) {
  const [m, c] = await env.DB.batch([
    env.DB.prepare('SELECT updated_at, nparts FROM meta WHERE id = ?').bind(id),
    env.DB.prepare('SELECT body FROM chunks WHERE id = ? ORDER BY n').bind(id),
  ]);
  const meta = m.results[0];
  if (!meta) return null;
  const rows = c.results;
  if (rows.length !== meta.nparts) throw new Error('stored data is incomplete for ' + id);
  return { updated_at: meta.updated_at, text: rows.length === 1 ? rows[0].body : rows.map(r => r.body).join('') };
}

async function putData(env, id, text, updatedAt) {
  const parts = splitSafe(text);
  const stmts = [env.DB.prepare('DELETE FROM chunks WHERE id = ?').bind(id)];
  parts.forEach((p, n) => stmts.push(env.DB.prepare('INSERT INTO chunks (id, n, body) VALUES (?, ?, ?)').bind(id, n, p)));
  stmts.push(env.DB.prepare(
    'INSERT INTO meta (id, updated_at, nparts) VALUES (?, ?, ?) ' +
    'ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at, nparts = excluded.nparts'
  ).bind(id, updatedAt, parts.length));
  await env.DB.batch(stmts);
}

// ======================= WhatsApp OTP + ಸಂಖ್ಯೆ ಕ್ಯಾಪ್ಚಾ =======================
// Secrets (Worker > Settings > Variables and Secrets):
//   OTP_SECRET (ಕಡ್ಡಾಯ, ಯಾದೃಚ್ಛಿಕ ಉದ್ದ ಪಠ್ಯ), WA_TOKEN, WA_PHONE_ID, WA_TEMPLATE (ಉದಾ: mdrs_otp)
// ಐಚ್ಛಿಕ: WA_API_VERSION (ಡೀಫಾಲ್ಟ್ v21.0), OTP_DRY_RUN=1 (ಪರೀಕ್ಷೆಗೆ ಮಾತ್ರ), OTP_DEBUG=1,
//         OTP_DAILY_CAP (ಡೀಫಾಲ್ಟ್ 400), OTP_IP_CAP (ಡೀಫಾಲ್ಟ್ 150)
const OTP_TTL = 300;       // ಸೆಕೆಂಡ್ (5 ನಿಮಿಷ)
const CAPTCHA_TTL = 120;   // ಸೆಕೆಂಡ್
const SESSION_TTL = 12 * 3600;
const PROOF_TTL = 300;
const COOLDOWN = 30;       // ಒಂದೇ ಮೊಬೈಲ್+ಉದ್ದೇಶಕ್ಕೆ ಎರಡು OTP ನಡುವೆ ಸೆಕೆಂಡ್
const MOBILE_RE = /^[6-9]\d{9}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// ಉದ್ದೇಶ -> ದಿನಕ್ಕೆ ಒಂದು ಮೊಬೈಲ್‌ಗೆ ಗರಿಷ್ಠ OTP
const OTP_LIMITS = { login: 8, verify_doc: 2, parent_marks: 5, sign: 80, batch: 40, cl_submit: 30, approve: 80 };
const PUBLIC_PURPOSES = ['login', 'verify_doc', 'parent_marks']; // ಕ್ಯಾಪ್ಚಾ ಬೇಕು
const EMAIL_OTP_DAILY_CAP = 5;     // ಒಂದು ಇ-ಮೇಲ್‌ಗೆ ದಿನಕ್ಕೆ ಗರಿಷ್ಠ OTP
const EMAIL_OTP_IP_CAP = 60;       // ಒಂದು IP ಗೆ ದಿನಕ್ಕೆ ಗರಿಷ್ಠ OTP
let OTP_READY = false;

const te = new TextEncoder();
const nowS = () => Math.floor(Date.now() / 1000);
const istDay = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64uText = (s) => b64u(te.encode(s));
function fromB64uText(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '=';
  return new TextDecoder().decode(Uint8Array.from(atob(s), c => c.charCodeAt(0)));
}
async function hmac(env, text) {
  const key = await crypto.subtle.importKey('raw', te.encode(env.OTP_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u(await crypto.subtle.sign('HMAC', key, te.encode(text)));
}
async function sha256(text) { return b64u(await crypto.subtle.digest('SHA-256', te.encode(text))); }

// ---------- ಸುರಕ್ಷತೆ: ಸಿಬ್ಬಂದಿ ಪಟ್ಟಿ ಮತ್ತು ಪಾಸ್‌ವರ್ಡ್ hash ----------
// ಈ ಹೆಸರುಗಳಿಗೆ ಮಾತ್ರ ಲಾಗಿನ್ ಸಾಧ್ಯ (js/core.js ನ STAFF ಪಟ್ಟಿಯಂತೆ). ಹೊಸ ಸಿಬ್ಬಂದಿ ಸೇರಿಸಿದರೆ ಇಲ್ಲಿಯೂ ಸೇರಿಸಿ,
// ಅಥವಾ Cloudflare ನಲ್ಲಿ EXTRA_STAFF ವೇರಿಯಬಲ್‌ಗೆ (ಅಲ್ಪವಿರಾಮದಿಂದ ಬೇರ್ಪಡಿಸಿ) ಹೆಸರು ಸೇರಿಸಿ.
const STAFF_NAMES = ['Nagaraj Heddarimane', 'Subrahmanya', 'Nagendra Nagesh Naik', 'Pallavi D M', 'Praveen Naik', 'Gururaj Irappa Naik',
  'Santoshakumar', 'Gajanan Naik', 'Aruj Naik', 'Madevi Naik', 'Laxmi Sukru Harikantra', 'Revati Moger'];
function isKnownStaff(env, name) {
  if (STAFF_NAMES.includes(name)) return true;
  return (env.EXTRA_STAFF || '').split(',').map(x => x.trim()).filter(Boolean).includes(name);
}
function safeEq(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
const PW_PREFIX = 'h1$';
async function hashPw(env, pw, salt) {
  salt = salt || b64u(crypto.getRandomValues(new Uint8Array(12)));
  return PW_PREFIX + salt + '$' + await hmac(env, 'pw:' + salt + ':' + pw);
}
async function checkPw(env, stored, pw) {
  if (typeof stored !== 'string' || !stored) return false;
  if (stored.startsWith(PW_PREFIX)) {
    const parts = stored.split('$');
    if (parts.length !== 3) return false;
    return safeEq(await hashPw(env, pw, parts[1]), stored);
  }
  return safeEq(stored, pw); // ಹಳೆಯ (hash ಆಗದ) ಪಾಸ್‌ವರ್ಡ್ — ಯಶಸ್ವಿ ಲಾಗಿನ್ ನಂತರ ತಾನಾಗಿ hash ಆಗುತ್ತದೆ
}
const isHashedPw = (v) => typeof v === 'string' && v.startsWith(PW_PREFIX);
async function signToken(env, obj) { const p = b64uText(JSON.stringify(obj)); return p + '.' + await hmac(env, p); }
async function readToken(env, tok) {
  if (typeof tok !== 'string' || tok.indexOf('.') < 1) return null;
  const [p, s] = tok.split('.');
  if (s !== await hmac(env, p)) return null;
  let o; try { o = JSON.parse(fromB64uText(p)); } catch (e) { return null; }
  return (o && o.exp > nowS()) ? o : null;
}
function rnd(n) { return crypto.getRandomValues(new Uint32Array(1))[0] % n; }

async function otpEnsure(env) {
  if (OTP_READY) return;
  const s = (q) => env.DB.prepare(q);
  await env.DB.batch([
    s('CREATE TABLE IF NOT EXISTS otp_captcha (id TEXT PRIMARY KEY, ans TEXT, exp INTEGER, used INTEGER DEFAULT 0)'),
    s('CREATE TABLE IF NOT EXISTS otp_codes (id TEXT PRIMARY KEY, mobile TEXT, purpose TEXT, ref TEXT, hash TEXT, exp INTEGER, tries INTEGER DEFAULT 0, used INTEGER DEFAULT 0)'),
    s('CREATE TABLE IF NOT EXISTS otp_log (id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT, mobile TEXT, purpose TEXT, ip TEXT, ts INTEGER)'),
    s('CREATE INDEX IF NOT EXISTS otp_log_m ON otp_log (day, mobile, purpose)'),
    s('CREATE INDEX IF NOT EXISTS otp_log_d ON otp_log (day)'),
    s('CREATE TABLE IF NOT EXISTS login_log (id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT, name TEXT, ip TEXT, ts INTEGER, ok INTEGER)'),
    s('CREATE INDEX IF NOT EXISTS login_log_n ON login_log (name, ts)'),
    s('CREATE TABLE IF NOT EXISTS email_otp (id TEXT PRIMARY KEY, email TEXT, hash TEXT, exp INTEGER, tries INTEGER DEFAULT 0, used INTEGER DEFAULT 0)'),
    s('CREATE TABLE IF NOT EXISTS email_otp_log (id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT, email TEXT, ip TEXT, ts INTEGER)'),
    s('CREATE INDEX IF NOT EXISTS email_otp_log_e ON email_otp_log (day, email)'),
    s('CREATE TABLE IF NOT EXISTS mv_otp_log (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT, ts INTEGER)'),
    s('CREATE INDEX IF NOT EXISTS mv_otp_log_e ON mv_otp_log (email, ts)'),
  ]);
  OTP_READY = true;
}

// ಸೂಕ್ಷ್ಮ ಪಾಸ್‌ವರ್ಡ್‌ಗಳನ್ನು ಓದುವ (GET) ಪ್ರತಿಕ್ರಿಯೆಯಿಂದ ಮರೆಮಾಡಿ — ಡೀಫಾಲ್ಟ್ '1234' ಹಾಗೇ ಉಳಿಸಿ
// (ಇದರಿಂದ ಹಳೆಯ ಪರದೆಗಳು "ಡೀಫಾಲ್ಟ್/ಸ್ವಂತ ಪಾಸ್‌ವರ್ಡ್" ಬ್ಯಾಡ್ಜ್ ತೋರಿಸುವುದು ಮುಂದುವರಿಯುತ್ತದೆ), ನೈಜ ಕಸ್ಟಮ್ ಪಾಸ್‌ವರ್ಡ್ ಎಂದಿಗೂ ಕಳುಹಿಸುವುದಿಲ್ಲ.
function redactPasswordsJSON(text) {
  let obj;
  try { obj = JSON.parse(text); } catch (e) { return text; }
  if (obj && obj.users && typeof obj.users === 'object') {
    for (const k in obj.users) {
      const u = obj.users[k];
      if (u && typeof u === 'object' && typeof u.password === 'string') u.password = '********';
    }
  }
  return JSON.stringify(obj);
}

async function isAuthed(request, url, env) {
  if (isAdmin(request, url, env)) return true;
  if (!env.OTP_SECRET) return false;
  const h = request.headers.get('Authorization') || '';
  const tok = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!tok) return false;
  const s = await readToken(env, tok);
  // ಹೆಸರು+ಪಾಸ್‌ವರ್ಡ್ ಲಾಗಿನ್ ಟೋಕನ್ (n) ಮಾತ್ರ ಮಾನ್ಯ. OTP proof ಟೋಕನ್‌ಗಳು ಲಾಗಿನ್ ಅಲ್ಲ.
  return !!(s && typeof s.n === 'string' && s.n);
}

async function verifyRecaptcha(env, token, ip) {
  if (!env.RECAPTCHA_SECRET) return true; // ಸೆಕ್ರೆಟ್ ಇನ್ನೂ ಸೆಟ್ ಆಗಿಲ್ಲದಿದ್ದರೆ ಲಾಗಿನ್ ಬ್ಲಾಕ್ ಆಗದಿರಲಿ
  if (!token) return false;
  try {
    const params = new URLSearchParams({ secret: env.RECAPTCHA_SECRET, response: token });
    if (ip) params.set('remoteip', ip);
    const res = await fetch('https://www.google.com/recaptcha/api/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString()
    });
    const data = await res.json();
    return !!data.success;
  } catch (e) { return false; }
}

async function sessionRoute(request, url, env, H, path) {
  if (!env.OTP_SECRET) return reply({ ok: false, error: 'ಸೇವೆ ಸಿದ್ಧವಾಗಿಲ್ಲ (OTP_SECRET ಇಲ್ಲ)', code: 'not_configured' }, 503, H);
  await otpEnsure(env);
  const t = nowS(), day = istDay();
  if (request.method !== 'POST') return reply({ error: 'not found' }, 404, H);
  let b; try { b = await request.json(); } catch (e) { return reply({ ok: false, error: 'bad request' }, 400, H); }
  if (!b || typeof b !== 'object') return reply({ ok: false, error: 'bad request' }, 400, H);
  const id = String(b.id || url.searchParams.get('id') || '');
  if (!ID_RE.test(id)) return reply({ ok: false, error: 'bad id' }, 400, H);

  // ---------- ಹೆಸರು + ಪಾಸ್‌ವರ್ಡ್ ಲಾಗಿನ್ (ಸರ್ವರ್-ಸೈಡ್ ಪರಿಶೀಲನೆ) ----------
  if (path === '/api/session/login') {
    const name = String(b.name || '').slice(0, 120);
    const pass = String(b.password || '');
    if (!name || !pass) return reply({ ok: false, error: 'ಹೆಸರು ಮತ್ತು ಪಾಸ್‌ವರ್ಡ್ ಅಗತ್ಯ', code: 'bad_request' }, 400, H);
    const ip = request.headers.get('CF-Connecting-IP') || 'x';
    const captchaOk = await verifyRecaptcha(env, String(b.captchaToken || ''), ip);
    if (!captchaOk) return reply({ ok: false, error: 'ಸುರಕ್ಷತಾ ಪರಿಶೀಲನೆ ವಿಫಲವಾಗಿದೆ', code: 'captcha_failed' }, 400, H);
    const cnt = async (q, ...a) => ((await env.DB.prepare(q).bind(...a).first()) || {}).n || 0;
    if (await cnt('SELECT COUNT(*) AS n FROM login_log WHERE name = ? AND ts > ? AND ok = 0', name, t - 900) >= 10)
      return reply({ ok: false, error: 'ಹೆಚ್ಚು ತಪ್ಪು ಪ್ರಯತ್ನಗಳು. 15 ನಿಮಿಷ ಕಾಯಿರಿ', code: 'locked' }, 429, H);
    // ಒಂದು IP ಯಿಂದ ಹೆಚ್ಚು ತಪ್ಪು ಪ್ರಯತ್ನ ತಡೆ (ಬೇರೆ ಬೇರೆ ಹೆಸರು ಪ್ರಯತ್ನಿಸುವ ದಾಳಿ)
    if (await cnt('SELECT COUNT(*) AS n FROM login_log WHERE ip = ? AND ts > ? AND ok = 0', ip, t - 900) >= 30)
      return reply({ ok: false, error: 'ಹೆಚ್ಚು ತಪ್ಪು ಪ್ರಯತ್ನಗಳು. 15 ನಿಮಿಷ ಕಾಯಿರಿ', code: 'locked' }, 429, H);
    const got = await getData(env, id);
    let parsed = null, rec = null, okPass = false, upgrade = false;
    if (got) { try { parsed = JSON.parse(got.text); rec = (parsed.users && parsed.users[name]) || null; } catch (e) {} }
    // ಸಿಬ್ಬಂದಿ ಪಟ್ಟಿಯಲ್ಲಿ ಇಲ್ಲದ ಹೆಸರಿಗೆ ಯಾವುದೇ ಸಂದರ್ಭದಲ್ಲೂ ಲಾಗಿನ್ ಇಲ್ಲ
    if (isKnownStaff(env, name) && parsed) {
      if (rec && typeof rec.password === 'string') {
        okPass = await checkPw(env, rec.password, pass);
        upgrade = okPass && !isHashedPw(rec.password);
      } else if (!rec && pass === '1234') {
        // ಪಟ್ಟಿಯಲ್ಲಿರುವ ಸಿಬ್ಬಂದಿಗೆ ಮಾತ್ರ ಇನ್ನೂ ಸಿಂಕ್ ಆಗದ ಡೀಫಾಲ್ಟ್ ಖಾತೆ ಸೃಷ್ಟಿ
        okPass = true; upgrade = true;
        rec = { mustChange: true };
      }
      if (upgrade) {
        if (!parsed.users) parsed.users = {};
        parsed.users[name] = Object.assign({}, rec, { password: await hashPw(env, pass) });
        await putData(env, id, JSON.stringify(parsed), new Date().toISOString());
      }
    }
    await env.DB.prepare('INSERT INTO login_log (day, name, ip, ts, ok) VALUES (?, ?, ?, ?, ?)').bind(day, name, ip, t, okPass ? 1 : 0).run();
    if (!okPass) return reply({ ok: false, error: 'ಪಾಸ್‌ವರ್ಡ್ ತಪ್ಪಾಗಿದೆ', code: 'bad_password' }, 401, H);
    rec = (parsed && parsed.users && parsed.users[name]) || rec || {};
    const session = await signToken(env, { n: name, exp: t + SESSION_TTL });
    return reply({ ok: true, session, mustChange: !!rec.mustChange || pass === '1234' }, 200, H);
  }

  // ---------- ಬಳಕೆದಾರ ತಾನೇ ಪಾಸ್‌ವರ್ಡ್ ಬದಲಾಯಿಸುವುದು ----------
  if (path === '/api/session/change-password') {
    const h = request.headers.get('Authorization') || '';
    const tok = h.startsWith('Bearer ') ? h.slice(7) : '';
    const s = await readToken(env, tok);
    if (!s || !s.n) return reply({ ok: false, error: 'ಸೆಷನ್ ಮುಗಿದಿದೆ. ಮತ್ತೆ ಲಾಗಿನ್ ಆಗಿ', code: 'no_session' }, 401, H);
    const name = s.n;
    const oldP = String(b.oldPassword || ''), newP = String(b.newPassword || '');
    if (!oldP || !newP) return reply({ ok: false, error: 'ಪಾಸ್‌ವರ್ಡ್ ನಮೂದಿಸಿ', code: 'bad_request' }, 400, H);
    const got = await getData(env, id);
    if (!got) return reply({ ok: false, error: 'not found' }, 404, H);
    let parsed; try { parsed = JSON.parse(got.text); } catch (e) { return reply({ ok: false, error: 'data error' }, 500, H); }
    if (!parsed.users) parsed.users = {};
    const rec = parsed.users[name] || {};
    if (!(await checkPw(env, rec.password, oldP))) return reply({ ok: false, error: 'ಹಳೆಯ ಪಾಸ್‌ವರ್ಡ್ ತಪ್ಪಾಗಿದೆ', code: 'bad_old' }, 401, H);
    if (newP.length < 4 || newP === '1234') return reply({ ok: false, error: 'ಹೊಸ ಪಾಸ್‌ವರ್ಡ್ ಕನಿಷ್ಠ 4 ಅಕ್ಷರ ಇರಬೇಕು ಮತ್ತು 1234 ಆಗಿರಬಾರದು', code: 'weak_password' }, 400, H);
    parsed.users[name] = Object.assign({}, rec, { password: await hashPw(env, newP), mustChange: false });
    const updatedAt = new Date().toISOString();
    await putData(env, id, JSON.stringify(parsed), updatedAt);
    return reply({ ok: true, updated_at: updatedAt }, 200, H);
  }

  // ---------- FDA/ಪ್ರಾಂಶುಪಾಲರು ಬೇರೊಬ್ಬರ ಪಾಸ್‌ವರ್ಡ್ ಮರುಹೊಂದಿಸುವುದು (ನೇರವಾಗಿ D1ಗೆ ಬರೆಯುತ್ತದೆ — ಸಾಮಾನ್ಯ sync ಮೇಲೆ ಅವಲಂಬಿಸಿಲ್ಲ) ----------
  if (path === '/api/session/admin-reset-password') {
    const h = request.headers.get('Authorization') || '';
    const tok = h.startsWith('Bearer ') ? h.slice(7) : '';
    const s = await readToken(env, tok);
    if (!s || !s.n) return reply({ ok: false, error: 'ಸೆಷನ್ ಮುಗಿದಿದೆ. ಮತ್ತೆ ಲಾಗಿನ್ ಆಗಿ', code: 'no_session' }, 401, H);
    const resetters = (env.RESET_ADMINS || 'Subrahmanya,Nagaraj Heddarimane').split(',').map(x => x.trim());
    if (!resetters.includes(s.n)) return reply({ ok: false, error: 'FDA / ಪ್ರಾಂಶುಪಾಲರಿಗೆ ಮಾತ್ರ ಅನುಮತಿ', code: 'forbidden' }, 403, H);
    const targetName = String(b.targetName || '').slice(0, 120);
    const newP = String(b.newPassword || '');
    if (!targetName || !newP) return reply({ ok: false, error: 'ಹೆಸರು/ಪಾಸ್‌ವರ್ಡ್ ಅಗತ್ಯ', code: 'bad_request' }, 400, H);
    const got = await getData(env, id);
    if (!got) return reply({ ok: false, error: 'not found' }, 404, H);
    let parsed; try { parsed = JSON.parse(got.text); } catch (e) { return reply({ ok: false, error: 'data error' }, 500, H); }
    if (!parsed.users) parsed.users = {};
    const rec = parsed.users[targetName] || {};
    parsed.users[targetName] = Object.assign({}, rec, { password: await hashPw(env, newP), mustChange: true, resetBy: s.n, resetAt: new Date().toISOString() });
    const updatedAt = new Date().toISOString();
    await putData(env, id, JSON.stringify(parsed), updatedAt);
    return reply({ ok: true, updated_at: updatedAt }, 200, H);
  }

  return reply({ error: 'not found' }, 404, H);
}

function captchaSvg(digits) {
  const W = 170, Hh = 56; let g = '';
  for (let i = 0; i < 7; i++) g += `<line x1="${rnd(W)}" y1="${rnd(Hh)}" x2="${rnd(W)}" y2="${rnd(Hh)}" stroke="#${['8a8a8a', '9aa7c7', 'c79a9a', '9ac7a5'][rnd(4)]}" stroke-width="${1 + rnd(2)}"/>`;
  for (let i = 0; i < 40; i++) g += `<circle cx="${rnd(W)}" cy="${rnd(Hh)}" r="1" fill="#999"/>`;
  [...digits].forEach((d, i) => {
    const x = 18 + i * 29, y = 38 + rnd(8) - 4, r = rnd(41) - 20;
    g += `<text x="${x}" y="${y}" font-size="${30 + rnd(7)}" font-family="Arial, Helvetica, sans-serif" font-weight="bold" fill="#${['1a237e', '4a148c', '1b5e20', '880e4f', '263238'][rnd(5)]}" transform="rotate(${r} ${x} ${y})">${d}</text>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${Hh}" viewBox="0 0 ${W} ${Hh}"><rect width="${W}" height="${Hh}" fill="#f3f4f6"/>${g}</svg>`;
}

async function sendWhatsApp(env, mobile, code) {
  const ver = env.WA_API_VERSION || 'v21.0';
  const body = {
    messaging_product: 'whatsapp', to: '91' + mobile, type: 'template',
    template: {
      name: env.WA_TEMPLATE || 'mdrs_otp', language: { code: env.WA_LANG || 'en' },
      components: [
        { type: 'body', parameters: [{ type: 'text', text: code }] },
        { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] },
      ],
    },
  };
  const r = await fetch(`https://graph.facebook.com/${ver}/${env.WA_PHONE_ID}/messages`, {
    method: 'POST', headers: { Authorization: 'Bearer ' + env.WA_TOKEN, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error((j.error && j.error.message) || ('HTTP ' + r.status)); e.waCode = j.error && j.error.code; throw e; }
}

// mdrs_approval template body (Kannada): "ಆತ್ಮೀಯ {{1}}, ನಿಮ್ಮ {{2}} ಅರ್ಜಿಯನ್ನು ಪ್ರಾಂಶುಪಾಲರು ಅನುಮೋದಿಸಿದ್ದಾರೆ. - MDRS ಶೆಡಬರಿ e-Office"
async function sendApprovalWhatsApp(env, mobile, name, dateText) {
  const ver = env.WA_API_VERSION || 'v21.0';
  const body = {
    messaging_product: 'whatsapp', to: '91' + mobile, type: 'template',
    template: {
      name: 'mdrs_approval', language: { code: 'kn' },
      components: [
        { type: 'body', parameters: [{ type: 'text', text: name }, { type: 'text', text: dateText }] },
      ],
    },
  };
  const r = await fetch(`https://graph.facebook.com/${ver}/${env.WA_PHONE_ID}/messages`, {
    method: 'POST', headers: { Authorization: 'Bearer ' + env.WA_TOKEN, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error((j.error && j.error.message) || ('HTTP ' + r.status)); e.waCode = j.error && j.error.code; throw e; }
}

async function whatsappRoute(request, url, env, H, path) {
  if (request.method !== 'POST') return reply({ error: 'not found' }, 404, H);
  const authed = await isAuthed(request, url, env);
  if (!authed) return reply({ ok: false, error: 'ಸೆಷನ್ ಮುಗಿದಿದೆ. ಮತ್ತೆ ಲಾಗಿನ್ ಆಗಿ', code: 'no_session' }, 401, H);
  if (!env.WA_TOKEN || !env.WA_PHONE_ID) return reply({ ok: false, error: 'WhatsApp ಸೇವೆ ಸಿದ್ಧವಾಗಿಲ್ಲ', code: 'not_configured' }, 503, H);
  let b; try { b = await request.json(); } catch (e) { return reply({ ok: false, error: 'bad request' }, 400, H); }
  if (!b || typeof b !== 'object') return reply({ ok: false, error: 'bad request' }, 400, H);

  if (path === '/api/whatsapp/notify-approval') {
    const mobile = String(b.mobile || '').replace(/\D/g, '').slice(-10);
    const name = String(b.name || '').slice(0, 60);
    const dateText = String(b.date || '').slice(0, 30);
    if (!MOBILE_RE.test(mobile)) return reply({ ok: false, error: 'ಮಾನ್ಯ 10 ಅಂಕಿಯ ಮೊಬೈಲ್ ಸಂಖ್ಯೆ ಇಲ್ಲ', code: 'bad_mobile' }, 400, H);
    if (!name || !dateText) return reply({ ok: false, error: 'ಹೆಸರು/ದಿನಾಂಕ ಅಗತ್ಯ', code: 'bad_request' }, 400, H);
    try { await sendApprovalWhatsApp(env, mobile, name, dateText); }
    catch (e) {
      console.error('approval whatsapp send failed', e.message);
      return reply({ ok: false, error: 'WhatsApp ಸಂದೇಶ ಕಳುಹಿಸಲಾಗಲಿಲ್ಲ', code: 'send_failed', detail: env.OTP_DEBUG === '1' ? e.message : undefined }, 502, H);
    }
    return reply({ ok: true }, 200, H);
  }

  return reply({ error: 'not found' }, 404, H);
}

// ======================= ಇ-ಮೇಲ್ OTP (Brevo API) =======================
// Secrets (Worker > Settings > Variables and Secrets): BREVO_API_KEY (ಕಡ್ಡಾಯ)
// ಐಚ್ಛಿಕ: BREVO_SENDER_EMAIL (ಡೀಫಾಲ್ಟ್ mdrsbhatkal@gmail.com — Brevo ನಲ್ಲಿ ಪರಿಶೀಲಿತ ಸೆಂಡರ್ ಆಗಿರಬೇಕು)
async function sendOtpEmail(env, email, code) {
  const sender = env.BREVO_SENDER_EMAIL || 'mdrsbhatkal@gmail.com';
  const body = {
    sender: { name: 'MDRS ಶೆಡಬರಿ e-Office', email: sender },
    to: [{ email }],
    subject: 'ನಿಮ್ಮ ಪರಿಶೀಲನಾ ಕೋಡ್ (OTP) — MDRS ಶೆಡಬರಿ',
    htmlContent:
      '<p>ನಿಮ್ಮ ಇ-ಮೇಲ್ ಪರಿಶೀಲನಾ ಕೋಡ್ (OTP):</p>' +
      '<p style="font-size:24px;font-weight:bold;letter-spacing:4px;">' + code + '</p>' +
      '<p>ಇದು 5 ನಿಮಿಷಗಳ ಕಾಲ ಮಾತ್ರ ಮಾನ್ಯ. ಈ ಕೋಡ್ ಅನ್ನು ಯಾರೊಂದಿಗೂ ಹಂಚಿಕೊಳ್ಳಬೇಡಿ.</p>' +
      '<p>- MDRS ಶೆಡಬರಿ e-Office</p>',
  };
  const r = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': env.BREVO_API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.message || ('HTTP ' + r.status)); throw e; }
}

async function emailOtpRoute(request, url, env, H, path) {
  if (!env.OTP_SECRET) return reply({ ok: false, error: 'OTP ಸೇವೆ ಸಿದ್ಧವಾಗಿಲ್ಲ', code: 'not_configured' }, 503, H);
  if (!env.BREVO_API_KEY) return reply({ ok: false, error: 'ಇ-ಮೇಲ್ ಸೇವೆ ಸಿದ್ಧವಾಗಿಲ್ಲ', code: 'not_configured' }, 503, H);
  await otpEnsure(env);
  const t = nowS(), day = istDay();
  if (request.method !== 'POST') return reply({ error: 'not found' }, 404, H);
  let b; try { b = await request.json(); } catch (e) { return reply({ ok: false, error: 'bad request' }, 400, H); }
  if (!b || typeof b !== 'object') return reply({ ok: false, error: 'bad request' }, 400, H);

  if (path === '/api/email-otp/send') {
    const email = String(b.email || '').trim().toLowerCase().slice(0, 120);
    if (!EMAIL_RE.test(email)) return reply({ ok: false, error: 'ಮಾನ್ಯ ಇ-ಮೇಲ್ ವಿಳಾಸ ನಮೂದಿಸಿ', code: 'bad_email' }, 400, H);

    const cid = String(b.cid || ''), cans = String(b.cans || '').trim();
    const crow = cid ? await env.DB.prepare('SELECT ans, exp, used FROM otp_captcha WHERE id = ?').bind(cid).first() : null;
    if (crow) await env.DB.prepare('UPDATE otp_captcha SET used = 1 WHERE id = ?').bind(cid).run(); // ಒಮ್ಮೆ ಮಾತ್ರ
    if (!crow || crow.used || crow.exp < t || crow.ans !== cans) return reply({ ok: false, error: 'ಕ್ಯಾಪ್ಚಾ ತಪ್ಪಾಗಿದೆ. ಹೊಸ ಚಿತ್ರ ನೋಡಿ ಮತ್ತೆ ನಮೂದಿಸಿ', code: 'bad_captcha' }, 400, H);

    const ip = request.headers.get('CF-Connecting-IP') || 'x';
    const cnt = async (q, ...a) => ((await env.DB.prepare(q).bind(...a).first()) || {}).n || 0;
    if (await cnt('SELECT COUNT(*) AS n FROM email_otp_log WHERE email = ? AND ts > ?', email, t - COOLDOWN))
      return reply({ ok: false, error: 'ಸ್ವಲ್ಪ ಸಮಯ ಕಾಯಿರಿ (30 ಸೆಕೆಂಡ್) ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ', code: 'cooldown' }, 429, H);
    if (await cnt('SELECT COUNT(*) AS n FROM email_otp_log WHERE day = ? AND email = ?', day, email) >= EMAIL_OTP_DAILY_CAP)
      return reply({ ok: false, error: 'ಇಂದಿನ OTP ಮಿತಿ ಮುಗಿದಿದೆ. ನಾಳೆ ಪ್ರಯತ್ನಿಸಿ', code: 'daily_limit' }, 429, H);
    if (await cnt('SELECT COUNT(*) AS n FROM email_otp_log WHERE day = ? AND ip = ?', day, ip) >= EMAIL_OTP_IP_CAP)
      return reply({ ok: false, error: 'ಈ ನೆಟ್‌ವರ್ಕ್‌ನಿಂದ ಹೆಚ್ಚು ವಿನಂತಿಗಳು. ನಂತರ ಪ್ರಯತ್ನಿಸಿ', code: 'ip_limit' }, 429, H);

    const purpose = String(b.purpose || '').slice(0, 40);
    if (purpose === 'marksverify') {
      // ದುರ್ಬಳಕೆ ತಡೆಯಲು: ಒಂದು ಇ-ಮೇಲ್‌ಗೆ 24 ಗಂಟೆಗೆ ಒಂದೇ ಅಂಕ-ತಪಾಸಣೆ OTP
      if (await cnt('SELECT COUNT(*) AS n FROM mv_otp_log WHERE email = ? AND ts > ?', email, t - 86400))
        return reply({ ok: false, error: 'ಈ ಇ-ಮೇಲ್‌ಗೆ ಕಳೆದ 24 ಗಂಟೆಯಲ್ಲಿ ಈಗಾಗಲೇ ಅಂಕ ತಪಾಸಣೆ OTP ಕಳುಹಿಸಲಾಗಿದೆ. ನಾಳೆ ಪ್ರಯತ್ನಿಸಿ', code: 'mv_daily_limit' }, 429, H);
    }

    const code = String(rnd(1000000)).padStart(6, '0'), oid = crypto.randomUUID();
    const hash = await sha256(env.OTP_SECRET + ':email:' + oid + ':' + code);
    const lg = await env.DB.prepare('INSERT INTO email_otp_log (day, email, ip, ts) VALUES (?, ?, ?, ?)').bind(day, email, ip, t).run();
    let mvLg = null;
    if (purpose === 'marksverify') mvLg = await env.DB.prepare('INSERT INTO mv_otp_log (email, ts) VALUES (?, ?)').bind(email, t).run();
    await env.DB.prepare('INSERT INTO email_otp (id, email, hash, exp) VALUES (?, ?, ?, ?)').bind(oid, email, hash, t + OTP_TTL).run();
    if (env.OTP_DRY_RUN === '1') return reply({ ok: true, oid, expires_in: OTP_TTL, dev_code: code }, 200, H);
    try { await sendOtpEmail(env, email, code); }
    catch (e) {
      const cleanup = [env.DB.prepare('DELETE FROM email_otp WHERE id = ?').bind(oid), env.DB.prepare('DELETE FROM email_otp_log WHERE id = ?').bind(lg.meta.last_row_id)];
      if (mvLg) cleanup.push(env.DB.prepare('DELETE FROM mv_otp_log WHERE id = ?').bind(mvLg.meta.last_row_id));
      await env.DB.batch(cleanup);
      console.error('email otp send failed', e.message);
      return reply({ ok: false, error: 'ಇ-ಮೇಲ್ OTP ಕಳುಹಿಸಲಾಗಲಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ', code: 'send_failed', detail: env.OTP_DEBUG === '1' ? e.message : undefined }, 502, H);
    }
    return reply({ ok: true, oid, expires_in: OTP_TTL }, 200, H);
  }

  if (path === '/api/email-otp/verify') {
    const oid = String(b.oid || ''), code = String(b.code || '').trim();
    if (!oid || !/^\d{6}$/.test(code)) return reply({ ok: false, error: '6 ಅಂಕಿಯ OTP ನಮೂದಿಸಿ', code: 'bad_code' }, 400, H);
    const row = await env.DB.prepare('SELECT email, hash, exp, tries, used FROM email_otp WHERE id = ?').bind(oid).first();
    if (!row || row.used || row.exp < t) return reply({ ok: false, error: 'OTP ಅವಧಿ ಮುಗಿದಿದೆ. ಹೊಸ OTP ಪಡೆಯಿರಿ', code: 'expired' }, 400, H);
    if (row.tries >= 3) return reply({ ok: false, error: 'ತುಂಬಾ ತಪ್ಪು ಪ್ರಯತ್ನಗಳು. ಹೊಸ OTP ಪಡೆಯಿರಿ', code: 'too_many' }, 429, H);
    await env.DB.prepare('UPDATE email_otp SET tries = tries + 1 WHERE id = ?').bind(oid).run();
    if (row.hash !== await sha256(env.OTP_SECRET + ':email:' + oid + ':' + code)) return reply({ ok: false, error: 'OTP ತಪ್ಪಾಗಿದೆ', code: 'wrong', left: 2 - row.tries }, 400, H);
    const done = await env.DB.prepare('UPDATE email_otp SET used = 1 WHERE id = ? AND used = 0').bind(oid).run();
    if (!done.meta.changes) return reply({ ok: false, error: 'OTP ಈಗಾಗಲೇ ಬಳಕೆಯಾಗಿದೆ', code: 'used' }, 400, H);
    const proof = await signToken(env, { e: row.email, exp: t + PROOF_TTL });
    return reply({ ok: true, email: row.email, proof }, 200, H);
  }

  return reply({ error: 'not found' }, 404, H);
}

// ======================= ಹಳೆ ವಿದ್ಯಾರ್ಥಿ ನೋಂದಣಿ — ಸಾರ್ವಜನಿಕ Submit (ಲಾಗಿನ್ ಇಲ್ಲದೆ, ಆದರೆ ಇ-ಮೇಲ್ OTP proof ಕಡ್ಡಾಯ) =======================
function alumniClean(v, max) { return String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').trim().slice(0, max || 200); }

async function alumniSubmitRoute(request, url, env, H) {
  if (request.method !== 'POST') return reply({ error: 'not found' }, 404, H);
  if (!env.OTP_SECRET) return reply({ ok: false, error: 'ಸೇವೆ ಸಿದ್ಧವಾಗಿಲ್ಲ', code: 'not_configured' }, 503, H);
  let b; try { b = await request.json(); } catch (e) { return reply({ ok: false, error: 'bad request' }, 400, H); }
  if (!b || typeof b !== 'object') return reply({ ok: false, error: 'bad request' }, 400, H);

  const email = alumniClean(b.email, 120).toLowerCase();
  if (!EMAIL_RE.test(email)) return reply({ ok: false, error: 'ಮಾನ್ಯ ಇ-ಮೇಲ್ ಇಲ್ಲ', code: 'bad_email' }, 400, H);
  const p = await readToken(env, b.proof);
  if (!p || (p.e || '').toLowerCase() !== email) return reply({ ok: false, error: 'ಇ-ಮೇಲ್ ಪರಿಶೀಲನೆ (OTP) ಮಾಡಿಲ್ಲ ಅಥವಾ ಅವಧಿ ಮುಗಿದಿದೆ. ಮತ್ತೆ ಇ-ಮೇಲ್ ಪರಿಶೀಲಿಸಿ', code: 'no_proof' }, 401, H);

  const mobile = String(b.mobile || '').replace(/\D/g, '').slice(-10);
  if (!MOBILE_RE.test(mobile)) return reply({ ok: false, error: 'ಮಾನ್ಯ ಮೊಬೈಲ್ ಸಂಖ್ಯೆ ಇಲ್ಲ', code: 'bad_mobile' }, 400, H);
  const whatsapp = String(b.whatsapp || '').replace(/\D/g, '').slice(-10) || mobile;

  const d = {
    name: alumniClean(b.name, 100), father: alumniClean(b.father, 100), mother: alumniClean(b.mother, 100),
    gender: alumniClean(b.gender, 20), dob: alumniClean(b.dob, 10), aadhar: alumniClean(b.aadhar, 20),
    sats: alumniClean(b.sats, 30), admyear: alumniClean(b.admyear, 10), admclass: alumniClean(b.admclass, 10), passyear: alumniClean(b.passyear, 10),
    address: alumniClean(b.address, 300), mobile, whatsapp, email,
    qualification: alumniClean(b.qualification, 100), college: alumniClean(b.college, 150), course: alumniClean(b.course, 100), gradyear: alumniClean(b.gradyear, 10),
    status: alumniClean(b.status, 40), designation: alumniClean(b.designation, 100), orgname: alumniClean(b.orgname, 150), worklocation: alumniClean(b.worklocation, 150),
    assoc: alumniClean(b.assoc, 100), event: alumniClean(b.event, 100), suggestion: alumniClean(b.suggestion, 500), place: alumniClean(b.place, 100),
  };
  const req = ['name', 'father', 'mother', 'gender', 'dob', 'admyear', 'admclass', 'passyear', 'address', 'status', 'assoc', 'event', 'place'];
  for (const k of req) if (!d[k]) return reply({ ok: false, error: 'ಅಗತ್ಯ ಮಾಹಿತಿ ಕಾಣೆಯಾಗಿದೆ: ' + k, code: 'missing_' + k }, 400, H);

  await alumniEnsure(env);
  const got = await getData(env, MAIN_ID);
  let base = 0;
  try { base = Number(JSON.parse(got.text).seq.alumni) || 0; } catch (e) {}
  const rec = Object.assign({ id: crypto.randomUUID(), submittedAt: istDay(), submittedTs: Date.now() }, d);
  // ಪ್ರತಿ ಅರ್ಜಿ ಪ್ರತ್ಯೇಕ ಸಾಲು; ಸಂಖ್ಯೆ ಒಂದೇ SQL ನಲ್ಲಿ ನಿಗದಿ (ಒಂದೇ ಕ್ಷಣದ ಅರ್ಜಿಗಳೂ ಅಳಿಸುವುದಿಲ್ಲ)
  const row = await env.DB.prepare(
    'INSERT INTO alumni_reg (n, id, body) SELECT MAX(COALESCE((SELECT MAX(n) FROM alumni_reg), 0), ?) + 1, ?, ? RETURNING n'
  ).bind(base, rec.id, JSON.stringify(rec)).first();
  // ಸಿಬ್ಬಂದಿ ಸಾಧನಗಳು ಹೊಸ ಅರ್ಜಿ ತರಿಸುವಂತೆ ಸಮಯ ಮುದ್ರೆ ಬದಲಿಸು
  await env.DB.prepare('UPDATE meta SET updated_at = ? WHERE id = ?').bind(new Date().toISOString(), MAIN_ID).run();
  return reply({ ok: true, appNo: String(row.n).padStart(4, '0') }, 200, H);
}

async function alumniEnsure(env) {
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS alumni_reg (n INTEGER PRIMARY KEY, id TEXT UNIQUE, body TEXT)').run();
}

async function withAlumni(env, text) {
  await alumniEnsure(env);
  const rows = (await env.DB.prepare('SELECT n, body FROM alumni_reg ORDER BY n').all()).results;
  if (!rows.length) return text;
  let obj; try { obj = JSON.parse(text); } catch (e) { return text; }
  if (!Array.isArray(obj.alumni)) obj.alumni = [];
  const have = new Set(obj.alumni.map(a => a && a.id));
  const dead = obj.deletedIds || {};
  for (const r of rows) {
    const rec = JSON.parse(r.body);
    if (!have.has(rec.id) && !dead['alumni:' + rec.id]) obj.alumni.push(Object.assign(rec, { appNo: String(r.n).padStart(4, '0') }));
  }
  if (!obj.seq) obj.seq = {};
  obj.seq.alumni = Math.max(Number(obj.seq.alumni) || 0, rows[rows.length - 1].n);
  return JSON.stringify(obj);
}

// ======================= ಸಾರ್ವಜನಿಕ (ಲಾಗಿನ್ ಇಲ್ಲದ) ಓದುವಿಕೆ — ಬೇಕಾದಷ್ಟು ಮಾಹಿತಿ ಮಾತ್ರ =======================
const MAIN_ID = 'mdrs_bc265';
const PUBLIC_CATS = ['downloads', 'notices', 'gallery', 'academics', 'facilities', 'about', 'students'];
const PUBLISHED = ['Approved', 'FDA Acknowledged', 'Acknowledged'];
const PUBLIC_IP_CAP = 300; // ಒಂದು IP ಗೆ ದಿನಕ್ಕೆ ಗರಿಷ್ಠ ಪರಿಶೀಲನೆ

const arr = (x) => Array.isArray(x) ? x : [];
const low = (x) => String(x == null ? '' : x).toLowerCase();
const digits = (x) => String(x || '').replace(/\D/g, '');
const norm = (x) => low(x).replace(/[^\p{L}\p{M}\p{N}]/gu, '');

function publicView(db) {
  return {
    _publicView: true,
    downloads: arr(db.downloads).filter(f => f && !f.deleted && PUBLIC_CATS.includes(f.category)),
    sitePageBlocks: arr(db.sitePageBlocks),
  };
}

async function isPublicBlob(env, id) {
  if (!id.startsWith(MAIN_ID + '_')) return false;
  const got = await getData(env, MAIN_ID);
  if (!got) return false;
  const ref = '"@@blob:' + id.slice(MAIN_ID.length + 1) + '"';
  return JSON.stringify(publicView(JSON.parse(got.text))).includes(ref);
}

function publicVerify(db, q) {
  const ql = low(q), n = norm(q);
  const eq = (v) => !!v && low(v) === ql;
  const certs = arr(db.importedCerts).filter(c => n && (norm(c.certNo) === n || norm(c.barcodeNo) === n)).slice(0, 1);
  const att = arr(db.attCerts).filter(c => c.status === 'Issued' && eq(c.certNo)).slice(0, 1);
  return {
    certPublicMode: db.certPublicMode || 'all',
    importedCerts: certs,
    attCerts: att,
    attTrainings: arr(db.attTrainings).filter(t => att.some(c => c.trainingId === t.id)),
    docIssueRegister: arr(db.docIssueRegister).filter(d => eq(d.docNo) || eq(d.satsNo) || eq(d.admissionNo)).slice(0, 1),
    stDocuments: arr(db.stDocuments).filter(d => eq(d.docNo) && d.status === 'Issued').slice(0, 1),
    progressCards: arr(db.progressCards).filter(d => eq(d.docNo)).slice(0, 1)
      .map(d => ({ docNo: d.docNo, studentName: d.studentName })),
    outward: arr(db.outward).filter(o => eq(o.applicationNo)).slice(0, 1)
      .map(o => ({ applicationNo: o.applicationNo, subject: o.subject, letterType: o.letterType, status: o.status, outwardNo: o.outwardNo, dispatchDate: o.dispatchDate, date: o.date })),
  };
}

function publicMarks(db, sats, dob, cls) {
  const s = arr(db.students).find(x => digits(x.satsNo) === sats && x.dob === dob && String(x.className) === cls);
  if (!s) return { students: [], marks: [], gradeLocks: {} };
  const student = {};
  for (const k of ['id', 'studentName', 'studentNameEn', 'fatherName', 'fatherNameEn', 'satsNo', 'dob', 'className']) student[k] = s[k];
  const marks = arr(db.marks)
    .filter(m => String(m.className) === cls && PUBLISHED.includes(m.status))
    .map(m => ({ className: m.className, subject: m.subject, examName: m.examName, maxMarks: m.maxMarks, status: m.status, entries: arr(m.entries).filter(e => e.studentId === s.id) }))
    .filter(m => m.entries.length);
  return { students: [student], marks, gradeLocks: db.gradeLocks || {} };
}

function publicTraining(db, q) {
  const key = (v) => low(v).replace(/\s+/g, '');
  const mob = digits(q).slice(-10);
  const hit = (x) => (!!x.hrmsId && key(x.hrmsId) === q) || (mob.length === 10 && digits(x.mobile).slice(-10) === mob);
  const attCerts = arr(db.attCerts).filter(hit);
  const attRegs = arr(db.attRegs).filter(hit);
  const regIds = new Set(attRegs.map(r => r.id));
  return { attCerts, attRegs, attMats: arr(db.attMats).filter(m => regIds.has(m.regId)), attTrainings: arr(db.attTrainings) };
}

// ======================= ಸಾರ್ವಜನಿಕ ಸಲ್ಲಿಕೆಗಳು (ಸಂಪರ್ಕ ಫಾರ್ಮ್, ತರಬೇತಿ ನೋಂದಣಿ, ಸಾಮಗ್ರಿ ಸ್ವೀಕೃತಿ) =======================
// ಪ್ರತಿ ಸಲ್ಲಿಕೆ ಪ್ರತ್ಯೇಕ ಸಾಲು; ಲಾಗಿನ್ ಆದ ಸಿಬ್ಬಂದಿ ಓದುವಾಗ ಮುಖ್ಯ ಡೇಟಾಗೆ ಸೇರುತ್ತದೆ
const WRITE_CAPS = { contact: 10, register: 150, material: 150 }; // ಒಂದು IP ಗೆ ದಿನಕ್ಕೆ
const CONTACT_DAILY_CAP = 100;
const FDA_NAME = 'Subrahmanya';

async function entriesEnsure(env) {
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS public_entries (n INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, ukey TEXT UNIQUE, body TEXT)').run();
}

async function withEntries(env, text) {
  await entriesEnsure(env);
  const rows = (await env.DB.prepare('SELECT kind, body FROM public_entries ORDER BY n').all()).results;
  if (!rows.length) return text;
  let obj; try { obj = JSON.parse(text); } catch (e) { return text; }
  const dead = obj.deletedIds || {}, have = {};
  for (const r of rows) {
    if (!Array.isArray(obj[r.kind])) obj[r.kind] = [];
    if (!have[r.kind]) have[r.kind] = new Set(obj[r.kind].map(x => x && x.id));
    const rec = JSON.parse(r.body);
    if (!have[r.kind].has(rec.id) && !dead[r.kind + ':' + rec.id]) { obj[r.kind].push(rec); have[r.kind].add(rec.id); }
  }
  return JSON.stringify(obj);
}

async function addEntry(env, kind, ukey, rec) {
  const r = await env.DB.prepare('INSERT OR IGNORE INTO public_entries (kind, ukey, body) VALUES (?, ?, ?)').bind(kind, ukey, JSON.stringify(rec)).run();
  return r.meta.changes ? r.meta.last_row_id : 0;
}

async function notifyFda(env, text) {
  const n = { id: 'pub' + crypto.randomUUID(), to: FDA_NAME, text, date: istDay(), ts: Date.now(), read: false };
  await addEntry(env, 'notifications', n.id, n);
}

const touchMain = (env) => env.DB.prepare('UPDATE meta SET updated_at = ? WHERE id = ?').bind(new Date().toISOString(), MAIN_ID).run();
const clean = (v, max) => alumniClean(v, max).replace(/[<>]/g, '');

async function hitCount(env, key, ip) {
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS public_hits (day TEXT, ip TEXT, n INTEGER, PRIMARY KEY (day, ip))').run();
  const row = await env.DB.prepare('INSERT INTO public_hits (day, ip, n) VALUES (?, ?, 1) ON CONFLICT(day, ip) DO UPDATE SET n = n + 1 RETURNING n').bind(istDay() + ':' + key, ip).first();
  return row.n;
}

async function submitRoute(request, url, env, H, path) {
  if (request.method !== 'POST') return reply({ error: 'not found' }, 404, H);
  const kind = path.slice('/api/submit/'.length);
  if (!Object.prototype.hasOwnProperty.call(WRITE_CAPS, kind)) return reply({ error: 'not found' }, 404, H);
  const fail = (error, code, status) => reply({ ok: false, error, code }, status || 400, H);
  const raw = await request.text();
  if (raw.length > 4500000) return fail('ಫೈಲ್ ತುಂಬಾ ದೊಡ್ಡದು (3 MB ಒಳಗೆ ಇರಬೇಕು)', 'too_large', 413);
  let b; try { b = JSON.parse(raw); } catch (e) { return fail('bad request'); }
  if (!b || typeof b !== 'object') return fail('bad request');
  const ip = request.headers.get('CF-Connecting-IP') || 'x';
  if (await hitCount(env, kind, ip) > WRITE_CAPS[kind]) return fail('ಇಂದಿನ ಸಲ್ಲಿಕೆ ಮಿತಿ ಮುಗಿದಿದೆ. ನಾಳೆ ಪ್ರಯತ್ನಿಸಿ', 'ip_limit', 429);
  const got = await getData(env, MAIN_ID);
  if (!got) return fail('ಸೇವೆ ಸಿದ್ಧವಾಗಿಲ್ಲ', 'not_ready', 503);
  const db = JSON.parse(await withEntries(env, got.text));
  const id = 'pub' + crypto.randomUUID().replace(/-/g, '');
  const today = istDay();

  if (kind === 'contact') {
    const name = clean(b.name, 100), email = clean(b.email, 120), msg = clean(b.msg, 1500);
    let fileData = null, fileName = null, fileType = null;
    if (b.fileData) {
      const m = /^data:(application\/pdf|image\/jpeg|image\/png);base64,[A-Za-z0-9+\/]+={0,2}$/.exec(String(b.fileData));
      if (!m) return fail('PDF ಅಥವಾ JPG/PNG ಫೈಲ್ ಮಾತ್ರ ಅನುಮತಿ', 'bad_file');
      fileData = String(b.fileData); fileType = m[1];
      fileName = clean(b.fileName, 120).replace(/["'&\\\/]/g, '_') || 'upload';
    }
    if (!name && !email && !msg && !fileData) return fail('ಸಂದೇಶ ಬರೆಯಿರಿ ಅಥವಾ ಫೈಲ್ ಲಗತ್ತಿಸಿ', 'empty');
    if (await hitCount(env, 'contact_all', '*') > CONTACT_DAILY_CAP) return fail('ಇಂದಿನ ಸಲ್ಲಿಕೆ ಮಿತಿ ಮುಗಿದಿದೆ', 'global_cap', 429);
    if (fileData) {
      await putData(env, MAIN_ID + '_' + id, JSON.stringify({ d: fileData }), new Date().toISOString());
      fileData = '@@blob:' + id;
    }
    const subject = (msg || (fileName ? 'Letter / application uploaded from website' : 'Website enquiry')) + (name ? ' — from ' + name : '') + (email ? ' (' + email + ')' : '');
    const rec = { id, receivedDate: today, sentFromOffice: 'ಸಾರ್ವಜನಿಕ ವಿಚಾರಣೆ (Public Enquiry - Website)', letterNo: '', letterDate: today, subject, attachments: fileName || '', fileData, fileName, fileType, status: 'Draft', createdBy: 'Website', createdAt: today, history: [{ status: 'Draft', by: 'Website', at: today }] };
    const n = await addEntry(env, 'inward', id, rec);
    const num = 'W-' + String(n).padStart(4, '0');
    rec.inwardNo = 'IN-' + num; rec.ackNo = 'ACK-' + num;
    await env.DB.prepare('UPDATE public_entries SET body = ? WHERE n = ?').bind(JSON.stringify(rec), n).run();
    await notifyFda(env, '📨 ವೆಬ್‌ಸೈಟ್ ಪತ್ರ/ವಿಚಾರಣೆ: ' + rec.inwardNo);
    await touchMain(env);
    return reply({ ok: true, ackNo: rec.ackNo }, 200, H);
  }

  if (kind === 'register') {
    const type = b.type === 'ಅತಿಥಿ' ? 'ಅತಿಥಿ' : 'ಖಾಯಂ';
    const o = { subject: clean(b.subject, 40), name: clean(b.name, 100), desig: clean(b.desig, 100), school: clean(b.school, 150), schoolCode: clean(b.schoolCode, 30), address: clean(b.address, 300), hrmsId: type === 'ಅತಿಥಿ' ? '' : clean(b.hrmsId, 30), type, mobile: digits(b.mobile) };
    if (!['ಕನ್ನಡ', 'ವಿಜ್ಞಾನ'].includes(o.subject) || !o.name || !o.school || !o.address) return fail('ಎಲ್ಲಾ * ಕ್ಷೇತ್ರಗಳನ್ನು ತುಂಬಿ', 'missing');
    if (o.mobile.length !== 10) return fail('ಮೊಬೈಲ್ ಸಂಖ್ಯೆ 10 ಅಂಕಿ ಇರಬೇಕು', 'bad_mobile');
    const dup = 'ಈ HRMS ID / ಮೊಬೈಲ್ ಸಂಖ್ಯೆ ಈಗಾಗಲೇ ' + o.subject + ' ವಿಷಯಕ್ಕೆ ನೋಂದಾಯಿತವಾಗಿದೆ';
    if (arr(db.attRegs).some(x => x.subject === o.subject && ((o.hrmsId && low(x.hrmsId) === low(o.hrmsId)) || digits(x.mobile) === o.mobile))) return fail(dup, 'duplicate', 409);
    const ukey = 'reg:' + o.subject + ':' + o.mobile;
    // ಈ ಹಿಂದೆ ಅಳಿಸಿದ ನೋಂದಣಿಯ ಹಳೆಯ ಸಾಲು ಮರುನೋಂದಣಿಯನ್ನು ತಡೆಯಬಾರದು
    const old = await env.DB.prepare('SELECT body FROM public_entries WHERE ukey = ?').bind(ukey).first();
    if (old && (db.deletedIds || {})['attRegs:' + JSON.parse(old.body).id]) await env.DB.prepare('DELETE FROM public_entries WHERE ukey = ?').bind(ukey).run();
    const rec = Object.assign({ id, at: today, ts: Date.now() }, o);
    if (!(await addEntry(env, 'attRegs', ukey, rec))) return fail(dup, 'duplicate', 409);
    await notifyFda(env, '📝 ತರಬೇತಿ ನೋಂದಣಿ: ' + o.name + ' (' + o.subject + ')');
    await touchMain(env);
    return reply({ ok: true, record: rec }, 200, H);
  }

  // material
  const mobile = digits(b.mobile).slice(-10);
  const reg = arr(db.attRegs).find(x => x.id === b.regId && mobile.length === 10 && digits(x.mobile).slice(-10) === mobile);
  if (!reg) return fail('ನೋಂದಣಿ ಕಂಡುಬಂದಿಲ್ಲ', 'no_reg', 404);
  const done = 'ಸಾಮಗ್ರಿ ಈಗಾಗಲೇ ಸ್ವೀಕರಿಸಲಾಗಿದೆ';
  if (arr(db.attMats).some(m => m.regId === reg.id)) return fail(done, 'duplicate', 409);
  const ist = new Date(Date.now() + 19800000).toISOString();
  const ts = ist.slice(8, 10) + '-' + ist.slice(5, 7) + '-' + ist.slice(0, 4) + ' ' + ist.slice(11, 19);
  const yes = (v) => Number(v) === 1 ? 1 : 0;
  const ukey = 'mat:' + reg.id;
  await env.DB.prepare('DELETE FROM public_entries WHERE ukey = ?').bind(ukey).run();
  const rec = { id, regId: reg.id, subject: reg.subject, hrmsId: reg.hrmsId, name: reg.name, desig: reg.desig || '', mobile: reg.mobile, pen: yes(b.pen), notebook: yes(b.notebook), xerox: yes(b.xerox), date: ts.slice(0, 10), signedAt: ts, signedBy: reg.name, ts: Date.now() };
  if (!(await addEntry(env, 'attMats', ukey, rec))) return fail(done, 'duplicate', 409);
  await notifyFda(env, '📦 ತರಬೇತಿ ನೋಂದಣಿ — ಸಾಮಗ್ರಿ ಸ್ವೀಕೃತಿ: ' + reg.name + ' (' + reg.subject + ')');
  await touchMain(env);
  return reply({ ok: true, record: rec }, 200, H);
}

async function publicRoute(request, url, env, H, path) {
  if (request.method !== 'POST') return reply({ error: 'not found' }, 404, H);
  let b; try { b = await request.json(); } catch (e) { return reply({ ok: false, error: 'bad request' }, 400, H); }
  if (!b || typeof b !== 'object') return reply({ ok: false, error: 'bad request' }, 400, H);

  await env.DB.prepare('CREATE TABLE IF NOT EXISTS public_hits (day TEXT, ip TEXT, n INTEGER, PRIMARY KEY (day, ip))').run();
  const ip = request.headers.get('CF-Connecting-IP') || 'x';
  const hits = await env.DB.prepare('INSERT INTO public_hits (day, ip, n) VALUES (?, ?, 1) ON CONFLICT(day, ip) DO UPDATE SET n = n + 1 RETURNING n').bind(istDay(), ip).first();
  if (hits.n > PUBLIC_IP_CAP) return reply({ ok: false, error: 'ಇಂದಿನ ಪರಿಶೀಲನೆ ಮಿತಿ ಮುಗಿದಿದೆ', code: 'ip_limit' }, 429, H);

  const got = await getData(env, MAIN_ID);
  if (!got) return reply({ ok: false, error: 'ಮಾಹಿತಿ ಇಲ್ಲ' }, 503, H);
  const db = JSON.parse(await withEntries(env, got.text));
  const q = String(b.q || '').trim().slice(0, 200);
  let data;
  if (path === '/api/public/verify' && q) data = publicVerify(db, q);
  else if (path === '/api/public/marks') {
    const sats = digits(b.sats), dob = String(b.dob || ''), cls = String(b.className || '');
    if (!sats || !dob || !cls) return reply({ ok: false, error: 'ಎಲ್ಲಾ ಮಾಹಿತಿ ನಮೂದಿಸಿ' }, 400, H);
    data = publicMarks(db, sats, dob, cls);
  } else if (path === '/api/public/training' && q.length >= 6) data = publicTraining(db, low(q).replace(/\s+/g, ''));
  else return reply({ ok: false, error: 'bad request' }, 400, H);
  return reply({ ok: true, data }, 200, H);
}


async function otpRoute(request, url, env, H, path) {
  if (!env.OTP_SECRET) return reply({ ok: false, error: 'OTP ಸೇವೆ ಸಿದ್ಧವಾಗಿಲ್ಲ', code: 'not_configured' }, 503, H);
  await otpEnsure(env);
  const t = nowS(), day = istDay();

  if (request.method === 'GET' && path === '/api/otp/captcha') {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM otp_captcha WHERE exp < ?').bind(t - 3600),
      env.DB.prepare('DELETE FROM otp_codes WHERE exp < ?').bind(t - 3600),
      env.DB.prepare('DELETE FROM otp_log WHERE day < ?').bind(new Date(Date.now() + 19800000 - 8 * 86400000).toISOString().slice(0, 10)),
    ]);
    const digits = Array.from({ length: 5 }, () => rnd(10)).join('');
    const cid = crypto.randomUUID();
    await env.DB.prepare('INSERT INTO otp_captcha (id, ans, exp) VALUES (?, ?, ?)').bind(cid, digits, t + CAPTCHA_TTL).run();
    return reply({ ok: true, cid, svg: captchaSvg(digits), expires_in: CAPTCHA_TTL }, 200, H);
  }

  if (request.method !== 'POST') return reply({ error: 'not found' }, 404, H);
  let b; try { b = await request.json(); } catch (e) { return reply({ ok: false, error: 'bad request' }, 400, H); }
  if (!b || typeof b !== 'object') return reply({ ok: false, error: 'bad request' }, 400, H);

  // ---------- OTP ಕಳುಹಿಸು ----------
  if (path === '/api/otp/send') {
    const purpose = String(b.purpose || ''), mobile = String(b.mobile || '').replace(/\D/g, '').slice(-10), ref = String(b.ref || '').slice(0, 120);
    if (!(purpose in OTP_LIMITS)) return reply({ ok: false, error: 'ಅಮಾನ್ಯ ಉದ್ದೇಶ', code: 'bad_purpose' }, 400, H);
    if (!MOBILE_RE.test(mobile)) return reply({ ok: false, error: 'ಮಾನ್ಯ 10 ಅಂಕಿಯ ಭಾರತೀಯ ಮೊಬೈಲ್ ಸಂಖ್ಯೆ ನಮೂದಿಸಿ', code: 'bad_mobile' }, 400, H);

    if (PUBLIC_PURPOSES.includes(purpose)) {
      const cid = String(b.cid || ''), cans = String(b.cans || '').trim();
      const row = cid ? await env.DB.prepare('SELECT ans, exp, used FROM otp_captcha WHERE id = ?').bind(cid).first() : null;
      if (row) await env.DB.prepare('UPDATE otp_captcha SET used = 1 WHERE id = ?').bind(cid).run(); // ಒಮ್ಮೆ ಮಾತ್ರ
      if (!row || row.used || row.exp < t || row.ans !== cans) return reply({ ok: false, error: 'ಕ್ಯಾಪ್ಚಾ ತಪ್ಪಾಗಿದೆ. ಹೊಸ ಚಿತ್ರ ನೋಡಿ ಮತ್ತೆ ನಮೂದಿಸಿ', code: 'bad_captcha' }, 400, H);
    } else {
      const s = await readToken(env, b.session);
      if (!s || s.m !== mobile) return reply({ ok: false, error: 'ಸೆಷನ್ ಮುಗಿದಿದೆ. ಮತ್ತೆ ಲಾಗಿನ್ ಆಗಿ', code: 'no_session' }, 401, H);
    }

    const ip = request.headers.get('CF-Connecting-IP') || 'x';
    const cnt = async (q, ...a) => ((await env.DB.prepare(q).bind(...a).first()) || {}).n || 0;
    if (await cnt('SELECT COUNT(*) AS n FROM otp_log WHERE mobile = ? AND purpose = ? AND ts > ?', mobile, purpose, t - COOLDOWN))
      return reply({ ok: false, error: 'ಸ್ವಲ್ಪ ಸಮಯ ಕಾಯಿರಿ (30 ಸೆಕೆಂಡ್) ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ', code: 'cooldown' }, 429, H);
    if (await cnt('SELECT COUNT(*) AS n FROM otp_log WHERE day = ? AND mobile = ? AND purpose = ?', day, mobile, purpose) >= OTP_LIMITS[purpose])
      return reply({ ok: false, error: purpose === 'verify_doc' ? 'ಈಗಾಗಲೇ ಈ ದಿನ ಗರಿಷ್ಠ ಮಿತಿ (2 OTP) ಬಳಸಿದ್ದೀರಿ. ನಾಳೆ ಪ್ರಯತ್ನಿಸಿ' : 'ಇಂದಿನ OTP ಮಿತಿ ಮುಗಿದಿದೆ. ನಾಳೆ ಪ್ರಯತ್ನಿಸಿ', code: 'daily_limit' }, 429, H);
    if (await cnt('SELECT COUNT(*) AS n FROM otp_log WHERE day = ? AND ip = ?', day, ip) >= Number(env.OTP_IP_CAP || 150))
      return reply({ ok: false, error: 'ಈ ನೆಟ್‌ವರ್ಕ್‌ನಿಂದ ಹೆಚ್ಚು ವಿನಂತಿಗಳು. ನಂತರ ಪ್ರಯತ್ನಿಸಿ', code: 'ip_limit' }, 429, H);
    if (await cnt('SELECT COUNT(*) AS n FROM otp_log WHERE day = ?', day) >= Number(env.OTP_DAILY_CAP || 400))
      return reply({ ok: false, error: 'ಇಂದಿನ ಒಟ್ಟು OTP ಮಿತಿ ಮುಗಿದಿದೆ', code: 'global_cap' }, 429, H);

    const code = String(rnd(1000000)).padStart(6, '0'), oid = crypto.randomUUID();
    const hash = await sha256(env.OTP_SECRET + ':' + oid + ':' + code);
    const lg = await env.DB.prepare('INSERT INTO otp_log (day, mobile, purpose, ip, ts) VALUES (?, ?, ?, ?, ?)').bind(day, mobile, purpose, ip, t).run();
    await env.DB.prepare('INSERT INTO otp_codes (id, mobile, purpose, ref, hash, exp) VALUES (?, ?, ?, ?, ?, ?)').bind(oid, mobile, purpose, ref, hash, t + OTP_TTL).run();
    if (env.OTP_DRY_RUN === '1') return reply({ ok: true, oid, expires_in: OTP_TTL, dev_code: code }, 200, H);
    try { await sendWhatsApp(env, mobile, code); }
    catch (e) {
      await env.DB.batch([env.DB.prepare('DELETE FROM otp_codes WHERE id = ?').bind(oid), env.DB.prepare('DELETE FROM otp_log WHERE id = ?').bind(lg.meta.last_row_id)]);
      console.error('otp send failed', e.message);
      return reply({ ok: false, error: 'WhatsApp OTP ಕಳುಹಿಸಲಾಗಲಿಲ್ಲ. ನಂತರ ಪ್ರಯತ್ನಿಸಿ', code: 'send_failed', detail: env.OTP_DEBUG === '1' ? e.message : undefined }, 502, H);
    }
    return reply({ ok: true, oid, expires_in: OTP_TTL }, 200, H);
  }

  // ---------- OTP ಪರಿಶೀಲಿಸು ----------
  if (path === '/api/otp/verify') {
    const oid = String(b.oid || ''), code = String(b.code || '').trim();
    if (!oid || !/^\d{6}$/.test(code)) return reply({ ok: false, error: '6 ಅಂಕಿಯ OTP ನಮೂದಿಸಿ', code: 'bad_code' }, 400, H);
    const row = await env.DB.prepare('SELECT mobile, purpose, ref, hash, exp, tries, used FROM otp_codes WHERE id = ?').bind(oid).first();
    if (!row || row.used || row.exp < t) return reply({ ok: false, error: 'OTP ಅವಧಿ ಮುಗಿದಿದೆ. ಹೊಸ OTP ಪಡೆಯಿರಿ', code: 'expired' }, 400, H);
    if (row.tries >= 3) return reply({ ok: false, error: 'ತುಂಬಾ ತಪ್ಪು ಪ್ರಯತ್ನಗಳು. ಹೊಸ OTP ಪಡೆಯಿರಿ', code: 'too_many' }, 429, H);
    await env.DB.prepare('UPDATE otp_codes SET tries = tries + 1 WHERE id = ?').bind(oid).run();
    if (row.hash !== await sha256(env.OTP_SECRET + ':' + oid + ':' + code)) return reply({ ok: false, error: 'OTP ತಪ್ಪಾಗಿದೆ', code: 'wrong', left: 2 - row.tries }, 400, H);
    const done = await env.DB.prepare('UPDATE otp_codes SET used = 1 WHERE id = ? AND used = 0').bind(oid).run();
    if (!done.meta.changes) return reply({ ok: false, error: 'OTP ಈಗಾಗಲೇ ಬಳಕೆಯಾಗಿದೆ', code: 'used' }, 400, H);
    const out = { ok: true, purpose: row.purpose, ref: row.ref, proof: await signToken(env, { o: oid, m: row.mobile, p: row.purpose, r: row.ref, exp: t + PROOF_TTL }) };
    if (row.purpose === 'login') out.session = await signToken(env, { m: row.mobile, exp: t + SESSION_TTL });
    return reply(out, 200, H);
  }

  // ---------- proof ಮಾನ್ಯವೇ ----------
  if (path === '/api/otp/proof') {
    const p = await readToken(env, b.proof);
    return reply({ ok: !!p, purpose: p && p.p, ref: p && p.r }, 200, H);
  }
  return reply({ error: 'not found' }, 404, H);
}

export default {
  async fetch(request, env) {
    const cors = corsInfo(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors.headers });
    if (cors.blocked) return reply({ error: 'origin not allowed' }, 403, cors.headers);

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const id = url.searchParams.get('id') || '';
    const H = cors.headers;

    try {
      if (path.startsWith('/api/session/')) return await sessionRoute(request, url, env, H, path);
      if (path.startsWith('/api/otp/')) return await otpRoute(request, url, env, H, path);
      if (path.startsWith('/api/email-otp/')) return await emailOtpRoute(request, url, env, H, path);
      if (path === '/api/alumni/submit') return await alumniSubmitRoute(request, url, env, H);
      if (path.startsWith('/api/submit/')) return await submitRoute(request, url, env, H, path);
      if (path.startsWith('/api/public/')) return await publicRoute(request, url, env, H, path);
      if (path.startsWith('/api/whatsapp/')) return await whatsappRoute(request, url, env, H, path);
      if (request.method === 'GET') {
        if (path === '/' || path === '/api/ping') return reply({ ok: true, store: 'cloudflare-d1', now: new Date().toISOString() }, 200, H);
        if (path === '/api/time') return reply({ now: new Date().toISOString() }, 200, H);

        if (path === '/api/meta') {
          if (!ID_RE.test(id)) return reply({ error: 'bad id' }, 400, H);
          const row = await env.DB.prepare('SELECT updated_at FROM meta WHERE id = ?').bind(id).first();
          return row ? reply({ id, updated_at: row.updated_at }, 200, H) : reply({ error: 'not found' }, 404, H);
        }

        if (path === '/api/data') {
          if (!ID_RE.test(id)) return reply({ error: 'bad id' }, 400, H);
          const authed = await isAuthed(request, url, env);
          // ಅವಧಿ ಮುಗಿದ/ತಪ್ಪು ಲಾಗಿನ್ ಟೋಕನ್: ಸ್ಪಷ್ಟವಾಗಿ 401
          if (!authed && request.headers.get('Authorization')) return reply({ error: 'session expired', code: 'no_session' }, 401, H);
          if (!authed && id !== MAIN_ID && !(await isPublicBlob(env, id))) return reply({ error: 'login required' }, 401, H);
          const got = await getData(env, id);
          if (!got) return reply({ error: 'not found' }, 404, H);
          let safeText;
          if (authed) safeText = redactPasswordsJSON(id === MAIN_ID ? await withEntries(env, await withAlumni(env, got.text)) : got.text);
          else if (id === MAIN_ID) safeText = JSON.stringify(publicView(JSON.parse(got.text)));
          else safeText = got.text;
          return new Response(safeText, { status: 200, headers: { ...H, 'Content-Type': 'application/json; charset=utf-8', 'X-Updated-At': got.updated_at } });
        }

        if (path === '/api/count') {
          const prefix = (url.searchParams.get('prefix') || '').replace(/[\\%_]/g, '\\$&');
          const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM meta WHERE id LIKE ? ESCAPE '\\'").bind(prefix + '%').first();
          return reply({ count: row ? row.n : 0 }, 200, H);
        }

        if (path === '/api/stats') {
          if (!isAdmin(request, url, env)) return reply({ error: 'admin token required' }, 401, H);
          const rows = await env.DB.prepare(
            'SELECT m.id AS id, m.updated_at AS updated_at, m.nparts AS nparts, ' +
            '(SELECT SUM(LENGTH(c.body)) FROM chunks c WHERE c.id = m.id) AS chars FROM meta m ORDER BY m.id'
          ).all();
          return reply({ rows: rows.results, total: rows.results.length }, 200, H);
        }
      }

      if (request.method === 'POST') {
        if (path === '/api/put' || path === '/api/import') {
          if (!ID_RE.test(id)) return reply({ error: 'bad id' }, 400, H);
          let updatedAt = new Date().toISOString();
          if (path === '/api/import') {
            if (!isAdmin(request, url, env)) return reply({ error: 'admin token required' }, 401, H);
            const given = url.searchParams.get('updated_at');
            if (given && /^\d{4}-\d{2}-\d{2}T/.test(given)) updatedAt = given;
          } else {
            // ಅನಾಮಧೇಯ ಸಂದರ್ಶಕ-ಎಣಿಕೆ (visitor counter) ದಾಖಲೆಗಳು ಮಾತ್ರ ಲಾಗಿನ್ ಇಲ್ಲದೆಯೂ ಬರೆಯಬಹುದು — ಇವು ಹಾನಿಕರವಲ್ಲದ, ಸಣ್ಣ ಎಣಿಕೆ ಮಾತ್ರ. ಉಳಿದೆಲ್ಲಾ id ಗಳಿಗೆ ಲಾಗಿನ್ ಅಗತ್ಯ.
            const isVisitorCounter = /_v[ud]_/.test(id);
            if (!isVisitorCounter && !(await isAuthed(request, url, env))) return reply({ error: 'login required' }, 401, H);
          }
          let text = await request.text();
          if (path === '/api/put' && /_v[ud]_/.test(id) && text.length > 300) return reply({ error: 'value too large' }, 413, H);
          if (text.length > MAX_CHARS) return reply({ error: 'value too large' }, 413, H);
          const first = text.trimStart()[0];
          if (first !== '{' && first !== '[') return reply({ error: 'body must be JSON' }, 400, H);
          // ಪಾಸ್‌ವರ್ಡ್ ಸುರಕ್ಷತೆ: ಈ ಸಾಮಾನ್ಯ full-DB sync ಮೂಲಕ ಯಾವುದೇ ಬಳಕೆದಾರರ ಪಾಸ್‌ವರ್ಡ್ ಎಂದಿಗೂ ಬದಲಾಗಬಾರದು/ಅಳಿಸಬಾರದು —
          // ಅದು ಕೇವಲ /api/session/change-password ಮತ್ತು /api/session/admin-reset-password ಮೂಲಕ ಮಾತ್ರ ಆಗಬೇಕು.
          // ಇಲ್ಲಿ ಹಳೆಯ (ಈಗಾಗಲೇ D1ನಲ್ಲಿ ಇರುವ) ನಿಜವಾದ ಪಾಸ್‌ವರ್ಡ್ ಅನ್ನೇ ಯಾವಾಗಲೂ ಉಳಿಸಿಕೊಳ್ಳುತ್ತೇವೆ, ಕ್ಲೈಂಟ್ ಏನು ಕಳುಹಿಸಿದರೂ ಸರಿ.
          if (path === '/api/put' && id === 'mdrs_bc265') {
            try {
              const incoming = JSON.parse(text);
              if (incoming && incoming.users && typeof incoming.users === 'object') {
                const old = await getData(env, id);
                let oldUsers = null;
                if (old) { try { const op = JSON.parse(old.text); oldUsers = op && op.users; } catch (e) {} }
                if (oldUsers) {
                  Object.keys(incoming.users).forEach(name => {
                    const oldRec = oldUsers[name];
                    if (oldRec && typeof oldRec.password === 'string' && oldRec.password) {
                      incoming.users[name] = Object.assign({}, incoming.users[name], { password: oldRec.password });
                    } else if (incoming.users[name] && incoming.users[name].password === '********') {
                      delete incoming.users[name].password;
                    }
                  });
                }
                // ಹೊಸದಾಗಿ ಬಂದ hash ಆಗದ ಪಾಸ್‌ವರ್ಡ್‌ಗಳನ್ನು ಸಂಗ್ರಹಿಸುವ ಮೊದಲು hash ಮಾಡಿ
                for (const name of Object.keys(incoming.users)) {
                  const u = incoming.users[name];
                  if (u && typeof u.password === 'string' && u.password && u.password !== '********' && !isHashedPw(u.password)) {
                    u.password = await hashPw(env, u.password);
                  }
                }
                text = JSON.stringify(incoming);
              }
            } catch (e) { /* if the blob isn't parseable JSON here, fall through and let the normal flow handle/reject it */ }
          }
          await putData(env, id, text, updatedAt);
          return reply({ ok: true, id, updated_at: updatedAt, chars: text.length }, 200, H);
        }

        if (path === '/api/delete') {
          if (!ID_RE.test(id)) return reply({ error: 'bad id' }, 400, H);
          if (!(await isAuthed(request, url, env))) return reply({ error: 'login required' }, 401, H);
          if (id === MAIN_ID) return reply({ error: 'main data cannot be deleted' }, 403, H);
          if (!isAdmin(request, url, env)) {
            const dtok = (request.headers.get('Authorization') || '').slice(7);
            const ds = await readToken(env, dtok);
            const resetters = (env.RESET_ADMINS || 'Subrahmanya,Nagaraj Heddarimane').split(',').map(x => x.trim());
            if (!ds || !resetters.includes(ds.n)) return reply({ error: 'FDA / ಪ್ರಾಂಶುಪಾಲರಿಗೆ ಮಾತ್ರ ಅನುಮತಿ', code: 'forbidden' }, 403, H);
          }
          await env.DB.batch([
            env.DB.prepare('DELETE FROM chunks WHERE id = ?').bind(id),
            env.DB.prepare('DELETE FROM meta WHERE id = ?').bind(id),
          ]);
          return reply({ ok: true }, 200, H);
        }
      }

      return reply({ error: 'not found' }, 404, H);
    } catch (e) {
      return reply({ error: String((e && e.message) || e) }, 500, H);
    }
  },
};