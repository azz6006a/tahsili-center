import { normalizeArabic, parseImport, generateForms, answerKey, grade, shuffle, cryptoRandom, LETTERS } from './lib.js';
import { extractPages, toImport, aiProvider, DEFAULT_MODEL, ALLOWED_MODELS } from './ai.js';

// ---------- أدوات عامة ----------
const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers } });
const fail = (msg, status = 400) => json({ error: msg }, status);

class HttpError extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}

const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const randomToken = (n = 32) => b64(crypto.getRandomValues(new Uint8Array(n))).replace(/[+/=]/g, '');

async function hashPassword(password, saltB64) {
  const salt = saltB64 ? Uint8Array.from(atob(saltB64), (c) => c.charCodeAt(0)) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, key, 256);
  return { hash: b64(bits), salt: b64(salt) };
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

function getCookie(req, name) {
  const m = (req.headers.get('cookie') || '').match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
  return m ? decodeURIComponent(m[1]) : null;
}

function sessionCookie(token, maxAge, req) {
  const secure = new URL(req.url).protocol === 'https:' ? '; Secure' : '';
  return `sid=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

async function currentUser(req, env) {
  const token = getCookie(req, 'sid');
  if (!token) return null;
  return env.DB.prepare(
    `SELECT u.id, u.username, u.display_name, u.role FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token = ? AND s.expires_at > datetime('now')`
  ).bind(token).first();
}

async function body(req) {
  try { return await req.json(); } catch { throw new HttpError(400, 'بيانات غير صالحة'); }
}

function validateCredentials(b) {
  const username = String(b.username || '').trim().toLowerCase();
  const display = String(b.display_name || '').trim();
  const password = String(b.password || '');
  if (!/^[a-z0-9_.-]{3,32}$/.test(username)) throw new HttpError(400, 'اسم المستخدم: 3 إلى 32 حرفاً إنجليزياً أو أرقاماً');
  if (!display) throw new HttpError(400, 'الاسم الظاهر مطلوب');
  if (password.length < 8) throw new HttpError(400, 'كلمة المرور 8 أحرف على الأقل');
  return { username, display, password };
}

async function createUser(env, { username, display, password }, role) {
  const exists = await env.DB.prepare('SELECT 1 FROM users WHERE username = ?').bind(username).first();
  if (exists) throw new HttpError(409, 'اسم المستخدم مستخدم مسبقاً');
  const { hash, salt } = await hashPassword(password);
  const r = await env.DB.prepare('INSERT INTO users (username, display_name, role, pw_hash, pw_salt) VALUES (?,?,?,?,?)')
    .bind(username, display, role, hash, salt).run();
  return r.meta.last_row_id;
}

async function startSession(env, req, userId) {
  const token = randomToken();
  await env.DB.prepare("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, datetime('now', '+30 days'))").bind(token, userId).run();
  return sessionCookie(token, 60 * 60 * 24 * 30, req);
}

async function logQ(env, questionId, userId, action, before, after) {
  return env.DB.prepare('INSERT INTO question_log (question_id, user_id, action, before_json, after_json) VALUES (?,?,?,?,?)')
    .bind(questionId, userId, action, before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null).run();
}

// ---------- الأسئلة ----------
async function loadQuestion(env, id) {
  const q = await env.DB.prepare('SELECT * FROM questions WHERE id = ?').bind(id).first();
  if (!q) throw new HttpError(404, 'السؤال غير موجود');
  const { results: options } = await env.DB.prepare('SELECT id, position, text FROM options WHERE question_id = ? ORDER BY position').bind(id).all();
  q.options = options;
  return q;
}

async function correctMap(env, ids) {
  const { results } = await env.DB.prepare(
    'SELECT id, final_answer_option_id FROM questions WHERE id IN (SELECT value FROM json_each(?))'
  ).bind(JSON.stringify(ids)).all();
  const map = {};
  for (const r of results) map[r.id] = r.final_answer_option_id;
  return map;
}

// يجلب الأسئلة والخيارات لقائمة معرفات (لعرض نموذج اختبار)
async function questionsWithOptions(env, ids) {
  const idsJson = JSON.stringify(ids);
  const [{ results: qs }, { results: opts }] = await env.DB.batch([
    env.DB.prepare('SELECT id, code, text, subject, image_key FROM questions WHERE id IN (SELECT value FROM json_each(?))').bind(idsJson),
    env.DB.prepare('SELECT id, question_id, text FROM options WHERE question_id IN (SELECT value FROM json_each(?))').bind(idsJson),
  ]);
  const qMap = {};
  for (const q of qs) qMap[q.id] = q;
  const oMap = {};
  for (const o of opts) oMap[o.id] = o;
  return { qMap, oMap };
}

function renderForm(layout, qMap, oMap, correct) {
  return layout.map((item, i) => {
    const q = qMap[item.q] || { text: '(سؤال محذوف)' };
    const out = {
      n: i + 1,
      id: item.q,
      code: q.code,
      text: q.text,
      subject: q.subject,
      image: q.image_key ? `/files/img/${q.image_key}` : null,
      options: item.o.map((oid, j) => ({ id: oid, letter: LETTERS[j], text: oMap[oid] ? oMap[oid].text : '' })),
    };
    if (correct) {
      out.correct = correct[item.q];
      const idx = item.o.indexOf(correct[item.q]);
      out.correctLetter = idx >= 0 ? LETTERS[idx] : null;
    }
    return out;
  });
}

// ---------- الموجّه ----------
const routes = [];
const on = (method, pattern, role, handler) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, role, handler });
};

// --- المصادقة ---
on('GET', '/api/me', null, async ({ env, user }) => {
  const { c } = await env.DB.prepare('SELECT COUNT(*) AS c FROM users').first();
  return json({ user, needsSetup: c === 0 });
});

on('POST', '/api/setup', null, async ({ req, env }) => {
  const { c } = await env.DB.prepare('SELECT COUNT(*) AS c FROM users').first();
  if (c > 0) return fail('تم إعداد المدير مسبقاً', 403);
  const id = await createUser(env, validateCredentials(await body(req)), 'admin');
  await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('invite_code', ?)").bind(randomToken(6).slice(0, 8)).run();
  return json({ ok: true }, 200, { 'set-cookie': await startSession(env, req, id) });
});

on('POST', '/api/login', null, async ({ req, env }) => {
  const b = await body(req);
  const u = await env.DB.prepare('SELECT * FROM users WHERE username = ?').bind(String(b.username || '').trim().toLowerCase()).first();
  if (!u) return fail('اسم المستخدم أو كلمة المرور غير صحيحة', 401);
  const { hash } = await hashPassword(String(b.password || ''), u.pw_salt);
  if (!timingSafeEqual(hash, u.pw_hash)) return fail('اسم المستخدم أو كلمة المرور غير صحيحة', 401);
  return json({ ok: true }, 200, { 'set-cookie': await startSession(env, req, u.id) });
});

on('POST', '/api/logout', null, async ({ req, env }) => {
  const token = getCookie(req, 'sid');
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
  return json({ ok: true }, 200, { 'set-cookie': sessionCookie('', 0, req) });
});

on('POST', '/api/register', null, async ({ req, env }) => {
  const b = await body(req);
  const inv = await env.DB.prepare("SELECT value FROM settings WHERE key = 'invite_code'").first();
  if (!inv || !inv.value || String(b.invite_code || '').trim() !== inv.value) return fail('رمز الدعوة غير صحيح', 403);
  const id = await createUser(env, validateCredentials(b), 'student');
  return json({ ok: true }, 200, { 'set-cookie': await startSession(env, req, id) });
});

// --- الإدارة: الإعدادات والمستخدمون ---
on('GET', '/api/admin/settings', 'admin', async ({ env }) => {
  const inv = await env.DB.prepare("SELECT value FROM settings WHERE key = 'invite_code'").first();
  const { results: users } = await env.DB.prepare('SELECT id, username, display_name, role, created_at FROM users ORDER BY id').all();
  const model = await env.DB.prepare("SELECT value FROM settings WHERE key = 'ai_model'").first();
  let contrib = await env.DB.prepare("SELECT value FROM settings WHERE key = 'contrib_code'").first();
  if (!contrib) {
    contrib = { value: randomToken(6).slice(0, 8) };
    await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('contrib_code', ?)").bind(contrib.value).run();
  }
  return json({ contrib_code: contrib.value, invite_code: inv ? inv.value : '', users, ai_model: model ? model.value : DEFAULT_MODEL, ai_models: ALLOWED_MODELS, ai_ready: !!aiProvider(env), ai_provider: aiProvider(env) });
});

on('POST', '/api/admin/settings/contrib', 'admin', async ({ env }) => {
  const code = randomToken(6).slice(0, 8);
  await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('contrib_code', ?)").bind(code).run();
  return json({ contrib_code: code });
});

// مساهمة أسئلة من أي شخص يملك رمز المساهمة (بلا حساب). لا يُعتمد شيء تلقائياً؛ كل الأسئلة تنتظر مراجعة المدير.
on('POST', '/api/contribute', null, async ({ req, env }) => {
  const b = await body(req);
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'contrib_code'").first();
  if (!row || !b.code || !timingSafeEqual(String(b.code).trim(), row.value)) return fail('رمز المساهمة غير صحيح', 403);
  const name = String(b.name || '').trim().slice(0, 60);
  if (!name) return fail('اكتب اسمك');
  const source = String(b.source || '').trim().slice(0, 120) || null;
  const { questions, errors } = parseImport({ questions: Array.isArray(b.questions) ? b.questions : [] });
  if (!questions.length) return fail('لا توجد أسئلة صالحة في النص');
  if (questions.length > 10) return fail('أرسل 10 أسئلة كحد أقصى في الطلب الواحد');
  for (const q of questions) {
    q.text = q.text.slice(0, 2000);
    q.options = q.options.slice(0, 6).map((o) => o.slice(0, 500));
    q.originalText = null; q.similarTo = null;
  }
  await importQuestions(env, null, null, questions, { contributor: name, source });
  return json({ imported: questions.length, errors });
});

on('PUT', '/api/admin/settings/ai-model', 'admin', async ({ req, env }) => {
  const { model } = await body(req);
  if (!ALLOWED_MODELS.includes(model)) return fail('نموذج غير مسموح');
  await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('ai_model', ?)").bind(model).run();
  return json({ ai_model: model });
});

on('POST', '/api/admin/settings/invite', 'admin', async ({ env }) => {
  const code = randomToken(6).slice(0, 8);
  await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('invite_code', ?)").bind(code).run();
  return json({ invite_code: code });
});

on('DELETE', '/api/admin/users/:id', 'admin', async ({ env, params, user }) => {
  if (Number(params.id) === user.id) return fail('لا يمكنك حذف حسابك');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM attempts WHERE user_id = ?').bind(params.id),
    env.DB.prepare("DELETE FROM users WHERE id = ? AND role = 'student'").bind(params.id),
  ]);
  return json({ ok: true });
});

// --- لوحة التحكم ---
on('GET', '/api/admin/stats', 'admin', async ({ env }) => {
  const [files, statuses, tests, recent, students] = await env.DB.batch([
    env.DB.prepare('SELECT COUNT(*) AS c, COALESCE(SUM(size),0) AS bytes FROM files'),
    env.DB.prepare('SELECT status, COUNT(*) AS c FROM questions GROUP BY status'),
    env.DB.prepare('SELECT COUNT(*) AS c FROM tests'),
    env.DB.prepare("SELECT q.action, q.at, u.display_name AS who, qs.code FROM question_log q LEFT JOIN users u ON u.id = q.user_id LEFT JOIN questions qs ON qs.id = q.question_id ORDER BY q.id DESC LIMIT 10"),
    env.DB.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'student'"),
  ]);
  const byStatus = {};
  let total = 0;
  for (const r of statuses.results) { byStatus[r.status] = r.c; total += r.c; }
  return json({
    files: files.results[0].c,
    storageBytes: files.results[0].bytes,
    questions: total,
    byStatus,
    tests: tests.results[0].c,
    students: students.results[0].c,
    recent: recent.results,
  });
});

// --- الملفات ---
on('GET', '/api/admin/files', 'admin', async ({ env }) => {
  const { results } = await env.DB.prepare(
    'SELECT f.*, (SELECT COUNT(*) FROM questions q WHERE q.file_id = f.id) AS question_count FROM files f ORDER BY f.id DESC'
  ).all();
  return json(results);
});

on('POST', '/api/admin/files', 'admin', async ({ req, env, user }) => {
  const form = await req.formData();
  const file = form.get('file');
  if (!file || typeof file === 'string') return fail('لم يتم إرسال ملف');
  const okType = /pdf|wordprocessingml|msword/.test(file.type) || /\.(pdf|docx?)$/i.test(file.name);
  if (!okType) return fail('الملف يجب أن يكون PDF أو Word');
  if (file.size > 25 * 1024 * 1024) return fail('الحد الأقصى لحجم الملف 25 ميجابايت');
  const key = `file-${crypto.randomUUID()}`;
  await env.FILES.put(key, file.stream(), { metadata: { name: file.name, type: file.type } });
  const pages = Number(form.get('pages')) || null;
  const r = await env.DB.prepare('INSERT INTO files (name, mime, size, pages, storage_key, uploaded_by) VALUES (?,?,?,?,?,?)')
    .bind(file.name, file.type || 'application/octet-stream', file.size, pages, key, user.id).run();
  return json({ id: r.meta.last_row_id });
});

on('DELETE', '/api/admin/files/:id', 'admin', async ({ env, params }) => {
  const f = await env.DB.prepare('SELECT * FROM files WHERE id = ?').bind(params.id).first();
  if (!f) return fail('الملف غير موجود', 404);
  const { c } = await env.DB.prepare('SELECT COUNT(*) AS c FROM questions WHERE file_id = ?').bind(params.id).first();
  if (c > 0) return fail('لا يمكن حذف ملف مرتبط بأسئلة؛ الملفات الأصلية محفوظة كمصدر');
  await env.FILES.delete(f.storage_key);
  await env.DB.prepare('DELETE FROM files WHERE id = ?').bind(params.id).run();
  return json({ ok: true });
});

async function importQuestions(env, userId, fileId, questions, extra = {}) {
  const stmts = [];
  for (const q of questions) {
    const norm = normalizeArabic(q.text);
    stmts.push(env.DB.prepare(
      `INSERT INTO questions (code, file_id, page, subject, topic, difficulty, text, original_text, norm_text, evidence, reference, confidence, status, issue, duplicate_of)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,
         CASE WHEN (SELECT MIN(id) FROM questions WHERE norm_text = ?) IS NOT NULL THEN 'duplicate' ELSE ? END,
         CASE WHEN (SELECT MIN(id) FROM questions WHERE norm_text = ?) IS NOT NULL THEN TRIM(COALESCE(?, '') || ' مطابق تماماً لسؤال سابق', ' ') ELSE ? END,
         COALESCE((SELECT MIN(id) FROM questions WHERE norm_text = ?), (SELECT id FROM questions WHERE id = ?)))`
    ).bind('tmp-' + crypto.randomUUID(), fileId, q.page, q.subject, q.topic, q.difficulty, q.text, q.originalText, norm, q.evidence, q.reference, q.confidence,
      norm, q.status, norm, q.issue, q.issue, norm, q.similarTo ?? -1));
    if (q.options.length) {
      const values = q.options.map(() => '((SELECT MAX(id) FROM questions), ?, ?)').join(',');
      stmts.push(env.DB.prepare(`INSERT INTO options (question_id, position, text) VALUES ${values}`).bind(...q.options.flatMap((t, i) => [i, t])));
    }
    const final = q.status === 'eligible' ? q.verifiedIndex : null;
    stmts.push(env.DB.prepare(
      `UPDATE questions SET code = 'Q' || printf('%05d', id),
         source_answer_option_id = (SELECT id FROM options WHERE question_id = questions.id AND position = ?),
         verified_answer_option_id = (SELECT id FROM options WHERE question_id = questions.id AND position = ?),
         final_answer_option_id = (SELECT id FROM options WHERE question_id = questions.id AND position = ?)
       WHERE id = (SELECT MAX(id) FROM questions)`
    ).bind(q.sourceIndex ?? -1, q.verifiedIndex ?? -1, final ?? -1));
    stmts.push(env.DB.prepare(
      "INSERT INTO question_log (question_id, user_id, action, after_json) VALUES ((SELECT MAX(id) FROM questions), ?, 'import', ?)"
    ).bind(userId, JSON.stringify({ file_id: fileId, page: q.page, ...extra })));
  }
  if (fileId) stmts.push(env.DB.prepare("UPDATE files SET status = 'extracted' WHERE id = ?").bind(fileId));
  if (stmts.length) await env.DB.batch(stmts);
}

// استيراد دفعة أسئلة مستخرجة (حتى 10 أسئلة في الطلب لاحترام حدود الخطة المجانية)
on('POST', '/api/admin/files/:id/import', 'admin', async ({ req, env, params, user }) => {
  const fileId = params.id === '0' ? null : Number(params.id);
  if (fileId) {
    const f = await env.DB.prepare('SELECT id FROM files WHERE id = ?').bind(fileId).first();
    if (!f) return fail('الملف غير موجود', 404);
  }
  const { questions, errors } = parseImport(await body(req));
  if (questions.length > 10) return fail('أرسل 10 أسئلة كحد أقصى في الطلب الواحد');
  await importQuestions(env, user.id, fileId, questions);
  return json({ imported: questions.length, errors });
});


// المعالجة التلقائية: يرسل المتصفح صور صفحات (حتى 4)، ويعيد الخادم الأسئلة المستخرجة بعد التحقق وإعادة الصياغة.
// لا يُحفظ شيء هنا؛ المتصفح يقارنها بالبنك ثم يستوردها عبر /import.
on('POST', '/api/admin/files/:id/ai-extract', 'admin', async ({ req, env, params }) => {
  const f = await env.DB.prepare('SELECT id, pages FROM files WHERE id = ?').bind(params.id).first();
  if (!f) return fail('الملف غير موجود', 404);
  const b = await body(req);
  const pages = Array.isArray(b.pages) ? b.pages : [];
  if (!pages.length || pages.length > 4) return fail('أرسل من 1 إلى 4 صفحات');
  for (const p of pages) {
    if (!Number.isInteger(p.page) || typeof p.data !== 'string' || p.data.length > 3_000_000) return fail('صورة صفحة غير صالحة');
  }
  const setting = await env.DB.prepare("SELECT value FROM settings WHERE key = 'ai_model'").first();
  const model = setting && ALLOWED_MODELS.includes(setting.value) ? setting.value : DEFAULT_MODEL;
  let out;
  try {
    out = await extractPages(env, pages, model);
  } catch (e) {
    console.error(e);
    return fail('تعذرت المعالجة: ' + (e.message || 'خطأ في خدمة الذكاء الاصطناعي'), 502);
  }
  const valid = new Set(pages.map((p) => p.page));
  const questions = out.questions.map(toImport).map((q) => ({ ...q, page: valid.has(q.page) ? q.page : pages[0].page }));
  const next = Math.max(...pages.map((p) => p.page)) + 1;
  await env.DB.prepare('UPDATE files SET ai_next_page = MAX(ai_next_page, ?), ai_tokens_in = ai_tokens_in + ?, ai_tokens_out = ai_tokens_out + ? WHERE id = ?')
    .bind(next, out.usage?.input_tokens || 0, out.usage?.output_tokens || 0, f.id).run();
  return json({ questions, next_page: next, usage: out.usage, model: out.model });
});

on('POST', '/api/admin/files/:id/ai-reset', 'admin', async ({ env, params }) => {
  await env.DB.prepare('UPDATE files SET ai_next_page = 1 WHERE id = ?').bind(params.id).run();
  return json({ ok: true });
});

// ذاكرة الأسئلة: نصوص كل أسئلة البنك (عدا المرفوضة) لمقارنة التشابه في المتصفح
on('GET', '/api/admin/questions/index', 'admin', async ({ env }) => {
  const { results } = await env.DB.prepare("SELECT id, code, text FROM questions WHERE status NOT IN ('rejected') ORDER BY id").all();
  return json(results);
});

// معرفات الأسئلة المفتوحة (لم تُعتمد ولم تُرفض) لوضع المراجعة السريعة
on('GET', '/api/admin/questions/open-ids', 'admin', async ({ env, url }) => {
  const fid = url.searchParams.get('file_id');
  const { results } = await env.DB.prepare(
    `SELECT id FROM questions WHERE status IN ('pending','eligible','needs_review') ${fid ? 'AND file_id = ?' : ''} ORDER BY id`
  ).bind(...(fid ? [fid] : [])).all();
  return json(results.map((r) => r.id));
});

// --- الأسئلة ---
on('GET', '/api/admin/questions', 'admin', async ({ env, url }) => {
  const p = url.searchParams;
  const where = [];
  const args = [];
  if (p.get('status')) { where.push('q.status = ?'); args.push(p.get('status')); }
  if (p.get('subject')) { where.push('q.subject = ?'); args.push(p.get('subject')); }
  if (p.get('file_id')) { where.push('q.file_id = ?'); args.push(p.get('file_id')); }
  if (p.get('q')) { where.push('(q.norm_text LIKE ? OR q.code = ?)'); args.push('%' + normalizeArabic(p.get('q')) + '%', p.get('q').trim().toUpperCase()); }
  const limit = Math.min(Number(p.get('limit')) || 50, 200);
  const offset = Math.max(Number(p.get('offset')) || 0, 0);
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const [{ results }, { results: cnt }] = await env.DB.batch([
    env.DB.prepare(
      `SELECT q.id, q.code, q.page, q.subject, q.topic, q.text, q.status, q.issue, q.image_key, q.final_answer_option_id, f.name AS file_name
       FROM questions q LEFT JOIN files f ON f.id = q.file_id ${w} ORDER BY q.id LIMIT ? OFFSET ?`
    ).bind(...args, limit, offset),
    env.DB.prepare(`SELECT COUNT(*) AS c FROM questions q ${w}`).bind(...args),
  ]);
  const { results: subjects } = await env.DB.prepare('SELECT DISTINCT subject FROM questions WHERE subject IS NOT NULL ORDER BY subject').all();
  return json({ items: results, total: cnt[0].c, subjects: subjects.map((s) => s.subject) });
});

on('GET', '/api/admin/questions/:id', 'admin', async ({ env, params }) => {
  const q = await loadQuestion(env, params.id);
  const [{ results: log }, { results: dups }, file] = await env.DB.batch([
    env.DB.prepare('SELECT l.action, l.at, l.before_json, l.after_json, u.display_name AS who FROM question_log l LEFT JOIN users u ON u.id = l.user_id WHERE question_id = ? ORDER BY l.id DESC').bind(q.id),
    env.DB.prepare('SELECT id, code, text, status, page FROM questions WHERE norm_text = ? AND id != ?').bind(q.norm_text, q.id),
    env.DB.prepare('SELECT id, name, mime FROM files WHERE id = ?').bind(q.file_id),
  ]);
  q.log = log;
  q.duplicates = dups;
  q.file = file.results[0] || null;
  return json(q);
});

async function saveQuestion(env, user, id, b) {
  const text = String(b.text || '').trim();
  if (!text) throw new HttpError(400, 'نص السؤال مطلوب');
  const options = (b.options || []).map((o) => ({ id: o.id ? Number(o.id) : null, text: String(o.text || '').trim() }));
  if (options.length < 2) throw new HttpError(400, 'يجب أن يكون للسؤال خياران على الأقل');
  if (options.some((o) => !o.text)) throw new HttpError(400, 'لا يُسمح بخيار فارغ؛ احذفه أو اكتبه');
  const before = id ? await loadQuestion(env, id) : null;
  const norm = normalizeArabic(text);
  const fields = [text, norm, b.subject || null, b.topic || null, b.difficulty || null, b.evidence || null, b.reference || null, b.issue || null];
  let qid = id;
  if (!id) {
    const r = await env.DB.prepare(
      "INSERT INTO questions (code, text, norm_text, subject, topic, difficulty, evidence, reference, issue, status) VALUES (?,?,?,?,?,?,?,?,?, 'pending')"
    ).bind('tmp-' + crypto.randomUUID(), ...fields).run();
    qid = r.meta.last_row_id;
    await env.DB.prepare("UPDATE questions SET code = 'Q' || printf('%05d', id) WHERE id = ?").bind(qid).run();
  } else {
    await env.DB.prepare(
      "UPDATE questions SET text=?, norm_text=?, subject=?, topic=?, difficulty=?, evidence=?, reference=?, issue=?, updated_at=datetime('now') WHERE id = ?"
    ).bind(...fields, id).run();
  }
  // الخيارات: نحافظ على المعرّف الثابت للخيارات الموجودة
  const keep = options.filter((o) => o.id).map((o) => o.id);
  const stmts = [env.DB.prepare('DELETE FROM options WHERE question_id = ? AND id NOT IN (SELECT value FROM json_each(?))').bind(qid, JSON.stringify(keep))];
  options.forEach((o, i) => {
    if (o.id) stmts.push(env.DB.prepare('UPDATE options SET text = ?, position = ? WHERE id = ? AND question_id = ?').bind(o.text, i, o.id, qid));
    else stmts.push(env.DB.prepare('INSERT INTO options (question_id, position, text) VALUES (?,?,?)').bind(qid, i, o.text));
  });
  await env.DB.batch(stmts);
  // الإجابة النهائية: بمعرف الخيار أو بموقعه للخيارات الجديدة
  const after = await loadQuestion(env, qid);
  let finalId = null;
  if (b.final_answer_option_id) finalId = after.options.find((o) => o.id === Number(b.final_answer_option_id))?.id ?? null;
  else if (b.final_answer_index !== undefined && b.final_answer_index !== null) finalId = after.options[Number(b.final_answer_index)]?.id ?? null;
  // أي تعديل على سؤال معتمد يعيده للمراجعة
  const status = before && before.status === 'approved' ? 'pending' : (before ? before.status : 'pending');
  await env.DB.prepare('UPDATE questions SET final_answer_option_id = ?, status = ? WHERE id = ?').bind(finalId, status, qid).run();
  const saved = await loadQuestion(env, qid);
  await logQ(env, qid, user.id, id ? 'edit' : 'create', before && strip(before), strip(saved));
  return saved;
}

const strip = (q) => ({ text: q.text, subject: q.subject, topic: q.topic, status: q.status, final: q.final_answer_option_id, options: q.options.map((o) => [o.id, o.text]) });

on('POST', '/api/admin/questions', 'admin', async ({ req, env, user }) => json(await saveQuestion(env, user, null, await body(req))));
on('PUT', '/api/admin/questions/:id', 'admin', async ({ req, env, user, params }) => json(await saveQuestion(env, user, Number(params.id), await body(req))));

async function setStatus(env, user, id, status, note) {
  const q = await loadQuestion(env, id);
  if (status === 'approved') {
    if (!q.final_answer_option_id) throw new HttpError(400, 'حدد الإجابة النهائية قبل الاعتماد');
    if (q.options.length < 2 || q.options.some((o) => !o.text)) throw new HttpError(400, 'أكمل الخيارات قبل الاعتماد');
  }
  await env.DB.prepare("UPDATE questions SET status = ?, reviewed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?").bind(status, id).run();
  await logQ(env, id, user.id, status, { status: q.status }, { status, note: note || null });
}

on('POST', '/api/admin/questions/:id/status', 'admin', async ({ req, env, user, params }) => {
  const b = await body(req);
  if (!['approved', 'rejected', 'needs_review', 'pending'].includes(b.status)) return fail('حالة غير صالحة');
  await setStatus(env, user, Number(params.id), b.status, b.note);
  return json(await loadQuestion(env, params.id));
});

// تحديد الإجابة النهائية فقط (للمراجعة السريعة) ثم الاعتماد اختيارياً
on('POST', '/api/admin/questions/:id/quick', 'admin', async ({ req, env, user, params }) => {
  const b = await body(req);
  const q = await loadQuestion(env, Number(params.id));
  const opt = q.options.find((o) => o.id === Number(b.option_id));
  if (!opt) return fail('اختر إجابة من خيارات السؤال');
  if (opt.id !== q.final_answer_option_id) {
    await env.DB.prepare("UPDATE questions SET final_answer_option_id = ?, updated_at = datetime('now') WHERE id = ?").bind(opt.id, q.id).run();
    await logQ(env, q.id, user.id, 'edit', { final: q.final_answer_option_id }, { final: opt.id });
  }
  if (b.approve) await setStatus(env, user, q.id, 'approved', 'مراجعة سريعة');
  return json(await loadQuestion(env, q.id));
});

// اعتماد جماعي للأسئلة المؤهلة (التي اجتازت كل شروط الاعتماد الآلي)
on('POST', '/api/admin/questions/approve-eligible', 'admin', async ({ env, user }) => {
  const r = await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO question_log (question_id, user_id, action, before_json, after_json) SELECT id, ?, 'approved', '{\"status\":\"eligible\"}', '{\"status\":\"approved\",\"note\":\"اعتماد جماعي للمؤهل\"}' FROM questions WHERE status = 'eligible' AND final_answer_option_id IS NOT NULL"
    ).bind(user.id),
    env.DB.prepare("UPDATE questions SET status = 'approved', reviewed_at = datetime('now') WHERE status = 'eligible' AND final_answer_option_id IS NOT NULL"),
  ]);
  return json({ approved: r[1].meta.changes });
});

on('DELETE', '/api/admin/questions/:id', 'admin', async ({ env, params }) => {
  const q = await loadQuestion(env, params.id);
  const used = await env.DB.prepare("SELECT 1 FROM test_forms WHERE EXISTS (SELECT 1 FROM json_each(layout_json) j WHERE json_extract(j.value, '$.q') = ?) LIMIT 1").bind(q.id).first();
  if (used) return fail('السؤال مستخدم في اختبار؛ ارفضه بدلاً من حذفه');
  await env.DB.batch([
    env.DB.prepare('UPDATE questions SET duplicate_of = NULL WHERE duplicate_of = ?').bind(q.id),
    env.DB.prepare('DELETE FROM questions WHERE id = ?').bind(q.id),
  ]);
  if (q.image_key) await env.FILES.delete(q.image_key);
  return json({ ok: true });
});

// صورة السؤال (مقتطعة من صفحة الملف في المتصفح)
on('PUT', '/api/admin/questions/:id/image', 'admin', async ({ req, env, user, params }) => {
  const q = await loadQuestion(env, params.id);
  const type = req.headers.get('content-type') || '';
  if (!/^image\/(jpeg|png|webp)$/.test(type)) return fail('الصورة يجب أن تكون JPEG أو PNG');
  const buf = await req.arrayBuffer();
  if (buf.byteLength > 3 * 1024 * 1024) return fail('حجم الصورة كبير');
  const key = `img-${crypto.randomUUID()}`;
  await env.FILES.put(key, buf, { metadata: { type } });
  await env.DB.prepare('UPDATE questions SET image_key = ? WHERE id = ?').bind(key, q.id).run();
  if (q.image_key) await env.FILES.delete(q.image_key);
  await logQ(env, q.id, user.id, 'image', { image: q.image_key }, { image: key });
  return json({ image_key: key });
});

on('DELETE', '/api/admin/questions/:id/image', 'admin', async ({ env, user, params }) => {
  const q = await loadQuestion(env, params.id);
  if (q.image_key) await env.FILES.delete(q.image_key);
  await env.DB.prepare('UPDATE questions SET image_key = NULL WHERE id = ?').bind(q.id).run();
  await logQ(env, q.id, user.id, 'image', { image: q.image_key }, { image: null });
  return json({ ok: true });
});

// --- الاختبارات (المدير) ---
on('GET', '/api/admin/tests', 'admin', async ({ env }) => {
  const { results } = await env.DB.prepare(
    `SELECT t.*, (SELECT COUNT(*) FROM test_forms f WHERE f.test_id = t.id) AS forms,
       (SELECT COUNT(*) FROM attempts a JOIN test_forms f ON f.id = a.form_id WHERE f.test_id = t.id AND a.submitted_at IS NOT NULL) AS submissions
     FROM tests t ORDER BY t.id DESC`
  ).all();
  return json(results);
});

on('POST', '/api/admin/tests', 'admin', async ({ req, env, user }) => {
  const b = await body(req);
  const title = String(b.title || '').trim() || 'اختبار تحصيلي';
  const count = Math.max(1, Math.min(Number(b.count) || 50, 200));
  const formCount = Math.max(1, Math.min(Number(b.forms) || 1, 10));
  const subjects = Array.isArray(b.subjects) ? b.subjects.filter(Boolean) : [];
  const { results } = await env.DB.prepare(
    `SELECT q.id, json_group_array(o.id) AS opts FROM questions q JOIN options o ON o.question_id = q.id
     WHERE q.status = 'approved' AND q.final_answer_option_id IS NOT NULL
       ${subjects.length ? 'AND q.subject IN (SELECT value FROM json_each(?))' : ''}
     GROUP BY q.id`
  ).bind(...(subjects.length ? [JSON.stringify(subjects)] : [])).all();
  const pool = results.map((r) => ({ id: r.id, optionIds: JSON.parse(r.opts).sort((a, b) => a - b) }));
  let forms;
  try { forms = generateForms(pool, count, formCount); } catch (e) { return fail(e.message); }
  const t = await env.DB.prepare('INSERT INTO tests (title, question_count, created_by) VALUES (?,?,?)').bind(title, count, user.id).run();
  const testId = t.meta.last_row_id;
  await env.DB.batch(forms.map((f) => env.DB.prepare('INSERT INTO test_forms (test_id, label, layout_json) VALUES (?,?,?)').bind(testId, f.label, JSON.stringify(f.layout))));
  return json({ id: testId });
});

on('GET', '/api/admin/tests/:id', 'admin', async ({ env, params }) => {
  const t = await env.DB.prepare('SELECT * FROM tests WHERE id = ?').bind(params.id).first();
  if (!t) return fail('الاختبار غير موجود', 404);
  const { results: forms } = await env.DB.prepare('SELECT * FROM test_forms WHERE test_id = ? ORDER BY label').bind(t.id).all();
  const ids = JSON.parse(forms[0].layout_json).map((x) => x.q);
  const { qMap, oMap } = await questionsWithOptions(env, ids);
  const correct = await correctMap(env, ids);
  t.forms = forms.map((f) => {
    const layout = JSON.parse(f.layout_json);
    return { id: f.id, label: f.label, questions: renderForm(layout, qMap, oMap, correct), key: answerKey(layout, correct) };
  });
  const { results: attempts } = await env.DB.prepare(
    `SELECT a.id, a.score, a.total, a.submitted_at, f.label, u.display_name FROM attempts a JOIN test_forms f ON f.id = a.form_id
     JOIN users u ON u.id = a.user_id WHERE f.test_id = ? ORDER BY a.id DESC`
  ).bind(t.id).all();
  t.attempts = attempts;
  return json(t);
});

on('POST', '/api/admin/tests/:id/publish', 'admin', async ({ req, env, params }) => {
  const b = await body(req);
  await env.DB.prepare('UPDATE tests SET published = ? WHERE id = ?').bind(b.published ? 1 : 0, params.id).run();
  return json({ ok: true });
});

on('POST', '/api/admin/tests/:id/forms', 'admin', async ({ env, params }) => {
  // إضافة نموذج جديد بنفس الأسئلة وترتيب مختلف
  const { results: forms } = await env.DB.prepare('SELECT label, layout_json FROM test_forms WHERE test_id = ? ORDER BY label').bind(params.id).all();
  if (!forms.length) return fail('الاختبار غير موجود', 404);
  if (forms.length >= 26) return fail('الحد الأقصى 26 نموذجاً');
  const base = JSON.parse(forms[0].layout_json).map((x) => ({ id: x.q, optionIds: x.o }));
  const [f] = generateForms(base, base.length, 1);
  const label = String.fromCharCode(65 + forms.length);
  await env.DB.prepare('INSERT INTO test_forms (test_id, label, layout_json) VALUES (?,?,?)').bind(params.id, label, JSON.stringify(f.layout)).run();
  return json({ label });
});

on('DELETE', '/api/admin/tests/:id', 'admin', async ({ env, params }) => {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM attempts WHERE form_id IN (SELECT id FROM test_forms WHERE test_id = ?)').bind(params.id),
    env.DB.prepare('DELETE FROM test_forms WHERE test_id = ?').bind(params.id),
    env.DB.prepare('DELETE FROM tests WHERE id = ?').bind(params.id),
  ]);
  return json({ ok: true });
});

// --- الطالب ---
on('GET', '/api/tests', 'user', async ({ env, user }) => {
  const { results } = await env.DB.prepare(
    `SELECT t.id, t.title, t.question_count, t.created_at,
       (SELECT a.id FROM attempts a JOIN test_forms f ON f.id = a.form_id WHERE f.test_id = t.id AND a.user_id = ? ORDER BY a.id DESC LIMIT 1) AS attempt_id,
       (SELECT a.score FROM attempts a JOIN test_forms f ON f.id = a.form_id WHERE f.test_id = t.id AND a.user_id = ? AND a.submitted_at IS NOT NULL ORDER BY a.id DESC LIMIT 1) AS last_score,
       (SELECT a.submitted_at IS NULL FROM attempts a JOIN test_forms f ON f.id = a.form_id WHERE f.test_id = t.id AND a.user_id = ? ORDER BY a.id DESC LIMIT 1) AS in_progress
     FROM tests t WHERE t.published = 1 ORDER BY t.id DESC`
  ).bind(user.id, user.id, user.id).all();
  return json(results);
});

on('POST', '/api/tests/:id/start', 'user', async ({ env, user, params }) => {
  const t = await env.DB.prepare('SELECT * FROM tests WHERE id = ?').bind(params.id).first();
  if (!t || (!t.published && user.role !== 'admin')) return fail('الاختبار غير متاح', 404);
  const open = await env.DB.prepare(
    'SELECT a.id FROM attempts a JOIN test_forms f ON f.id = a.form_id WHERE f.test_id = ? AND a.user_id = ? AND a.submitted_at IS NULL'
  ).bind(t.id, user.id).first();
  if (open) return json({ attempt_id: open.id });
  const { results: forms } = await env.DB.prepare('SELECT id FROM test_forms WHERE test_id = ?').bind(t.id).all();
  const form = forms[Math.floor(Math.random() * forms.length)];
  const r = await env.DB.prepare('INSERT INTO attempts (form_id, user_id) VALUES (?, ?)').bind(form.id, user.id).run();
  return json({ attempt_id: r.meta.last_row_id });
});

async function loadAttempt(env, user, id) {
  const a = await env.DB.prepare(
    'SELECT a.*, f.layout_json, f.label, f.test_id, t.title FROM attempts a JOIN test_forms f ON f.id = a.form_id JOIN tests t ON t.id = f.test_id WHERE a.id = ?'
  ).bind(id).first();
  if (!a || (a.user_id !== user.id && user.role !== 'admin')) throw new HttpError(404, 'المحاولة غير موجودة');
  return a;
}

on('GET', '/api/attempts/:id', 'user', async ({ env, user, params }) => {
  const a = await loadAttempt(env, user, params.id);
  const layout = JSON.parse(a.layout_json);
  const ids = layout.map((x) => x.q);
  const { qMap, oMap } = await questionsWithOptions(env, ids);
  // المفتاح لا يُرسل إلا بعد التسليم
  const correct = a.submitted_at ? await correctMap(env, ids) : null;
  return json({
    id: a.id, title: a.title, label: a.label, submitted_at: a.submitted_at, score: a.score, total: a.total,
    answers: JSON.parse(a.answers_json), questions: renderForm(layout, qMap, oMap, correct),
  });
});

on('PUT', '/api/attempts/:id', 'user', async ({ req, env, user, params }) => {
  const a = await loadAttempt(env, user, params.id);
  if (a.submitted_at) return fail('تم تسليم الاختبار');
  const b = await body(req);
  await env.DB.prepare('UPDATE attempts SET answers_json = ? WHERE id = ?').bind(JSON.stringify(b.answers || {}), a.id).run();
  return json({ ok: true });
});

on('POST', '/api/attempts/:id/submit', 'user', async ({ req, env, user, params }) => {
  const a = await loadAttempt(env, user, params.id);
  if (a.submitted_at) return fail('تم تسليم الاختبار مسبقاً');
  const b = await body(req);
  const answers = b.answers || JSON.parse(a.answers_json);
  const layout = JSON.parse(a.layout_json);
  const correct = await correctMap(env, layout.map((x) => x.q));
  const { score, total } = grade(layout, correct, answers);
  await env.DB.prepare("UPDATE attempts SET answers_json = ?, score = ?, total = ?, submitted_at = datetime('now') WHERE id = ?")
    .bind(JSON.stringify(answers), score, total, a.id).run();
  return json({ score, total });
});

// --- الملفات المخزنة ---

// --- التدريب: مجموعات من 50 سؤالاً معتمداً، سؤال بعد سؤال مع تصحيح فوري ---
on('GET', '/api/practice', 'user', async ({ env, url }) => {
  const subject = url.searchParams.get('subject') || null;
  const group = Math.max(Number(url.searchParams.get('group')) || 0, 0);
  const w = "status = 'approved' AND final_answer_option_id IS NOT NULL" + (subject ? ' AND subject = ?' : '');
  const args = subject ? [subject] : [];
  const [{ results: cnt }, { results: qs }] = await env.DB.batch([
    env.DB.prepare(`SELECT COUNT(*) AS c FROM questions WHERE ${w}`).bind(...args),
    env.DB.prepare(`SELECT id, code, text, subject, image_key, final_answer_option_id AS correct FROM questions WHERE ${w} ORDER BY id LIMIT 50 OFFSET ?`).bind(...args, group * 50),
  ]);
  const ids = qs.map((q) => q.id);
  const { results: opts } = ids.length
    ? await env.DB.prepare('SELECT id, question_id, text FROM options WHERE question_id IN (SELECT value FROM json_each(?)) ORDER BY position').bind(JSON.stringify(ids)).all()
    : { results: [] };
  const byQ = {};
  for (const o of opts) (byQ[o.question_id] ||= []).push({ id: o.id, text: o.text });
  const items = qs.map((q) => ({
    id: q.id, code: q.code, text: q.text, subject: q.subject, correct: q.correct,
    image: q.image_key ? `/files/img/${q.image_key}` : null,
    options: shuffle(byQ[q.id] || [], cryptoRandom),
  }));
  return json({ total: cnt[0].c, group, groups: Math.ceil(cnt[0].c / 50), items: shuffle(items, cryptoRandom) });
});

on('GET', '/files/doc/:id', 'admin', async ({ env, params }) => {
  const f = await env.DB.prepare('SELECT * FROM files WHERE id = ?').bind(params.id).first();
  if (!f) return fail('غير موجود', 404);
  const obj = await env.FILES.get(f.storage_key, { type: 'stream' });
  if (!obj) return fail('غير موجود', 404);
  return new Response(obj, { headers: { 'content-type': f.mime, 'cache-control': 'private, max-age=3600' } });
});

on('GET', '/files/img/:key', 'user', async ({ env, params }) => {
  if (!/^img-[0-9a-f-]+$/.test(params.key)) return fail('غير موجود', 404);
  const { value, metadata } = await env.FILES.getWithMetadata(params.key, { type: 'stream' });
  if (!value) return fail('غير موجود', 404);
  return new Response(value, { headers: { 'content-type': (metadata && metadata.type) || 'image/jpeg', 'cache-control': 'private, max-age=86400' } });
});

// ترقية قاعدة البيانات تلقائياً عند أول طلب (حتى لا يحتاج التحديث خطوة يدوية)
let schemaReady = false;
async function ensureSchema(env) {
  if (schemaReady) return;
  try {
    await env.DB.prepare('SELECT original_text FROM questions LIMIT 0').all();
  } catch {
    const stmts = [
      'ALTER TABLE questions ADD COLUMN original_text TEXT',
      'ALTER TABLE files ADD COLUMN ai_next_page INTEGER NOT NULL DEFAULT 1',
      'ALTER TABLE files ADD COLUMN ai_tokens_in INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE files ADD COLUMN ai_tokens_out INTEGER NOT NULL DEFAULT 0',
    ];
    for (const sql of stmts) await env.DB.prepare(sql).run().catch(() => {});
    await env.DB.prepare("INSERT INTO d1_migrations (name) SELECT '0002_ai.sql' WHERE NOT EXISTS (SELECT 1 FROM d1_migrations WHERE name = '0002_ai.sql')").run().catch(() => {});
  }
  schemaReady = true;
}

// ---------- نقطة الدخول ----------
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    // حماية بسيطة من CSRF: الطلبات المعدِّلة يجب أن تأتي من نفس الأصل
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.headers.get('origin');
      if (origin && origin !== url.origin) return fail('طلب غير مسموح', 403);
    }
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = url.pathname.match(r.re);
      if (!m) continue;
      const params = {};
      r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
      try {
        await ensureSchema(env);
        const user = await currentUser(req, env);
        if (r.role && !user) return fail('يجب تسجيل الدخول', 401);
        if (r.role === 'admin' && user.role !== 'admin') return fail('هذه العملية للمدير فقط', 403);
        return await r.handler({ req, env, url, params, user });
      } catch (e) {
        if (e instanceof HttpError) return fail(e.message, e.status);
        console.error(e);
        return fail('حدث خطأ غير متوقع', 500);
      }
    }
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/files/')) return fail('غير موجود', 404);
    return env.ASSETS ? env.ASSETS.fetch(req) : fail('غير موجود', 404);
  },
};
