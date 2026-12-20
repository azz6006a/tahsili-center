// واجهة مركز التحصيلي — JavaScript بلا أدوات بناء
import { buildIndex, findSimilar } from '/sim.js';
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const app = $('#app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LETTERS = ['أ', 'ب', 'ج', 'د', 'هـ', 'و'];
const SUBJECTS = ['الرياضيات', 'الفيزياء', 'الكيمياء', 'الأحياء'];
const STATUS_AR = {
  pending: 'بانتظار المراجعة', eligible: 'مؤهل للاعتماد', needs_review: 'يحتاج مراجعة',
  duplicate: 'مكرر', approved: 'معتمد', rejected: 'مرفوض',
};
const ACTION_AR = { import: 'استيراد', edit: 'تعديل', create: 'إنشاء', approved: 'اعتماد', rejected: 'رفض', needs_review: 'إحالة للمراجعة', pending: 'إعادة للانتظار', image: 'تغيير الصورة' };
const badge = (s) => `<span class="badge ${esc(s)}">${esc(STATUS_AR[s] || s)}</span>`;
const fmtSize = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + ' م.ب' : Math.max(1, Math.round(b / 1024)) + ' ك.ب');
const fmtDate = (s) => (s ? new Date(s.replace(' ', 'T') + 'Z').toLocaleString('ar-SA-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short' }) : '');

let ME = null;

async function api(method, path, data, raw) {
  const opt = { method, headers: {} };
  if (data instanceof FormData) opt.body = data;
  else if (raw) { opt.body = data; opt.headers['content-type'] = raw; }
  else if (data !== undefined) { opt.body = JSON.stringify(data); opt.headers['content-type'] = 'application/json'; }
  const res = await fetch(path, opt);
  const out = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/api/login') { ME = null; location.hash = '#/'; }
  if (!res.ok) throw new Error(out.error || 'تعذر تنفيذ الطلب');
  return out;
}

function flash(msg, kind = 'error') {
  const el = document.createElement('div');
  el.className = 'msg ' + kind;
  el.textContent = msg;
  app.prepend(el);
  el.scrollIntoView({ block: 'nearest' });
  setTimeout(() => el.remove(), 6000);
}

function confirmBox(text, okLabel = 'تأكيد', danger = false) {
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 'dialog-back';
    back.innerHTML = `<div class="dialog"><p>${esc(text)}</p><div class="row"><button class="${danger ? 'danger' : ''}" data-ok>${esc(okLabel)}</button><button class="ghost" data-no>إلغاء</button></div></div>`;
    document.body.append(back);
    const done = (v) => { back.remove(); resolve(v); };
    $('[data-ok]', back).onclick = () => done(true);
    $('[data-no]', back).onclick = () => done(false);
    back.onclick = (e) => { if (e.target === back) done(false); };
  });
}

// تنفيذ زر مع منع النقر المزدوج أثناء الطلب
async function busy(btn, fn) {
  btn.disabled = true;
  try { await fn(); } catch (e) { flash(e.message); } finally { btn.disabled = false; }
}

// ---------- pdf.js ----------
let pdfjs = null;
async function getPdfjs() {
  if (!pdfjs) {
    pdfjs = await import('/vendor/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.mjs';
  }
  return pdfjs;
}
const pdfCache = new Map();
async function openPdf(url) {
  if (!pdfCache.has(url)) {
    const lib = await getPdfjs();
    pdfCache.set(url, lib.getDocument({ url, withCredentials: true }).promise);
  }
  return pdfCache.get(url);
}

// ---------- التوجيه ----------
const NAV_ADMIN = [['#/', 'الرئيسية'], ['#/files', 'الملفات'], ['#/quick', 'مراجعة سريعة'], ['#/review', 'المراجعة والبنك'], ['#/practice', 'تدريب'], ['#/tests', 'الاختبارات'], ['#/settings', 'الطلاب والإعدادات']];
const NAV_STUDENT = [['#/', 'اختباراتي'], ['#/practice', 'تدريب']];

function renderNav() {
  $('#top').classList.toggle('hidden', !ME);
  if (!ME) return;
  const items = ME.role === 'admin' ? NAV_ADMIN : NAV_STUDENT;
  const cur = location.hash.split('?')[0] || '#/';
  $('#nav').innerHTML = items.map(([h, t]) => `<a href="${h}" class="${cur === h || (h !== '#/' && cur.startsWith(h)) ? 'active' : ''}">${t}</a>`).join('');
  $('#who').textContent = ME.display_name + (ME.role === 'admin' ? ' (مدير)' : '');
}

$('#logout').onclick = async () => { await api('POST', '/api/logout'); ME = null; location.hash = '#/'; route(); };

function parseHash() {
  const [path, qs] = (location.hash.slice(1) || '/').split('?');
  return { parts: path.split('/').filter(Boolean), params: new URLSearchParams(qs || '') };
}

async function route() {
  try {
    if (parseHash().parts[0] === 'contribute') {
      if (!ME) { const r = await api('GET', '/api/me'); ME = r.user; }
      return viewContribute(parseHash().params);
    }
    if (!ME) {
      const r = await api('GET', '/api/me');
      ME = r.user;
      if (!ME) { renderNav(); return r.needsSetup ? viewSetup() : viewLogin(); }
    }
    renderNav();
    const { parts, params } = parseHash();
    const [a, b] = parts;
    if (a === 'take') return viewTake(b);
    if (a === 'practice') return viewPractice(params);
    if (ME.role !== 'admin') return viewStudentHome();
    if (!a) return viewDashboard();
    if (a === 'files') return viewFiles();
    if (a === 'process') return viewProcess(b);
    if (a === 'quick') return viewQuick(params);
    if (a === 'review') return viewReview(params);
    if (a === 'q') return viewEditor(b);
    if (a === 'tests' && b) return viewTest(b);
    if (a === 'tests') return viewTests();
    if (a === 'settings') return viewSettings();
    app.innerHTML = '<p>الصفحة غير موجودة</p>';
  } catch (e) {
    app.innerHTML = `<div class="msg error">${esc(e.message)}</div>`;
  }
}
window.addEventListener('hashchange', route);

// ---------- الدخول ----------
function authForm(title, fields, submitLabel, onSubmit, extra = '') {
  app.innerHTML = `<div class="card auth"><h1>${title}</h1><form id="f">${fields}<button>${submitLabel}</button></form>${extra}</div>`;
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('button', e.target);
    await busy(btn, async () => {
      await onSubmit(Object.fromEntries(new FormData(e.target)));
      ME = null;
      location.hash = '#/';
      await route();
    });
  };
}
const F_USER = `<label><span>اسم المستخدم (إنجليزي)</span><input name="username" required autocomplete="username" dir="ltr"></label>`;
const F_PASS = `<label><span>كلمة المرور</span><input name="password" type="password" required minlength="8" autocomplete="current-password" dir="ltr"></label>`;
const F_NAME = `<label><span>الاسم الظاهر</span><input name="display_name" required></label>`;

function viewSetup() {
  authForm('إعداد حساب المدير', `<p class="muted">أول حساب يُنشأ هو حساب المدير.</p>${F_NAME}${F_USER}${F_PASS}`, 'إنشاء الحساب', (d) => api('POST', '/api/setup', d));
}
function viewLogin() {
  authForm('تسجيل الدخول', F_USER + F_PASS, 'دخول', (d) => api('POST', '/api/login', d),
    `<p class="muted">طالب جديد؟ <a href="#" id="reg">إنشاء حساب برمز الدعوة</a></p>`);
  $('#reg').onclick = (e) => { e.preventDefault(); viewRegister(); };
}
function viewRegister() {
  authForm('حساب طالب جديد', `${F_NAME}${F_USER}${F_PASS}<label><span>رمز الدعوة (من المدير)</span><input name="invite_code" required dir="ltr"></label>`,
    'إنشاء الحساب', (d) => api('POST', '/api/register', d), `<p class="muted"><a href="#" id="back">رجوع لتسجيل الدخول</a></p>`);
  $('#back').onclick = (e) => { e.preventDefault(); viewLogin(); };
}

// ---------- لوحة التحكم ----------
async function viewDashboard() {
  const s = await api('GET', '/api/admin/stats');
  const st = s.byStatus;
  const cards = [
    ['إجمالي الملفات', s.files, '#/files'],
    ['الأسئلة المستخرجة', s.questions, '#/review'],
    ['الأسئلة المعتمدة', st.approved || 0, '#/review?status=approved'],
    ['مؤهلة للاعتماد', st.eligible || 0, '#/review?status=eligible'],
    ['تحتاج مراجعة', (st.needs_review || 0) + (st.pending || 0), '#/review?status=needs_review'],
    ['المكررة', st.duplicate || 0, '#/review?status=duplicate'],
    ['الاختبارات المنشأة', s.tests, '#/tests'],
    ['الطلاب', s.students, '#/settings'],
  ];
  app.innerHTML = `
    <h1>لوحة التحكم</h1>
    <div class="grid stats">${cards.map(([t, n, h]) => `<a class="stat" href="${h}"><b>${n}</b><span>${t}</span></a>`).join('')}</div>
    <div class="grid" style="grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); margin-top: 1rem">
      <div class="card"><h2>إجراءات سريعة</h2>
        <div class="row">
          <a class="btn" href="#/files">رفع ملفات</a>
          <a class="btn ghost" href="#/review?status=needs_review">مراجعة الأسئلة</a>
          <a class="btn ghost" href="#/tests">إنشاء اختبار</a>
        </div>
        <p class="muted">حجم الملفات المخزنة: ${fmtSize(s.storageBytes)}</p>
      </div>
      <div class="card"><h2>آخر العمليات</h2>
        ${s.recent.length ? `<table>${s.recent.map((r) => `<tr><td>${esc(ACTION_AR[r.action] || r.action)}</td><td>${esc(r.code || '')}</td><td class="muted">${esc(r.who || '')}</td><td class="muted">${fmtDate(r.at)}</td></tr>`).join('')}</table>` : '<p class="muted">لا توجد عمليات بعد.</p>'}
      </div>
    </div>`;
}

// ---------- الملفات ----------
async function viewFiles() {
  const files = await api('GET', '/api/admin/files');
  app.innerHTML = `
    <h1>إدارة الملفات</h1>
    <div class="card">
      <h2>رفع ملفات PDF أو Word</h2>
      <p class="muted">تُحفظ الملفات الأصلية كما هي دون تعديل. الحد 25 ميجابايت للملف. بعد رفع ملف PDF تفتح «المعالجة التلقائية»: يستخرج الموقع الأسئلة، ويحذف المكرر مع البنك، ويصيغ غير الواضح، ثم تراجعها سؤالاً سؤالاً.</p>
      <div class="row"><input type="file" id="up" accept=".pdf,.doc,.docx" multiple style="max-width:420px"><button id="upBtn">رفع</button></div>
      <div id="upLog" class="muted"></div>
    </div>
    <div class="card">
      <h2>استيراد أسئلة مستخرجة</h2>
      <p class="muted">بعد استخراج أسئلة ملف (بواسطة Claude في المشروع)، ستحصل على ملف JSON. اختر الملف المصدر من الجدول واضغط «استيراد أسئلة». تُستورد على دفعات مع حفظ تلقائي، ويُكشف التكرار المطابق مباشرة.</p>
      <button class="ghost" data-import="0">استيراد أسئلة بدون ملف مصدر</button>
      <div id="impLog"></div>
    </div>
    <div class="table-wrap"><table>
      <tr><th>الملف</th><th>الحجم</th><th>الصفحات</th><th>الحالة</th><th>الأسئلة</th><th>تاريخ الرفع</th><th></th></tr>
      ${files.map((f) => `<tr>
        <td><a href="/files/doc/${f.id}" target="_blank">${esc(f.name)}</a></td>
        <td>${fmtSize(f.size)}</td><td>${f.pages ?? '—'}</td>
        <td>${f.status === 'extracted' ? '<span class="badge approved">تم الاستخراج</span>' : '<span class="badge pending">لم يُستخرج</span>'}</td>
        <td><a href="#/review?file_id=${f.id}">${f.question_count}</a></td>
        <td class="muted">${fmtDate(f.uploaded_at)}</td>
        <td class="row">${/pdf/i.test(f.mime) || /\.pdf$/i.test(f.name) ? `<a class="btn small ok" href="#/process/${f.id}">معالجة تلقائية</a>` : ''}<button class="small ghost" data-import="${f.id}">استيراد JSON</button><button class="small ghost" data-del="${f.id}">حذف</button></td>
      </tr>`).join('') || '<tr><td colspan="7" class="muted">لا توجد ملفات بعد.</td></tr>'}
    </table></div>
    <input type="file" id="impFile" accept=".json,application/json" class="hidden">`;

  $('#upBtn').onclick = (e) => busy(e.target, async () => {
    const list = [...$('#up').files];
    if (!list.length) throw new Error('اختر ملفاً أولاً');
    let lastId = null;
    for (const file of list) {
      $('#upLog').textContent = `جارٍ رفع ${file.name}…`;
      const fd = new FormData();
      fd.append('file', file);
      if (/\.pdf$/i.test(file.name)) {
        try {
          const lib = await getPdfjs();
          const doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
          fd.append('pages', doc.numPages);
        } catch { /* عدد الصفحات اختياري */ }
      }
      const r = await api('POST', '/api/admin/files', fd);
      lastId = r.id;
    }
    if (list.length === 1 && /\.pdf$/i.test(list[0].name)) location.hash = '#/process/' + lastId;
    else route();
  });

  let importTarget = null;
  $$('[data-import]').forEach((b) => (b.onclick = () => { importTarget = b.dataset.import; $('#impFile').value = ''; $('#impFile').click(); }));
  $('#impFile').onchange = async () => {
    const file = $('#impFile').files[0];
    if (!file) return;
    let data;
    try { data = JSON.parse(await file.text()); } catch { return flash('ملف JSON غير صالح'); }
    const list = Array.isArray(data) ? data : data.questions;
    if (!Array.isArray(list)) return flash('الملف لا يحتوي على قائمة أسئلة');
    await importBatches(importTarget, list);
  };
  $$('[data-del]').forEach((b) => (b.onclick = async () => {
    if (!(await confirmBox('حذف هذا الملف؟ لا يمكن التراجع.', 'حذف', true))) return;
    busy(b, async () => { await api('DELETE', '/api/admin/files/' + b.dataset.del); route(); });
  }));
}

async function importBatches(fileId, list) {
  const log = $('#impLog');
  const CHUNK = 10;
  let done = 0;
  const errors = [];
  log.innerHTML = '<div class="msg info">جارٍ الاستيراد…</div>';
  for (let i = 0; i < list.length; i += CHUNK) {
    try {
      const r = await api('POST', `/api/admin/files/${fileId}/import`, { questions: list.slice(i, i + CHUNK) });
      done += r.imported;
      errors.push(...r.errors.map((e) => e.replace(/السؤال (\d+)/, (_, n) => 'السؤال ' + (i + Number(n)))));
    } catch (e) {
      errors.push(`الدفعة ${i + 1}–${i + CHUNK}: ${e.message}`);
    }
    const batch = Math.floor(done / 50) + 1;
    log.innerHTML = `<div class="msg info">الدفعة ${batch}: تم حفظ ${done} من ${list.length} سؤالاً…</div>`;
  }
  log.innerHTML = `<div class="msg ${errors.length ? 'error' : 'ok'}">تم استيراد ${done} سؤالاً.${errors.length ? '<br>' + errors.map(esc).join('<br>') : ''}
    <br><a href="#/review${fileId !== '0' ? '?file_id=' + fileId : ''}">عرض تقرير الأسئلة</a></div>`;
}

// ---------- المعالجة التلقائية ----------
const PRICES = { 'claude-opus-5-5': [4, 20], 'claude-sonnet-5-5': [2, 10] };
const costOf = (model, tin, tout) => { if (/gemini/.test(model)) return 0; const p = PRICES[model] || PRICES['claude-opus-5-5']; return (tin * p[0] + tout * p[1]) / 1e6; };
const PAGES_PER_CALL = 3;
let processing = null; // {fileId, stop}

async function renderPageJpeg(doc, n) {
  const page = await doc.getPage(n);
  const v1 = page.getViewport({ scale: 1 });
  const scale = Math.min(1400 / Math.max(v1.width, v1.height), 3);
  const vp = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(vp.width);
  canvas.height = Math.round(vp.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  return canvas.toDataURL('image/jpeg', 0.82).split(',')[1];
}

async function viewProcess(id) {
  const [files, settings] = await Promise.all([api('GET', '/api/admin/files'), api('GET', '/api/admin/settings')]);
  const f = files.find((x) => String(x.id) === String(id));
  if (!f) { app.innerHTML = '<div class="msg error">الملف غير موجود</div>'; return; }
  const running = processing && processing.fileId === f.id;
  const done = f.pages && f.ai_next_page > f.pages;
  app.innerHTML = `
    <div class="row"><h1>معالجة تلقائية</h1><span class="spacer"></span><a class="btn ghost" href="#/files">رجوع للملفات</a></div>
    <div class="card">
      <h2>${esc(f.name)}</h2>
      <p class="muted">${f.pages ?? '؟'} صفحة · ${f.question_count} سؤالاً محفوظاً من هذا الملف · المحرك: ${settings.ai_provider === 'gemini' ? 'Gemini (مجاني)' : esc(settings.ai_model)}</p>
      ${settings.ai_ready ? '' : '<div class="msg error">مفتاح Gemini المجاني غير مضاف بعد. أضفه في Cloudflare: Workers ← tahsili-center ← Settings ← Variables and Secrets، باسم GEMINI_API_KEY ونوع Secret.</div>'}
      <ol class="muted">
        <li>يقرأ الموقع صفحات الملف (${PAGES_PER_CALL} صفحات كل مرة) ويستخرج الأسئلة ويتحقق من إجاباتها.</li>
        <li>يقارن كل سؤال بذاكرة الأسئلة: المطابق يُحذف، والمشابه جداً يُعلَّم للمراجعة.</li>
        <li>يعيد صياغة السؤال غير الواضح بصيغة سؤال و4 خيارات، ويحفظ النص الأصلي.</li>
      </ol>
      <p>التقدم: الصفحة <b id="pg">${Math.min(f.ai_next_page, f.pages || f.ai_next_page)}</b> من ${f.pages ?? '؟'} ·
        التكلفة حتى الآن تقريباً <b id="cost">$${costOf(settings.ai_model, f.ai_tokens_in, f.ai_tokens_out).toFixed(2)}</b></p>
      <div class="progress"><div id="bar" style="width:${f.pages ? Math.min(100, ((f.ai_next_page - 1) / f.pages) * 100) : 0}%"></div></div>
      <div class="row" style="margin-top:1rem">
        ${running ? '<button class="danger" id="stopBtn">إيقاف مؤقت</button>'
          : `<button class="ok" id="goBtn" ${settings.ai_ready && !done ? '' : 'disabled'}>${f.ai_next_page > 1 ? 'متابعة المعالجة' : 'ابدأ المعالجة'}</button>`}
        ${f.ai_next_page > 1 && !running ? '<button class="ghost" id="resetBtn">إعادة من الصفحة 1</button>' : ''}
        <a class="btn" href="#/quick?file_id=${f.id}">ابدأ المراجعة سؤالاً سؤالاً</a>
      </div>
    </div>
    <div class="card"><h2>النتيجة</h2>
      <div class="stats" id="stats"></div>
      <div id="plog" class="muted" style="max-height:260px;overflow:auto"></div>
    </div>`;
  const stats = processing && processing.fileId === f.id ? processing.stats : { found: 0, saved: 0, dup: 0, similar: 0, rephrased: 0 };
  const showStats = () => {
    if (!$('#stats')) return;
    $('#stats').innerHTML = [['found', 'أسئلة مستخرجة'], ['saved', 'أسئلة جديدة حُفظت'], ['dup', 'مكرر حُذف'], ['similar', 'مشابه للمراجعة'], ['rephrased', 'أعيدت صياغته']]
      .map(([k, l]) => `<div class="stat"><b>${stats[k]}</b><span>${l}</span></div>`).join('');
  };
  showStats();
  const log = (m) => { const el = $('#plog'); if (el) el.insertAdjacentHTML('afterbegin', `<div>${esc(m)}</div>`); };
  if ($('#stopBtn')) $('#stopBtn').onclick = (e) => { processing.stop = true; e.target.disabled = true; e.target.textContent = 'سيتوقف بعد الدفعة الحالية…'; };
  if ($('#resetBtn')) $('#resetBtn').onclick = async (e) => {
    if (!(await confirmBox('إعادة المعالجة من الصفحة الأولى؟ الأسئلة المحفوظة تبقى، والمكرر منها سيُحذف تلقائياً.'))) return;
    busy(e.target, async () => { await api('POST', `/api/admin/files/${f.id}/ai-reset`); route(); });
  };
  if (!$('#goBtn')) return;
  $('#goBtn').onclick = async () => {
    processing = { fileId: f.id, stop: false, stats };
    route();
    try {
      const doc = await openPdf('/files/doc/' + f.id);
      let index = buildIndex(await api('GET', '/api/admin/questions/index'));
      let page = f.ai_next_page;
      let tin = f.ai_tokens_in, tout = f.ai_tokens_out;
      while (page <= doc.numPages && !processing.stop) {
        const last = Math.min(page + PAGES_PER_CALL - 1, doc.numPages);
        log(`جارٍ قراءة الصفحات ${page}–${last}…`);
        const pages = [];
        for (let n = page; n <= last; n++) pages.push({ page: n, data: await renderPageJpeg(doc, n) });
        const r = await api('POST', `/api/admin/files/${f.id}/ai-extract`, { pages });
        if (r.model && /gemini/.test(r.model)) settings.ai_model = r.model;
        tin += r.usage?.input_tokens || 0; tout += r.usage?.output_tokens || 0;
        const toSave = [];
        for (const q of r.questions) {
          stats.found++;
          const sim = findSimilar(index, q.text);
          const simOrig = q.original_text ? findSimilar(index, q.original_text) : null;
          const best = simOrig && simOrig.score > sim.score ? simOrig : sim;
          if (best.level === 'exact') { stats.dup++; log(`ص${q.page}: مكرر مع ${best.match.code} — حُذف`); continue; }
          if (best.level === 'high') { stats.similar++; Object.assign(q, { similar_to: best.match.id, similar_code: best.match.code, similarity: best.score }); }
          if (q.original_text) stats.rephrased++;
          toSave.push(q);
        }
        for (let i = 0; i < toSave.length; i += 10) {
          const imp = await api('POST', `/api/admin/files/${f.id}/import`, { questions: toSave.slice(i, i + 10) });
          stats.saved += imp.imported;
        }
        if (toSave.length) index = buildIndex(await api('GET', '/api/admin/questions/index'));
        log(`الصفحات ${page}–${last}: ${r.questions.length} سؤالاً، حُفظ ${toSave.length}`);
        page = last + 1;
        if ($('#pg')) {
          $('#pg').textContent = Math.min(page, doc.numPages);
          $('#bar').style.width = Math.min(100, ((page - 1) / doc.numPages) * 100) + '%';
          $('#cost').textContent = '$' + costOf(settings.ai_model, tin, tout).toFixed(2);
        }
        showStats();
      }
      const finished = page > doc.numPages;
      processing = null;
      if (location.hash === '#/process/' + f.id) { await route(); flash(finished ? 'اكتملت المعالجة. ابدأ المراجعة سؤالاً سؤالاً.' : 'تم الإيقاف المؤقت. يمكنك المتابعة لاحقاً من نفس الصفحة.', 'ok'); }
      showStatsAfter(stats);
    } catch (e) {
      processing = null;
      if (location.hash === '#/process/' + f.id) await route();
      flash(e.message + ' — يمكنك الضغط على «متابعة المعالجة» لإكمال الباقي.');
      showStatsAfter(stats);
    }
  };
  function showStatsAfter(st) {
    if (!$('#stats')) return;
    $('#stats').innerHTML = [['found', 'أسئلة مستخرجة'], ['saved', 'أسئلة جديدة حُفظت'], ['dup', 'مكرر حُذف'], ['similar', 'مشابه للمراجعة'], ['rephrased', 'أعيدت صياغته']]
      .map(([k, l]) => `<div class="stat"><b>${st[k]}</b><span>${l}</span></div>`).join('');
  }
}

// ---------- المراجعة السريعة: سؤال بعد سؤال في مجموعات من 50 ----------
async function viewQuick(params) {
  const fid = params.get('file_id') || '';
  const key = 'quick:' + fid;
  let st = JSON.parse(sessionStorage.getItem(key) || 'null');
  if (!st || params.get('fresh')) {
    const ids = await api('GET', '/api/admin/questions/open-ids' + (fid ? '?file_id=' + fid : ''));
    st = { ids, g: 0, i: 0, res: {} };
    sessionStorage.setItem(key, JSON.stringify(st));
    if (params.get('fresh')) { params.delete('fresh'); history.replaceState(null, '', '#/quick?' + params); }
  }
  const save = () => sessionStorage.setItem(key, JSON.stringify(st));
  const groups = Math.ceil(st.ids.length / 50);
  const head = `<div class="row"><h1>مراجعة سريعة</h1><span class="spacer"></span>
    <a class="btn ghost" href="#/quick?${fid ? 'file_id=' + fid + '&' : ''}fresh=1">تحديث القائمة</a></div>`;
  if (!st.ids.length) {
    app.innerHTML = head + '<div class="card"><p>لا توجد أسئلة بانتظار المراجعة 🎉</p><a class="btn" href="#/files">رفع ملف جديد</a></div>';
    return;
  }
  const group = st.ids.slice(st.g * 50, st.g * 50 + 50);
  if (st.i >= group.length) {
    const r = group.map((id) => st.res[id]);
    const n = (k) => r.filter((x) => x === k).length;
    app.innerHTML = head + `<div class="card center">
      <h2>تمت المجموعة ${st.g + 1} من ${groups} ✓</h2>
      <div class="stats"><div class="stat"><b>${n('approved')}</b><span>اعتُمد</span></div><div class="stat"><b>${n('rejected')}</b><span>رُفض</span></div><div class="stat"><b>${group.length - n('approved') - n('rejected')}</b><span>تُرك للمراجعة</span></div></div>
      <div class="row" style="justify-content:center">
        ${st.g + 1 < groups ? '<button class="ok" id="nextG">المجموعة التالية</button>' : '<p>انتهت كل المجموعات.</p>'}
        <button class="ghost" id="again">إعادة هذه المجموعة</button>
      </div></div>`;
    if ($('#nextG')) $('#nextG').onclick = () => { st.g++; st.i = 0; save(); route(); };
    $('#again').onclick = () => { st.i = 0; save(); route(); };
    return;
  }
  const q = await api('GET', '/api/admin/questions/' + group[st.i]);
  let chosen = q.final_answer_option_id || q.verified_answer_option_id || null;
  const srcLetter = q.options.findIndex((o) => o.id === q.source_answer_option_id);
  const verLetter = q.options.findIndex((o) => o.id === q.verified_answer_option_id);
  app.innerHTML = head + `
    <p class="muted">المجموعة ${st.g + 1} من ${groups} · السؤال <b>${st.i + 1}</b> من ${group.length}</p>
    <div class="progress"><div style="width:${((st.i) / group.length) * 100}%"></div></div>
    <div class="card quiz">
      ${(() => { const l = (q.log || []).find((x) => x.action === 'import'); const a = l && l.after_json ? JSON.parse(l.after_json) : {}; return a.contributor ? `<p class="muted">أضافه: ${esc(a.contributor)}${a.source ? ' · ' + esc(a.source) : ''}</p>` : ''; })()}
      <div class="row"><b>${esc(q.code)}</b>${badge(q.status)}<span class="muted">${esc(q.subject || '')}${q.page ? ' · ص' + q.page : ''}</span></div>
      ${q.issue ? `<div class="msg error">${esc(q.issue)}</div>` : ''}
      <p class="qtext">${esc(q.text)}</p>
      ${q.original_text ? `<details><summary class="muted">النص الأصلي قبل إعادة الصياغة</summary><p class="muted">${esc(q.original_text)}</p></details>` : ''}
      ${q.image_key ? `<img class="qimg" src="/files/img/${esc(q.image_key)}" alt="">` : ''}
      <div class="opts">${q.options.map((o, i) => `<button class="opt ${o.id === chosen ? 'picked' : ''}" data-o="${o.id}"><b>${LETTERS[i]}</b> <bdi dir="auto">${esc(o.text) || '<span class="muted">(فارغ)</span>'}</bdi></button>`).join('')}</div>
      <p class="muted">إجابة الملف: ${srcLetter >= 0 ? LETTERS[srcLetter] : '—'} · التحقق: ${verLetter >= 0 ? LETTERS[verLetter] : '—'}${q.evidence ? ' · ' + esc(q.evidence) : ''}</p>
      ${q.duplicates && q.duplicates.length ? `<p class="muted">مطابق لـ: ${q.duplicates.map((d) => esc(d.code)).join('، ')}</p>` : ''}
      <div class="row">
        <button class="ok" id="approve">اعتماد والتالي</button>
        <button class="ghost" id="skip">تخطي</button>
        <button class="danger" id="reject">رفض</button>
        <span class="spacer"></span>
        ${st.i > 0 ? '<button class="ghost" id="prev">السابق</button>' : ''}
        <a class="btn ghost" id="edit" href="#/q/${q.id}">تعديل</a>
      </div>
    </div>`;
  $$('.opt').forEach((b) => (b.onclick = () => { chosen = Number(b.dataset.o); $$('.opt').forEach((x) => x.classList.toggle('picked', x === b)); }));
  const next = () => { st.i++; save(); route(); };
  $('#approve').onclick = (e) => busy(e.target, async () => {
    if (!chosen) throw new Error('اضغط على الإجابة الصحيحة أولاً');
    await api('POST', `/api/admin/questions/${q.id}/quick`, { option_id: chosen, approve: true });
    st.res[q.id] = 'approved'; next();
  });
  $('#reject').onclick = (e) => busy(e.target, async () => {
    await api('POST', `/api/admin/questions/${q.id}/status`, { status: 'rejected', note: 'مراجعة سريعة' });
    st.res[q.id] = 'rejected'; next();
  });
  $('#skip').onclick = next;
  if ($('#prev')) $('#prev').onclick = () => { st.i--; save(); route(); };
  $('#edit').onclick = () => { sessionStorage.setItem('reviewList', JSON.stringify(group)); sessionStorage.setItem('reviewBack', location.hash); };
}

// ---------- التدريب: سؤال سؤال حتى 50 ثم المجموعة التالية ----------
async function viewPractice(params) {
  const subject = params.get('subject') || '';
  const g = Number(params.get('group') || 0);
  const key = `practice:${subject}:${g}`;
  let st = JSON.parse(sessionStorage.getItem(key) || 'null');
  if (!st) {
    const r = await api('GET', `/api/practice?group=${g}${subject ? '&subject=' + encodeURIComponent(subject) : ''}`);
    st = { ...r, i: 0, score: 0, picked: null };
    sessionStorage.setItem(key, JSON.stringify(st));
  }
  const save = () => sessionStorage.setItem(key, JSON.stringify(st));
  const link = (grp, sub = subject) => `#/practice?group=${grp}${sub ? '&subject=' + encodeURIComponent(sub) : ''}`;
  const head = `<div class="row"><h1>تدريب</h1><span class="spacer"></span>
    <select id="sub"><option value="">كل المواد</option>${SUBJECTS.map((s) => `<option ${s === subject ? 'selected' : ''}>${s}</option>`).join('')}</select></div>`;
  const bindSub = () => ($('#sub').onchange = (e) => { location.hash = link(0, e.target.value); });
  if (!st.items.length) {
    app.innerHTML = head + '<div class="card"><p>لا توجد أسئلة معتمدة للتدريب بعد.</p></div>';
    bindSub();
    return;
  }
  if (st.i >= st.items.length) {
    app.innerHTML = head + `<div class="card center"><h2>تم ✓ المجموعة ${g + 1} من ${st.groups}</h2>
      <p style="font-size:2rem"><b>${st.score}</b> / ${st.items.length}</p>
      <div class="row" style="justify-content:center">
        ${g + 1 < st.groups ? `<a class="btn ok" href="${link(g + 1)}">المجموعة التالية</a>` : ''}
        <button class="ghost" id="again">إعادة المجموعة</button></div></div>`;
    $('#again').onclick = () => { sessionStorage.removeItem(key); route(); };
    bindSub();
    return;
  }
  const q = st.items[st.i];
  const answered = st.picked !== null;
  app.innerHTML = head + `
    <p class="muted">المجموعة ${g + 1} من ${st.groups} · السؤال <b>${st.i + 1}</b> من ${st.items.length} · الدرجة ${st.score}</p>
    <div class="progress"><div style="width:${(st.i / st.items.length) * 100}%"></div></div>
    <div class="card quiz">
      <p class="muted">${esc(q.subject || '')}</p>
      <p class="qtext">${esc(q.text)}</p>
      ${q.image ? `<img class="qimg" src="${esc(q.image)}" alt="">` : ''}
      <div class="opts">${q.options.map((o, i) => {
        let cls = '';
        if (answered && o.id === q.correct) cls = 'right';
        else if (answered && o.id === st.picked) cls = 'wrong';
        return `<button class="opt ${cls}" data-o="${o.id}" ${answered ? 'disabled' : ''}><b>${LETTERS[i]}</b> <bdi dir="auto">${esc(o.text)}</bdi></button>`;
      }).join('')}</div>
      ${answered ? `<div class="row"><b>${st.picked === q.correct ? '✓ إجابة صحيحة' : '✗ إجابة خاطئة'}</b><span class="spacer"></span>
        <button class="ok" id="next">${st.i + 1 < st.items.length ? 'السؤال التالي' : 'إنهاء المجموعة'}</button></div>` : ''}
    </div>`;
  bindSub();
  $$('.opt').forEach((b) => (b.onclick = () => {
    if (st.picked !== null) return;
    st.picked = Number(b.dataset.o);
    if (st.picked === q.correct) st.score++;
    save(); route();
  }));
  if ($('#next')) $('#next').onclick = () => { st.i++; st.picked = null; save(); route(); };
}

// ---------- إضافة أسئلة من أي شخص (برمز المساهمة) ----------
const CONTRIB_PROMPT = `أرفقت لك ملف أسئلة اختبار التحصيلي (رياضيات، فيزياء، كيمياء، أحياء).
استخرج كل أسئلة الاختيار من متعدد الموجودة فيه، وأعدها في كتلة كود JSON واحدة فقط بهذا الشكل بالضبط:

{"questions":[{"page":1,"subject":"الرياضيات","topic":"الموضوع","text":"نص السؤال","options":["أ","ب","ج","د"],"answer":"ب","verified_answer":"ب","evidence":"سطر يبرهن الإجابة","issue":null}]}

القواعد:
- subject واحدة من: الرياضيات، الفيزياء، الكيمياء، الأحياء.
- انسخ نص السؤال والخيارات كما هي، وصحح اتجاه الرموز الرياضية، واكتب الصيغ بالرموز (² √) لا بـ LaTeX.
- إذا كان نص السؤال غير واضح فأعد صياغته بوضوح دون تغيير المعنى، واكتب في issue: "أعيدت الصياغة".
- options أربعة خيارات بترتيب أ ب ج د. الخيار الفارغ اكتبه "" ولا تخترع خياراً.
- answer: حرف الإجابة كما في الملف (أ/ب/ج/د) أو null.
- verified_answer: حلّ السؤال بنفسك واكتب حرف الإجابة الصحيحة، أو null إذا لم تكن متأكداً. لا تخمّن.
- evidence: سطر يبرهن الإجابة.
- issue: أي مشكلة (نص ناقص، يعتمد على رسم، تعارض بين إجابة الملف وحلك) أو null.
- تجاهل الغلاف والإعلانات. إذا كان الملف طويلاً فأكمل حتى آخر سؤال ولو على أكثر من رد.`;

function extractJson(text) {
  const fenced = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]);
  const chunks = fenced.length ? fenced : [text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)];
  const out = [];
  for (const c of chunks) {
    try {
      const d = JSON.parse(c.trim());
      out.push(...(Array.isArray(d) ? d : d.questions || []));
    } catch { /* نتجاهل الكتل غير الصالحة */ }
  }
  return out;
}

function viewContribute(params) {
  renderNav();
  const saved = JSON.parse(localStorage.getItem('contrib') || '{}');
  app.innerHTML = `
    <h1>إضافة أسئلة للمكتبة</h1>
    <div class="card">
      <h2>الطريقة</h2>
      <ol>
        <li>افتح Claude (claude.ai أو التطبيق) وارفع ملف الأسئلة PDF.</li>
        <li>اضغط «نسخ النص» تحت، والصقه لـ Claude مع الملف وأرسل.</li>
        <li>انسخ رد Claude كاملاً والصقه في المربع الأخير، ثم اضغط «إرسال».</li>
      </ol>
      <p class="muted">الأسئلة المكررة تُحذف تلقائياً، والباقي يراجعه صاحب المنصة قبل أن يظهر للطلاب.</p>
    </div>
    <div class="card">
      <div class="row"><h2>النص الجاهز لـ Claude</h2><span class="spacer"></span><button id="copyP">نسخ النص</button></div>
      <pre class="prompt">${esc(CONTRIB_PROMPT)}</pre>
    </div>
    <form class="card" id="cf">
      <label><span>رمز المساهمة</span><input name="code" required dir="ltr" value="${esc(params.get('code') || saved.code || '')}"></label>
      <label><span>اسمك</span><input name="name" required value="${esc(saved.name || '')}"></label>
      <label><span>اسم الملف أو مصدره</span><input name="source" placeholder="مثال: تجميع أبدع - السبت"></label>
      <label><span>رد Claude (الصقه هنا كاملاً)</span><textarea name="reply" rows="8" required dir="auto"></textarea></label>
      <button class="ok" id="send">إرسال</button>
      <div id="cLog"></div>
    </form>`;
  $('#copyP').onclick = async (e) => {
    try { await navigator.clipboard.writeText(CONTRIB_PROMPT); e.target.textContent = 'تم النسخ ✓'; }
    catch { flash('انسخ النص يدوياً بالضغط المطول'); }
  };
  $('#cf').onsubmit = (e) => {
    e.preventDefault();
    busy($('#send'), async () => {
      const f = Object.fromEntries(new FormData(e.target));
      const list = extractJson(f.reply);
      if (!list.length) throw new Error('ما لقيت أسئلة في النص. تأكد أنك نسخت رد Claude كاملاً (الجزء اللي فيه { "questions" ...).');
      localStorage.setItem('contrib', JSON.stringify({ code: f.code, name: f.name }));
      let done = 0;
      const errors = [];
      for (let i = 0; i < list.length; i += 10) {
        const r = await api('POST', '/api/contribute', { code: f.code, name: f.name, source: f.source, questions: list.slice(i, i + 10) });
        done += r.imported;
        errors.push(...r.errors);
        $('#cLog').innerHTML = `<div class="msg info">تم إرسال ${done} من ${list.length}…</div>`;
      }
      $('#cLog').innerHTML = `<div class="msg ok">شكراً! وصل ${done} سؤالاً للمراجعة.${errors.length ? '<br>' + errors.map(esc).join('<br>') : ''}</div>`;
      e.target.reply.value = '';
    });
  };
}

// ---------- المراجعة والبنك ----------
async function viewReview(params) {
  const qs = new URLSearchParams(params);
  qs.set('limit', '100');
  const r = await api('GET', '/api/admin/questions?' + qs);
  sessionStorage.setItem('reviewList', JSON.stringify(r.items.map((x) => x.id)));
  sessionStorage.setItem('reviewBack', location.hash);
  const opt = (v, cur, label) => `<option value="${esc(v)}" ${cur === v ? 'selected' : ''}>${esc(label)}</option>`;
  const offset = Number(params.get('offset') || 0);
  app.innerHTML = `
    <div class="row"><h1>المراجعة وبنك الأسئلة</h1><span class="spacer"></span>
      <a class="btn ghost" href="#/q/new">+ سؤال يدوي</a>
      <button class="ok" id="approveAll">اعتماد كل الأسئلة المؤهلة</button></div>
    <form class="card row inline" id="flt">
      <input name="q" placeholder="بحث في النص أو رقم السؤال" value="${esc(params.get('q') || '')}" style="flex:1;min-width:180px">
      <select name="status"><option value="">كل الحالات</option>${Object.keys(STATUS_AR).map((k) => opt(k, params.get('status'), STATUS_AR[k])).join('')}</select>
      <select name="subject"><option value="">كل المواد</option>${[...new Set([...SUBJECTS, ...r.subjects])].map((s) => opt(s, params.get('subject'), s)).join('')}</select>
      ${params.get('file_id') ? `<input type="hidden" name="file_id" value="${esc(params.get('file_id'))}"><span class="badge">ملف ${esc(params.get('file_id'))}</span>` : ''}
      <button>تصفية</button>
    </form>
    <p class="muted">${r.total} سؤالاً${r.total > 100 ? ` — عرض ${offset + 1} إلى ${Math.min(offset + 100, r.total)}` : ''}</p>
    <div class="table-wrap"><table>
      <tr><th>الرقم</th><th>السؤال</th><th>المادة</th><th>المصدر</th><th>الحالة</th><th>ملاحظة</th></tr>
      ${r.items.map((q) => `<tr class="click" data-id="${q.id}">
        <td>${esc(q.code)}</td><td>${esc(q.text.slice(0, 110))}${q.text.length > 110 ? '…' : ''}${q.image_key ? ' 🖼' : ''}</td>
        <td>${esc(q.subject || '')}</td><td class="muted">${esc(q.file_name || 'يدوي')}${q.page ? ' ص' + q.page : ''}</td>
        <td>${badge(q.status)}</td><td class="muted">${esc(q.issue || '')}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">لا توجد أسئلة.</td></tr>'}
    </table></div>
    <div class="row" style="margin-top:1rem">
      ${offset > 0 ? `<button class="ghost" data-off="${offset - 100}">السابق</button>` : ''}
      ${offset + 100 < r.total ? `<button class="ghost" data-off="${offset + 100}">التالي</button>` : ''}
    </div>`;
  $('#flt').onsubmit = (e) => {
    e.preventDefault();
    const p = new URLSearchParams([...new FormData(e.target)].filter(([, v]) => v));
    location.hash = '#/review?' + p;
  };
  $$('tr.click').forEach((tr) => (tr.onclick = () => (location.hash = '#/q/' + tr.dataset.id)));
  $$('[data-off]').forEach((b) => (b.onclick = () => { params.set('offset', b.dataset.off); location.hash = '#/review?' + params; }));
  $('#approveAll').onclick = (e) => busy(e.target, async () => {
    if (!(await confirmBox('اعتماد كل الأسئلة المؤهلة (التي اجتازت فحوص الجودة وإجابتها متحقق منها بدليل)؟'))) return;
    const r2 = await api('POST', '/api/admin/questions/approve-eligible');
    flash(`تم اعتماد ${r2.approved} سؤالاً`, 'ok');
    setTimeout(route, 800);
  });
}

// ---------- محرر السؤال ----------
async function viewEditor(id) {
  const isNew = id === 'new';
  const q = isNew ? { text: '', options: [{}, {}, {}, {}], status: 'pending', log: [], duplicates: [] } : await api('GET', '/api/admin/questions/' + id);
  const list = JSON.parse(sessionStorage.getItem('reviewList') || '[]');
  const pos = list.indexOf(Number(id));
  const nextId = pos >= 0 ? list[pos + 1] : null;
  const prevId = pos > 0 ? list[pos - 1] : null;
  const back = sessionStorage.getItem('reviewBack') || '#/review';
  const letterOf = (oid) => { const i = q.options.findIndex((o) => o.id === oid); return i >= 0 ? LETTERS[i] : '—'; };
  const isPdf = q.file && /pdf/i.test(q.file.mime) && q.page;

  app.innerHTML = `
    <div class="row"><a href="${esc(back)}">→ رجوع للقائمة</a><span class="spacer"></span>
      ${prevId ? `<a class="btn ghost small" href="#/q/${prevId}">السابق</a>` : ''}
      ${nextId ? `<a class="btn ghost small" href="#/q/${nextId}">التالي</a>` : ''}</div>
    <h1>${isNew ? 'سؤال جديد' : esc(q.code)} ${isNew ? '' : badge(q.status)}</h1>
    ${q.issue ? `<div class="msg error">${esc(q.issue)}</div>` : ''}
    <div class="editor">
      <form class="card" id="qf">
        <label><span>نص السؤال</span><textarea name="text" required>${esc(q.text)}</textarea></label>
        <div class="row">
          <label style="flex:1"><span>المادة</span><input name="subject" list="subjects" value="${esc(q.subject || '')}"></label>
          <label style="flex:1"><span>الموضوع</span><input name="topic" value="${esc(q.topic || '')}"></label>
          <label style="flex:1"><span>الصعوبة</span><select name="difficulty">${['', 'سهل', 'متوسط', 'صعب'].map((d) => `<option ${q.difficulty === d ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
        </div>
        <datalist id="subjects">${SUBJECTS.map((s) => `<option value="${s}">`).join('')}</datalist>
        <div><span class="muted">الخيارات — حدد الإجابة النهائية المعتمدة بالدائرة</span></div>
        <div id="opts"></div>
        <button type="button" class="ghost small" id="addOpt">+ خيار</button>
        ${isNew ? '' : `<p class="muted">إجابة الملزمة: <b>${letterOf(q.source_answer_option_id)}</b> · إجابة التحقق العلمي: <b>${letterOf(q.verified_answer_option_id)}</b>${q.confidence != null ? ` · الثقة: ${Math.round(q.confidence * 100)}%` : ''}</p>`}
        <label><span>الدليل العلمي</span><textarea name="evidence" style="min-height:3em">${esc(q.evidence || '')}</textarea></label>
        <label><span>المرجع</span><input name="reference" value="${esc(q.reference || '')}"></label>
        <label><span>ملاحظات المراجعة</span><input name="issue" value="${esc(q.issue || '')}"></label>
        <div class="row">
          <button>حفظ</button>
          ${isNew ? '' : `<button type="button" class="ok" data-st="approved">حفظ واعتماد</button>
          <button type="button" class="ghost" data-st="needs_review">يحتاج مراجعة</button>
          <button type="button" class="ghost" data-st="rejected">رفض</button>
          <span class="spacer"></span><button type="button" class="danger small" id="delQ">حذف</button>`}
        </div>
      </form>
      <div>
        ${isNew ? '' : `<div class="card"><h2>صورة السؤال</h2>
          ${q.image_key ? `<img class="qimg" src="/files/img/${esc(q.image_key)}" alt=""><button class="ghost small" id="rmImg">إزالة الصورة</button>` : '<p class="muted">لا توجد صورة. للأسئلة التي فيها رسم أو جدول، حدد منطقة من الصفحة أدناه واحفظها.</p>'}
        </div>`}
        ${isPdf ? `<div class="card"><div class="row"><h2 style="margin:0">المصدر: ${esc(q.file.name)} — صفحة ${q.page}</h2></div>
          <p class="muted">اسحب على الصفحة لتحديد منطقة، ثم احفظها كصورة للسؤال.</p>
          <div class="pagebox" id="pagebox"><p class="muted" style="padding:1rem">جارٍ عرض الصفحة…</p></div>
          <div class="row" style="margin-top:.5rem"><button class="small" id="saveCrop" disabled>حفظ التحديد كصورة للسؤال</button><button class="small ghost" id="saveFull">استخدام الصفحة كاملة</button></div></div>` : ''}
        ${q.duplicates.length ? `<div class="card"><h2>نسخ مطابقة</h2>${q.duplicates.map((d) => `<p><a href="#/q/${d.id}">${esc(d.code)}</a> ${badge(d.status)} ${d.page ? 'ص' + d.page : ''}</p>`).join('')}</div>` : ''}
        ${q.log.length ? `<div class="card"><h2>سجل التعديلات</h2><table>${q.log.map((l) => `<tr><td>${esc(ACTION_AR[l.action] || l.action)}</td><td class="muted">${esc(l.who || '')}</td><td class="muted">${fmtDate(l.at)}</td></tr>`).join('')}</table></div>` : ''}
      </div>
    </div>`;

  // الخيارات
  const opts = q.options.map((o) => ({ id: o.id, text: o.text || '' }));
  let finalIdx = q.options.findIndex((o) => o.id && o.id === q.final_answer_option_id);
  const drawOpts = () => {
    $('#opts').innerHTML = opts.map((o, i) => `<div class="option-row">
      <input type="radio" name="final" value="${i}" ${i === finalIdx ? 'checked' : ''} title="الإجابة الصحيحة">
      <b>${LETTERS[i] || i + 1}</b><input data-i="${i}" value="${esc(o.text)}" placeholder="نص الخيار">
      <button type="button" class="ghost small" data-rm="${i}" title="حذف الخيار">✕</button></div>`).join('');
    $$('#opts input[data-i]').forEach((inp) => (inp.oninput = () => (opts[inp.dataset.i].text = inp.value)));
    $$('#opts input[type=radio]').forEach((r) => (r.onchange = () => (finalIdx = Number(r.value))));
    $$('#opts [data-rm]').forEach((b) => (b.onclick = () => {
      const i = Number(b.dataset.rm);
      opts.splice(i, 1);
      if (finalIdx === i) finalIdx = -1; else if (finalIdx > i) finalIdx--;
      drawOpts();
    }));
  };
  drawOpts();
  $('#addOpt').onclick = () => { if (opts.length < 6) { opts.push({ text: '' }); drawOpts(); } };

  const save = async () => {
    const d = Object.fromEntries(new FormData($('#qf')));
    const payload = { ...d, options: opts, final_answer_index: finalIdx >= 0 ? finalIdx : null };
    return isNew ? api('POST', '/api/admin/questions', payload) : api('PUT', '/api/admin/questions/' + q.id, payload);
  };
  $('#qf').onsubmit = (e) => {
    e.preventDefault();
    busy($('button', e.target), async () => {
      const s = await save();
      if (isNew) location.hash = '#/q/' + s.id; else { flash('تم الحفظ', 'ok'); setTimeout(route, 600); }
    });
  };
  $$('[data-st]').forEach((b) => (b.onclick = () => busy(b, async () => {
    if (!$('#qf').reportValidity()) return;
    await save();
    await api('POST', `/api/admin/questions/${q.id}/status`, { status: b.dataset.st });
    if (nextId) location.hash = '#/q/' + nextId; else location.hash = back;
  })));
  if ($('#delQ')) $('#delQ').onclick = async (e) => {
    if (!(await confirmBox('حذف السؤال نهائياً؟ يُفضّل «رفض» للاحتفاظ بالسجل.', 'حذف', true))) return;
    busy(e.target, async () => { await api('DELETE', '/api/admin/questions/' + q.id); location.hash = back; });
  };
  if ($('#rmImg')) $('#rmImg').onclick = (e) => busy(e.target, async () => { await api('DELETE', `/api/admin/questions/${q.id}/image`); route(); });
  if (isPdf) setupCrop(q);
}

async function setupCrop(q) {
  const box = $('#pagebox');
  try {
    const doc = await openPdf('/files/doc/' + q.file.id);
    const page = await doc.getPage(q.page);
    const vp = page.getViewport({ scale: 2 });
    const canvas = document.createElement('canvas');
    canvas.width = vp.width; canvas.height = vp.height;
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
    box.innerHTML = '';
    box.append(canvas);
    const sel = document.createElement('div');
    sel.className = 'sel hidden';
    box.append(sel);
    let start = null; let rect = null;
    const pt = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height }; };
    canvas.onpointerdown = (e) => { start = pt(e); canvas.setPointerCapture(e.pointerId); };
    canvas.onpointermove = (e) => {
      if (!start) return;
      const p = pt(e);
      rect = { x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y), cw: p.w, ch: p.h };
      Object.assign(sel.style, { left: rect.x + canvas.offsetLeft + 'px', top: rect.y + canvas.offsetTop + 'px', width: rect.w + 'px', height: rect.h + 'px' });
      sel.classList.remove('hidden');
    };
    canvas.onpointerup = () => { start = null; $('#saveCrop').disabled = !(rect && rect.w > 10 && rect.h > 10); };
    const upload = async (sx, sy, sw, sh) => {
      const out = document.createElement('canvas');
      const scale = Math.min(1, 1400 / sw);
      out.width = Math.round(sw * scale); out.height = Math.round(sh * scale);
      out.getContext('2d').drawImage(canvas, sx, sy, sw, sh, 0, 0, out.width, out.height);
      const blob = await new Promise((r) => out.toBlob(r, 'image/jpeg', 0.85));
      await api('PUT', `/api/admin/questions/${q.id}/image`, blob, 'image/jpeg');
      route();
    };
    $('#saveCrop').onclick = (e) => busy(e.target, () => {
      const kx = canvas.width / rect.cw; const ky = canvas.height / rect.ch;
      return upload(rect.x * kx, rect.y * ky, rect.w * kx, rect.h * ky);
    });
    $('#saveFull').onclick = (e) => busy(e.target, () => upload(0, 0, canvas.width, canvas.height));
  } catch (e) {
    box.innerHTML = `<p class="msg error">تعذر عرض الصفحة: ${esc(e.message)}</p>`;
  }
}

// ---------- الاختبارات ----------
async function viewTests() {
  const [tests, qs] = await Promise.all([api('GET', '/api/admin/tests'), api('GET', '/api/admin/questions?status=approved&limit=1')]);
  app.innerHTML = `
    <h1>مولّد الاختبارات</h1>
    <form class="card" id="tf">
      <h2>اختبار جديد</h2>
      <p class="muted">يسحب من الأسئلة المعتمدة فقط (${qs.total} سؤالاً معتمداً الآن). تُخلط الأسئلة والخيارات في كل نموذج، ويُحسب مفتاح كل نموذج من المعرّف الثابت للإجابة الصحيحة.</p>
      <div class="row">
        <label style="flex:2"><span>عنوان الاختبار</span><input name="title" value="اختبار تحصيلي ${tests.length + 1}"></label>
        <label style="flex:1"><span>عدد الأسئلة</span><input name="count" type="number" min="1" max="200" value="50"></label>
        <label style="flex:1"><span>عدد النماذج</span><input name="forms" type="number" min="1" max="10" value="3"></label>
      </div>
      <div class="row"><span class="muted">المواد (اتركها فارغة للكل):</span>
        ${[...new Set([...SUBJECTS, ...qs.subjects])].map((s) => `<label class="row" style="margin:0"><input type="checkbox" name="subjects" value="${esc(s)}" style="width:auto"> ${esc(s)}</label>`).join('')}</div>
      <button>إنشاء الاختبار</button>
    </form>
    <div class="table-wrap"><table>
      <tr><th>الاختبار</th><th>الأسئلة</th><th>النماذج</th><th>الحالة</th><th>محاولات مسلّمة</th><th>التاريخ</th></tr>
      ${tests.map((t) => `<tr class="click" data-id="${t.id}"><td>${esc(t.title)}</td><td>${t.question_count}</td><td>${t.forms}</td>
        <td>${t.published ? '<span class="badge approved">منشور للطلاب</span>' : '<span class="badge pending">غير منشور</span>'}</td><td>${t.submissions}</td><td class="muted">${fmtDate(t.created_at)}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">لا توجد اختبارات بعد.</td></tr>'}
    </table></div>`;
  $('#tf').onsubmit = (e) => {
    e.preventDefault();
    busy($('button', e.target), async () => {
      const fd = new FormData(e.target);
      const r = await api('POST', '/api/admin/tests', { title: fd.get('title'), count: Number(fd.get('count')), forms: Number(fd.get('forms')), subjects: fd.getAll('subjects') });
      location.hash = '#/tests/' + r.id;
    });
  };
  $$('tr.click').forEach((tr) => (tr.onclick = () => (location.hash = '#/tests/' + tr.dataset.id)));
}

async function viewTest(id) {
  const t = await api('GET', '/api/admin/tests/' + id);
  let cur = 0;
  app.innerHTML = `
    <a href="#/tests">→ كل الاختبارات</a>
    <div class="row"><h1>${esc(t.title)}</h1><span class="spacer"></span>
      <button class="${t.published ? 'ghost' : 'ok'}" id="pub">${t.published ? 'إلغاء النشر' : 'نشر للطلاب'}</button>
      <button class="ghost" id="addForm">+ نموذج</button>
      <button class="danger" id="delT">حذف</button></div>
    <div class="tabs" id="tabs">${t.forms.map((f, i) => `<button data-i="${i}">نموذج ${f.label}</button>`).join('')}</div>
    <div class="card row">
      <b>تصدير النموذج المحدد:</b>
      <button class="small" data-x="test-docx">الاختبار Word</button>
      <button class="small" data-x="key-docx">المفتاح Word</button>
      <button class="small ghost" data-x="test-pdf">الاختبار PDF</button>
      <button class="small ghost" data-x="key-pdf">المفتاح PDF</button>
    </div>
    <div id="formView"></div>
    <div class="card"><h2>نتائج الطلاب</h2>
      ${t.attempts.length ? `<table><tr><th>الطالب</th><th>النموذج</th><th>الدرجة</th><th>التسليم</th></tr>${t.attempts.map((a) => `<tr><td>${esc(a.display_name)}</td><td>${a.label}</td><td>${a.submitted_at ? `${a.score} / ${a.total}` : 'قيد الحل'}</td><td class="muted">${fmtDate(a.submitted_at)}</td></tr>`).join('')}</table>` : '<p class="muted">لا توجد محاولات بعد.</p>'}
    </div>`;
  const draw = () => {
    $$('#tabs button').forEach((b, i) => b.classList.toggle('active', i === cur));
    const f = t.forms[cur];
    $('#formView').innerHTML = `
      <div class="card"><h2>مفتاح نموذج ${f.label}</h2><p>${f.key.map((k) => `${k.n}-${k.letter}`).join(' &nbsp; ')}</p></div>
      ${f.questions.map((q) => `<div class="q"><div class="qt">${q.n}. ${esc(q.text)} <span class="muted">(${esc(q.code)})</span></div>
        ${q.image ? `<img class="qimg" src="${esc(q.image)}" alt="">` : ''}
        ${q.options.map((o) => `<label class="opt ${o.id === q.correct ? 'right' : ''}">${o.letter}) ${esc(o.text)}</label>`).join('')}</div>`).join('')}`;
  };
  $$('#tabs button').forEach((b) => (b.onclick = () => { cur = Number(b.dataset.i); draw(); }));
  draw();
  $('#pub').onclick = (e) => busy(e.target, async () => { await api('POST', `/api/admin/tests/${id}/publish`, { published: !t.published }); route(); });
  $('#addForm').onclick = (e) => busy(e.target, async () => { await api('POST', `/api/admin/tests/${id}/forms`); route(); });
  $('#delT').onclick = async (e) => {
    if (!(await confirmBox('حذف الاختبار بكل نماذجه ونتائجه؟', 'حذف', true))) return;
    busy(e.target, async () => { await api('DELETE', '/api/admin/tests/' + id); location.hash = '#/tests'; });
  };
  $$('[data-x]').forEach((b) => (b.onclick = () => busy(b, async () => {
    const [what, fmt] = b.dataset.x.split('-');
    const f = t.forms[cur];
    if (fmt === 'docx') await exportDocx(t, f, what === 'key');
    else printPdf(t, f, what === 'key');
  })));
}

// ---------- التصدير ----------
function printPdf(t, f, isKey) {
  const w = window.open('', '_blank');
  if (!w) throw new Error('اسمح بالنوافذ المنبثقة لهذا الموقع');
  const body = isKey
    ? `<table class="key"><tr><th>رقم السؤال</th><th>الإجابة</th><th>رقم السؤال</th><th>الإجابة</th></tr>${chunkPairs(f.key).map(([a, b]) => `<tr><td>${a.n}</td><td>${a.letter}</td><td>${b ? b.n : ''}</td><td>${b ? b.letter : ''}</td></tr>`).join('')}</table>`
    : f.questions.map((q) => `<div class="q"><b>${q.n}. ${esc(q.text)}</b>${q.image ? `<br><img src="${esc(q.image)}">` : ''}
        <div class="opts">${q.options.map((o) => `<span>${o.letter}) ${esc(o.text)}</span>`).join('')}</div></div>`).join('');
  w.document.write(`<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(t.title)} — نموذج ${f.label}${isKey ? ' — مفتاح الإجابة' : ''}</title>
    <style>body{font-family:"Segoe UI",Tahoma,"Noto Sans Arabic",sans-serif;margin:1.5cm;line-height:1.6;color:#000}
    h1{font-size:18pt;text-align:center;margin:0}.sub{text-align:center;margin-bottom:1em}
    .q{break-inside:avoid;margin-bottom:.9em}.q img{max-width:9cm;max-height:6cm;margin:.3em 0}
    .opts{display:grid;grid-template-columns:1fr 1fr;gap:.1em 1em;padding-right:1em}
    .key{border-collapse:collapse;width:100%}.key td,.key th{border:1px solid #000;padding:4px;text-align:center}
    .info{display:flex;justify-content:space-between;border-bottom:1px solid #000;padding-bottom:.5em;margin-bottom:1em}
    @page{size:A4;margin:1.2cm}</style></head><body>
    <h1>${esc(t.title)}</h1><div class="sub">نموذج ${f.label}${isKey ? ' — مفتاح الإجابة' : ''}</div>
    ${isKey ? '' : '<div class="info"><span>الاسم: ....................................</span><span>عدد الأسئلة: ' + f.questions.length + '</span></div>'}
    ${body}<script>Promise.all([...document.images].map(i=>i.complete?1:new Promise(r=>{i.onload=i.onerror=r}))).then(()=>setTimeout(()=>print(),300))<\/script></body></html>`);
  w.document.close();
}
function chunkPairs(arr) {
  const half = Math.ceil(arr.length / 2);
  return arr.slice(0, half).map((a, i) => [a, arr[half + i]]);
}

async function exportDocx(t, f, isKey) {
  const D = window.docx;
  if (!D) throw new Error('مكتبة Word لم تُحمّل بعد، أعد المحاولة');
  const P = (text, opts = {}) => new D.Paragraph({ bidirectional: true, alignment: opts.center ? D.AlignmentType.CENTER : D.AlignmentType.RIGHT, spacing: { after: opts.after ?? 80 },
    children: [new D.TextRun({ text, rightToLeft: true, bold: !!opts.bold, size: opts.size || 24, font: 'Arial' })] });
  const children = [P(t.title, { center: true, bold: true, size: 32 }), P(`نموذج ${f.label}${isKey ? ' — مفتاح الإجابة' : ''}`, { center: true, after: 240 })];
  if (isKey) {
    const cell = (s, bold) => new D.TableCell({ children: [P(String(s), { center: true, bold })] });
    const rows = [new D.TableRow({ children: ['رقم السؤال', 'الإجابة', 'رقم السؤال', 'الإجابة'].map((h) => cell(h, true)) })];
    for (const [a, b] of chunkPairs(f.key)) rows.push(new D.TableRow({ children: [cell(a.n), cell(a.letter), cell(b ? b.n : ''), cell(b ? b.letter : '')] }));
    children.push(new D.Table({ rows, width: { size: 100, type: D.WidthType.PERCENTAGE }, visuallyRightToLeft: true }));
  } else {
    children.push(P('الاسم: ..............................................        عدد الأسئلة: ' + f.questions.length, { after: 240 }));
    for (const q of f.questions) {
      children.push(P(`${q.n}. ${q.text}`, { bold: true }));
      if (q.image) {
        const buf = await (await fetch(q.image)).arrayBuffer();
        const bmp = await createImageBitmap(new Blob([buf]));
        const width = Math.min(360, bmp.width);
        children.push(new D.Paragraph({ alignment: D.AlignmentType.CENTER, children: [new D.ImageRun({ type: 'jpg', data: buf, transformation: { width, height: Math.round(bmp.height * width / bmp.width) } })] }));
      }
      q.options.forEach((o, i) => children.push(P(`    ${o.letter}) ${o.text}`, { after: i === q.options.length - 1 ? 200 : 20 })));
    }
  }
  const doc = new D.Document({ sections: [{ properties: { page: { margin: { top: 900, bottom: 900, left: 900, right: 900 } } }, children }] });
  const blob = await D.Packer.toBlob(doc);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${t.title} - نموذج ${f.label}${isKey ? ' - مفتاح' : ''}.docx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------- الإعدادات ----------
async function viewSettings() {
  const s = await api('GET', '/api/admin/settings');
  app.innerHTML = `
    <h1>الطلاب والإعدادات</h1>
    <div class="card"><h2>رمز الدعوة للطلاب</h2>
      <p class="muted">أعطِ هذا الرمز لمن تريد أن يسجل كطالب. غيّره متى شئت لإيقاف التسجيل بالرمز القديم.</p>
      <div class="row"><code style="font-size:1.4rem" dir="ltr">${esc(s.invite_code)}</code><button class="ghost" id="newInv">رمز جديد</button></div></div>
    <div class="card"><h2>رابط إضافة الأسئلة</h2>
      <p class="muted">أرسل هذا الرابط لأي شخص عنده Claude ليضيف ملفات أسئلة. ما يضيفه يصلك في «مراجعة سريعة» ولا يظهر للطلاب إلا بعد موافقتك. غيّر الرمز لإيقاف الرابط القديم.</p>
      <p dir="ltr"><code id="cLink">${esc(location.origin + '/#/contribute?code=' + s.contrib_code)}</code></p>
      <div class="row"><button id="copyC">نسخ الرابط</button><button class="ghost" id="newC">رمز جديد</button></div></div>
    <div class="card"><h2>محرك المعالجة التلقائية</h2>
      <p>${s.ai_provider === 'gemini' ? '<span class="badge approved">Gemini المجاني مفعّل</span>' : s.ai_ready ? '<span class="badge approved">Claude API مفعّل</span>' : '<span class="badge needs_review">لم يُضف مفتاح بعد</span>'}</p>
      <p class="muted">يضاف المفتاح في Cloudflare فقط (Workers ← tahsili-center ← Settings ← Variables and Secrets ← اسم GEMINI_API_KEY نوع Secret). لا تلصقه في أي محادثة.</p>
      <label class="${s.ai_provider === 'claude' ? '' : 'hidden'}"><span>النموذج</span><select id="aiModel">${s.ai_models.map((m) => `<option value="${m}" ${m === s.ai_model ? 'selected' : ''}>${m === 'claude-opus-5-5' ? 'Opus 5.5 (أدق، حوالي 1$ لملف 70 صفحة)' : 'Sonnet 5.5 (أرخص، حوالي 0.5$)'}</option>`).join('')}</select></label>
    </div>
    <div class="table-wrap"><table><tr><th>الاسم</th><th>المستخدم</th><th>الدور</th><th>التسجيل</th><th></th></tr>
      ${s.users.map((u) => `<tr><td>${esc(u.display_name)}</td><td dir="ltr">${esc(u.username)}</td><td>${u.role === 'admin' ? 'مدير' : 'طالب'}</td><td class="muted">${fmtDate(u.created_at)}</td>
        <td>${u.role === 'student' ? `<button class="small ghost" data-del="${u.id}">حذف</button>` : ''}</td></tr>`).join('')}</table></div>`;
  $('#copyC').onclick = async (e) => { try { await navigator.clipboard.writeText($('#cLink').textContent); e.target.textContent = 'تم النسخ ✓'; } catch { flash('انسخ الرابط يدوياً'); } };
  $('#newC').onclick = (e) => busy(e.target, async () => { if (await confirmBox('إنشاء رمز جديد؟ الرابط القديم سيتوقف.')) { await api('POST', '/api/admin/settings/contrib'); route(); } });
  $('#newInv').onclick = (e) => busy(e.target, async () => { await api('POST', '/api/admin/settings/invite'); route(); });
  $('#aiModel').onchange = async (e) => { try { await api('PUT', '/api/admin/settings/ai-model', { model: e.target.value }); flash('تم حفظ النموذج', 'ok'); } catch (err) { flash(err.message); } };
  $$('[data-del]').forEach((b) => (b.onclick = async () => {
    if (!(await confirmBox('حذف حساب الطالب ونتائجه؟', 'حذف', true))) return;
    busy(b, async () => { await api('DELETE', '/api/admin/users/' + b.dataset.del); route(); });
  }));
}

// ---------- الطالب ----------
async function viewStudentHome() {
  const tests = await api('GET', '/api/tests');
  app.innerHTML = `<h1>الاختبارات المتاحة</h1>
    ${tests.map((t) => `<div class="card row"><div><b>${esc(t.title)}</b><div class="muted">${t.question_count} سؤالاً</div></div><span class="spacer"></span>
      ${t.last_score != null ? `<span class="badge approved">آخر درجة: ${t.last_score} / ${t.question_count}</span>` : ''}
      ${t.attempt_id && !t.in_progress ? `<a class="btn ghost" href="#/take/${t.attempt_id}">مراجعة الحل</a>` : ''}
      <button data-start="${t.id}">${t.in_progress ? 'متابعة الحل' : t.attempt_id ? 'إعادة المحاولة' : 'ابدأ الاختبار'}</button></div>`).join('') || '<p class="muted">لا توجد اختبارات منشورة بعد.</p>'}`;
  $$('[data-start]').forEach((b) => (b.onclick = () => busy(b, async () => {
    const r = await api('POST', `/api/tests/${b.dataset.start}/start`);
    location.hash = '#/take/' + r.attempt_id;
  })));
}

async function viewTake(id) {
  const a = await api('GET', '/api/attempts/' + id);
  const done = !!a.submitted_at;
  const answers = a.answers || {};
  const answered = () => Object.keys(answers).length;
  app.innerHTML = `
    <a href="#/">→ رجوع</a>
    <h1>${esc(a.title)} <span class="muted">— نموذج ${esc(a.label)}</span></h1>
    ${done ? `<div class="msg ok">درجتك: <b>${a.score} / ${a.total}</b> (${Math.round((a.score / a.total) * 100)}%)</div>` : '<p class="muted">تُحفظ إجاباتك تلقائياً، ويمكنك الإكمال لاحقاً.</p>'}
    ${a.questions.map((q) => `<div class="q"><div class="qt">${q.n}. ${esc(q.text)}</div>
      ${q.image ? `<img class="qimg" src="${esc(q.image)}" alt="">` : ''}
      ${q.options.map((o) => {
        const picked = Number(answers[q.id]) === o.id;
        const cls = done ? (o.id === q.correct ? 'right' : picked ? 'wrong' : '') : '';
        return `<label class="opt ${cls}"><input type="radio" name="q${q.id}" value="${o.id}" data-q="${q.id}" ${picked ? 'checked' : ''} ${done ? 'disabled' : ''}> ${o.letter}) ${esc(o.text)}</label>`;
      }).join('')}</div>`).join('')}
    ${done ? '' : `<div class="sticky-bar"><span id="prog"></span><span class="spacer"></span><span class="muted" id="saved"></span><button id="submit">تسليم الاختبار</button></div>`}`;
  if (done) return;
  const prog = () => ($('#prog').textContent = `أجبت ${answered()} من ${a.questions.length}`);
  prog();
  let timer = null;
  $$('input[type=radio]').forEach((r) => (r.onchange = () => {
    answers[r.dataset.q] = Number(r.value);
    prog();
    $('#saved').textContent = '';
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try { await api('PUT', '/api/attempts/' + id, { answers }); $('#saved').textContent = 'تم الحفظ'; } catch (e) { $('#saved').textContent = 'تعذر الحفظ'; }
    }, 600);
  }));
  $('#submit').onclick = async (e) => {
    const left = a.questions.length - answered();
    if (!(await confirmBox(left ? `بقي ${left} سؤالاً بلا إجابة. تسليم الاختبار؟` : 'تسليم الاختبار؟ لا يمكن تعديل الإجابات بعده.', 'تسليم'))) return;
    busy(e.target, async () => {
      clearTimeout(timer);
      await api('POST', `/api/attempts/${id}/submit`, { answers });
      route();
    });
  };
}

route();
