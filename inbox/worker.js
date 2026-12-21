// يستقبل ملف PDF (حتى 100 ميجا) بدون تسجيل دخول، على أجزاء كل جزء حتى 10 ميجا
// (حد القيمة الواحدة في KV المجاني 25 ميجا، فنقسّم الملف الكبير).
// الملف الصغير (جزء واحد): يُحفظ كاملًا في inbox/<التاريخ>-<رقم>.
// الملف الكبير: الأجزاء في inbox-part/<رقم>/<0..N-1>، ومفتاح inbox/<التاريخ>-<رقم> يحمل
// البيانات الوصفية فيها parts=N (قيمته نص "parts"). القارئ يجمع الأجزاء بالترتيب.
const ORIGINS = ['https://azz6006a.github.io'];
const MAX = 100 * 1024 * 1024;
const PART_MAX = 10 * 1024 * 1024;
const DAILY_LIMIT = 40;

function cors(req) {
  const o = req.headers.get('Origin');
  return {
    'Access-Control-Allow-Origin': ORIGINS.includes(o) ? o : ORIGINS[0],
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-File-Name, X-Note, X-Upload-Id, X-Part, X-Parts, X-Size',
    'Vary': 'Origin',
  };
}
const reply = (req, status, msg) =>
  new Response(JSON.stringify({ ok: status === 200, message: msg }), {
    status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors(req) },
  });
const clean = (s, n) => {
  try { s = decodeURIComponent(s || ''); } catch { s = ''; }
  return s.replace(/[\u0000-\u001f]/g, '').slice(0, n);
};
const BIG = 'الملف أكبر من 100 ميجا';

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors(req) });
    if (url.pathname !== '/upload' || req.method !== 'POST') return reply(req, 404, 'غير موجود');

    // رفع على أجزاء (الصفحة الجديدة). بدون هذه الرؤوس = جزء واحد (الصفحة القديمة).
    let id = req.headers.get('X-Upload-Id') || '';
    const part = Number(req.headers.get('X-Part') || 0);
    const parts = Number(req.headers.get('X-Parts') || 1);
    const size = Number(req.headers.get('X-Size') || 0);
    if (id && !/^[a-f0-9]{8,32}$/.test(id)) return reply(req, 400, 'طلب غير صالح');
    if (!Number.isInteger(part) || !Number.isInteger(parts) || parts < 1 || part < 0 || part >= parts)
      return reply(req, 400, 'طلب غير صالح');
    if (parts > Math.ceil(MAX / PART_MAX) || size > MAX) return reply(req, 413, BIG);
    if (parts > 1 && !id) return reply(req, 400, 'طلب غير صالح');
    if (!id) id = crypto.randomUUID().replace(/-/g, '').slice(0, 12);

    const limit = parts === 1 ? MAX : PART_MAX;
    const len = Number(req.headers.get('Content-Length') || 0);
    if (len > limit) return reply(req, 413, parts === 1 ? BIG : 'جزء أكبر من المسموح');
    const buf = await req.arrayBuffer();
    if (!buf.byteLength) return reply(req, 400, 'الملف فارغ');
    if (buf.byteLength > limit) return reply(req, 413, BIG);
    if (parts === 1 && buf.byteLength > 25 * 1024 * 1024) return reply(req, 413, 'حدّث الصفحة وجرّب مرة ثانية');

    if (part === 0) {
      const head = new Uint8Array(buf, 0, Math.min(5, buf.byteLength));
      if (String.fromCharCode(...head) !== '%PDF-') return reply(req, 415, 'الملف لازم يكون PDF');
      const day = new Date().toISOString().slice(0, 10);
      const countKey = 'inbox-count/' + day;
      const count = Number((await env.FILES.get(countKey)) || 0);
      if (count >= DAILY_LIMIT) return reply(req, 429, 'وصلنا حد الرفع اليومي، جرّب بكرة');
      await env.FILES.put(countKey, String(count + 1), { expirationTtl: 3 * 86400 });
      if (parts > 1) await env.FILES.put(`inbox-up/${id}`, '1', { expirationTtl: 86400 });
    } else {
      // لازم يكون الجزء الأول وصل قبل
      if (!(await env.FILES.get(`inbox-up/${id}`)))
        return reply(req, 400, 'ابدأ الرفع من جديد');
    }

    const meta = {
      name: clean(req.headers.get('X-File-Name'), 150),
      note: clean(req.headers.get('X-Note'), 300),
      size: parts === 1 ? buf.byteLength : size,
      parts,
      id,
      at: new Date().toISOString(),
    };
    const day = new Date().toISOString().slice(0, 10);
    if (parts === 1) {
      await env.FILES.put(`inbox/${day}-${id}`, buf, { metadata: meta });
      return reply(req, 200, 'تم استلام الملف، شكرًا لك');
    }
    // الأجزاء تُحذف تلقائيًا بعد 60 يومًا إن لم تُعالج
    await env.FILES.put(`inbox-part/${id}/${part}`, buf, { expirationTtl: 60 * 86400 });
    if (part < parts - 1) return reply(req, 200, 'تم استلام جزء');
    await env.FILES.put(`inbox/${day}-${id}`, 'parts', { metadata: meta });
    return reply(req, 200, 'تم استلام الملف، شكرًا لك');
  },
};
