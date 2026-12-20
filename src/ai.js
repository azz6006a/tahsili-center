// محرك الذكاء الاصطناعي: استخراج الأسئلة من صور الصفحات والتحقق من إجاباتها وإعادة صياغة غير الواضح.
import Anthropic from '@anthropic-ai/sdk';

export const DEFAULT_MODEL = 'claude-opus-5-5';
export const ALLOWED_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5'];
export const SUBJECTS = ['الرياضيات', 'الفيزياء', 'الكيمياء', 'الأحياء'];

const nullableString = { anyOf: [{ type: 'string' }, { type: 'null' }] };

// مخطط الإخراج المنظم: كل حقل مطلوب، والقيم غير المعروفة null
export const EXTRACT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['questions'],
  properties: {
    questions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['page', 'subject', 'topic', 'difficulty', 'text', 'options', 'source_answer', 'verified_answer',
          'evidence', 'reference', 'confidence', 'has_figure', 'issue', 'rephrased_text'],
        properties: {
          page: { type: 'integer' },
          subject: { type: 'string', enum: SUBJECTS },
          topic: { type: 'string' },
          difficulty: { type: 'string', enum: ['سهل', 'متوسط', 'صعب'] },
          text: { type: 'string' },
          options: { type: 'array', items: { type: 'string' } },
          source_answer: nullableString,
          verified_answer: nullableString,
          evidence: nullableString,
          reference: nullableString,
          confidence: { type: 'number' },
          has_figure: { type: 'boolean' },
          issue: nullableString,
          rephrased_text: nullableString,
        },
      },
    },
  },
};

export const SYSTEM_PROMPT = `أنت محرك استخراج ومراجعة لأسئلة اختبار التحصيلي الدراسي في السعودية (رياضيات، فيزياء، كيمياء، أحياء).
ستصلك صور صفحات من ملف أسئلة، ولكل صورة رقم صفحتها. أعد كل سؤال اختيار من متعدد تجده، بالترتيب، وفق المخطط.

قواعد الاستخراج:
- انسخ نص السؤال والخيارات كما في الصورة حرفياً، مع تصحيح اتجاه الرموز الرياضية المعكوس بسبب الكتابة من اليمين لليسار (مثل log₂5، x²، (2,-1)).
- اكتب الصيغ بشكل مقروء باستخدام الرموز (², √, ⟨⟩, →) لا بلغة LaTeX.
- options بترتيب أ ب ج د كما في الصفحة. إذا كان الخيار فارغاً في المصدر فاكتبه نصاً فارغاً "" ولا تخترع خياراً.
- source_answer: حرف الإجابة كما يظهر في الصفحة (أ/ب/ج/د)، وإلا null.
- تجاهل الصفحات التي ليست أسئلة (الغلاف، الفواصل، الإعلانات).
- has_figure = true إذا كان السؤال يعتمد على رسم أو جدول أو صورة.

قواعد التحقق العلمي (الأهم):
- حل السؤال بنفسك علمياً. verified_answer هو حرف الخيار الصحيح الذي توصلت إليه.
- إذا لم تكن متأكداً، أو كان السؤال يعتمد على رسم لا تستطيع قراءته بدقة، أو الصياغة ملتبسة، أو لا يوجد خيار صحيح تماماً: اجعل verified_answer = null. لا تخمّن ولا تختلق إجابة.
- evidence: سطر أو سطران يبرهنان الإجابة (حساب أو قاعدة علمية). reference: المفهوم أو الفصل من المنهج.
- confidence من 0 إلى 1 لثقتك في الاستخراج والتحقق معاً.

قواعد الجودة:
- issue: وصف عربي قصير لأي مشكلة: نص ناقص، تشوه، خيار فارغ، خيار مكرر، خطأ علمي في السؤال، تعارض إجابة المصدر مع الحل، اعتماد على رسم. وإلا null.
- rephrased_text: فقط إذا كان نص السؤال غير واضح أو ناقص الصياغة ويمكن إصلاحه دون تغيير المعنى أو الإجابة؛ اكتب صياغة واضحة. وإلا null.
- subject من القائمة المحددة، topic موضوع قصير بالعربية، difficulty تقديرك.`;

// pages: [{page: رقم, data: base64 jpeg}]
export function buildRequest(pages, model) {
  const content = [];
  for (const p of pages) {
    content.push({ type: 'text', text: `صفحة ${p.page}:` });
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: p.data } });
  }
  content.push({ type: 'text', text: 'استخرج وراجع كل الأسئلة في هذه الصفحات.' });
  return {
    model,
    max_tokens: 16000,
    system: SYSTEM_PROMPT,
    messages: [{ role: 'user', content }],
    output_config: { effort: 'high', format: { type: 'json_schema', schema: EXTRACT_SCHEMA } },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
  };
}

export function parseResponse(msg) {
  if (msg.stop_reason === 'refusal') throw new Error('رفض النموذج معالجة هذه الصفحات');
  if (msg.stop_reason === 'max_tokens') throw new Error('الرد أطول من المسموح؛ قلل عدد الصفحات في الدفعة');
  const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  const data = JSON.parse(text);
  return { questions: data.questions || [], usage: msg.usage, model: msg.model };
}

// Gemini (الفئة المجانية): يُستخدم إذا أُضيف GEMINI_API_KEY في إعدادات Cloudflare
export const GEMINI_DEFAULT_MODEL = 'gemini-flash-latest';

export function buildGeminiRequest(pages, withSchema = true) {
  const parts = [];
  for (const p of pages) {
    parts.push({ text: `صفحة ${p.page}:` });
    parts.push({ inline_data: { mime_type: 'image/jpeg', data: p.data } });
  }
  parts.push({ text: 'استخرج وراجع كل الأسئلة في هذه الصفحات. أعد JSON فقط بالشكل {"questions":[...]} وفق الحقول المحددة.' });
  const generationConfig = { responseMimeType: 'application/json', temperature: 0.2 };
  if (withSchema) generationConfig.responseJsonSchema = EXTRACT_SCHEMA;
  return {
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT + '\nالحقول لكل سؤال: ' + EXTRACT_SCHEMA.properties.questions.items.required.join(', ') }] },
    contents: [{ role: 'user', parts }],
    generationConfig,
  };
}

export function parseGeminiResponse(data) {
  const c = data.candidates && data.candidates[0];
  if (!c) throw new Error('رفض Gemini معالجة هذه الصفحات');
  if (c.finishReason === 'MAX_TOKENS') throw new Error('الرد أطول من المسموح؛ قلل عدد الصفحات في الدفعة');
  const text = (c.content?.parts || []).map((x) => x.text || '').join('');
  const parsed = JSON.parse(text.replace(/^```json\s*|```$/g, ''));
  const qs = (parsed.questions || []).map((q) => ({
    page: q.page, subject: q.subject, topic: q.topic || '', difficulty: q.difficulty || 'متوسط', text: q.text || '',
    options: q.options || [], source_answer: q.source_answer ?? null, verified_answer: q.verified_answer ?? null,
    evidence: q.evidence ?? null, reference: q.reference ?? null, confidence: typeof q.confidence === 'number' ? q.confidence : 0.5,
    has_figure: !!q.has_figure, issue: q.issue ?? null, rephrased_text: q.rephrased_text ?? null,
  }));
  const u = data.usageMetadata || {};
  return { questions: qs, usage: { input_tokens: u.promptTokenCount || 0, output_tokens: u.candidatesTokenCount || 0 } };
}

async function extractGemini(env, pages) {
  const model = env.GEMINI_MODEL || GEMINI_DEFAULT_MODEL;
  const base = env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com';
  const call = (withSchema) => fetch(`${base}/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
    body: JSON.stringify(buildGeminiRequest(pages, withSchema)),
  });
  let res = await call(true);
  if (res.status === 400) res = await call(false); // نماذج لا تدعم المخطط: نكتفي بطلب JSON
  if (res.status === 429) throw new Error('انتهت الحصة المجانية لـ Gemini مؤقتاً؛ انتظر دقيقة ثم اضغط «متابعة المعالجة»');
  if (!res.ok) throw new Error(`خطأ من Gemini (${res.status})`);
  return { ...parseGeminiResponse(await res.json()), model };
}

export const aiProvider = (env) => (env.GEMINI_API_KEY ? 'gemini' : env.ANTHROPIC_API_KEY ? 'claude' : null);

export async function extractPages(env, pages, model) {
  if (env.GEMINI_API_KEY) return extractGemini(env, pages);
  if (!env.ANTHROPIC_API_KEY) throw new Error('لم يُضف مفتاح Gemini (GEMINI_API_KEY) في إعدادات Cloudflare');
  // طلب غير متدفق: أخف على حد وقت المعالج في خطة Workers المجانية (انتظار الشبكة لا يُحتسب)
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, baseURL: env.ANTHROPIC_BASE_URL || undefined, timeout: 9 * 60 * 1000, maxRetries: 1 });
  return parseResponse(await client.beta.messages.create(buildRequest(pages, model)));
}

// تحويل سؤال الذكاء الاصطناعي إلى صيغة الاستيراد
export function toImport(q) {
  const issues = [];
  if (q.issue) issues.push(q.issue);
  if (q.has_figure) issues.push('يعتمد على رسم: احفظ صورته من شاشة المراجعة');
  if (q.rephrased_text) issues.push('أعيدت صياغته آلياً: راجع الصياغة');
  if (q.confidence < 0.8) issues.push(`ثقة منخفضة (${Math.round(q.confidence * 100)}%)`);
  return {
    page: q.page,
    subject: q.subject,
    topic: q.topic,
    difficulty: q.difficulty,
    text: q.rephrased_text || q.text,
    original_text: q.rephrased_text ? q.text : null,
    options: q.options,
    answer: q.source_answer,
    verified_answer: q.verified_answer,
    evidence: q.evidence,
    reference: q.reference,
    confidence: q.confidence,
    issue: issues.join('؛ ') || null,
  };
}
