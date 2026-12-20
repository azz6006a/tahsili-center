// يستقبل ملف PDF واحد (حتى 20 ميجا) بدون تسجيل دخول، ويحفظه في KV بمفتاح inbox/<التاريخ>-<رقم عشوائي>.
// Claude يقرأ الملفات الجديدة يوميًّا عبر واجهة Cloudflare ويضيف أسئلتها للموقع.
const ORIGINS = ['https://azz6006a.github.io'];
const MAX = 20 * 1024 * 1024;
const DAILY_LIMIT = 40;

function cors(req) {
  const o = req.headers.get('Origin');
  return {
    'Access-Control-Allow-Origin': ORIGINS.includes(o) ? o : ORIGINS[0],
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-File-Name, X-Note',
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

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors(req) });
    if (url.pathname !== '/upload' || req.method !== 'POST') return reply(req, 404, 'غير موجود');

    const len = Number(req.headers.get('Content-Length') || 0);
    if (len > MAX) return reply(req, 413, 'الملف أكبر من 20 ميجا');
    const buf = await req.arrayBuffer();
    if (!buf.byteLength) return reply(req, 400, 'الملف فارغ');
    if (buf.byteLength > MAX) return reply(req, 413, 'الملف أكبر من 20 ميجا');
    const head = new Uint8Array(buf, 0, Math.min(5, buf.byteLength));
    if (String.fromCharCode(...head) !== '%PDF-') return reply(req, 415, 'الملف لازم يكون PDF');

    const day = new Date().toISOString().slice(0, 10);
    const countKey = 'inbox-count/' + day;
    const count = Number((await env.FILES.get(countKey)) || 0);
    if (count >= DAILY_LIMIT) return reply(req, 429, 'وصلنا حد الرفع اليومي، جرّب بكرة');
    await env.FILES.put(countKey, String(count + 1), { expirationTtl: 3 * 86400 });

    const key = `inbox/${day}-${crypto.randomUUID().slice(0, 8)}`;
    await env.FILES.put(key, buf, {
      metadata: {
        name: clean(req.headers.get('X-File-Name'), 150),
        note: clean(req.headers.get('X-Note'), 300),
        size: buf.byteLength,
        at: new Date().toISOString(),
      },
    });
    return reply(req, 200, 'تم استلام الملف، شكرًا لك');
  },
};
