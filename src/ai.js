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

export async function extractPages(env, pages, model) {
  if (!env.ANTHROPIC_API_KEY) throw new Error('مفتاح Claude API غير مضاف في إعدادات الموقع (ANTHROPIC_API_KEY)');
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
