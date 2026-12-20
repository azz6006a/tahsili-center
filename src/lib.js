// منطق خالص بلا اعتماد على Cloudflare، لتسهيل اختباره.

export const LETTERS = ['أ', 'ب', 'ج', 'د', 'هـ', 'و'];
export const FORM_LABELS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

// توحيد النص العربي لكشف التكرار المطابق: إزالة التشكيل والتطويل وتوحيد الألف والياء والتاء المربوطة
export function normalizeArabic(s) {
  return String(s || '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[إأآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[؟?!،؛:"'«»…]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

// توحيد خفيف لنص الخيار: يحافظ على الإشارات والأقواس لأنها تغير المعنى في الرياضيات
export function normalizeOption(s) {
  return String(s || '').replace(/[\u064B-\u065F\u0670\u0640]/g, '').replace(/[إأآٱ]/g, 'ا').replace(/\s+/g, '').toLowerCase();
}

// تحويل إجابة مثل "ب" أو "B" أو 2 أو "ج (الجلفنة)" إلى فهرس يبدأ من 0
export function answerToIndex(ans, optionCount) {
  if (ans === null || ans === undefined || ans === '') return null;
  if (typeof ans === 'number') return ans >= 0 && ans < optionCount ? ans : null;
  const s = String(ans).trim();
  const first = s.startsWith('هـ') ? 'هـ' : s[0];
  let i = LETTERS.indexOf(first === 'ا' || first === 'إ' ? 'أ' : first);
  if (i < 0) i = 'ABCDEF'.indexOf(first.toUpperCase());
  if (i < 0 && /^\d+$/.test(s)) i = Number(s) - 1;
  return i >= 0 && i < optionCount ? i : null;
}

// خلط Fisher–Yates بمولّد عشوائي قابل للحقن
export function shuffle(arr, rand = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// مولّد عشوائي آمن (crypto) يعيد رقماً في [0,1)
export function cryptoRandom() {
  const b = new Uint32Array(1);
  crypto.getRandomValues(b);
  return b[0] / 2 ** 32;
}

/**
 * يولّد نماذج اختبار.
 * questions: [{id, optionIds: [..]}] أسئلة معتمدة فقط
 * يعيد [{label, layout: [{q, o: [optionIds بالترتيب المعروض]}]}]
 * النماذج تتشارك الأسئلة نفسها وتختلف في الترتيب، والإجابة الصحيحة مرتبطة بمعرّف الخيار.
 */
export function generateForms(questions, count, formCount, rand = cryptoRandom) {
  if (questions.length < count) throw new Error(`عدد الأسئلة المعتمدة (${questions.length}) أقل من المطلوب (${count})`);
  const picked = shuffle(questions, rand).slice(0, count);
  const forms = [];
  for (let f = 0; f < formCount; f++) {
    const order = shuffle(picked, rand);
    forms.push({
      label: FORM_LABELS[f],
      layout: order.map((q) => ({ q: q.id, o: shuffle(q.optionIds, rand) })),
    });
  }
  return forms;
}

// مفتاح الإجابة لنموذج: يحسب الحرف بعد الخلط من معرّف الخيار الصحيح
export function answerKey(layout, correctByQuestion) {
  return layout.map((item, i) => {
    const correct = correctByQuestion[item.q];
    const idx = item.o.indexOf(correct);
    if (idx < 0) throw new Error(`السؤال ${item.q} بلا إجابة صحيحة ضمن خياراته`);
    return { n: i + 1, q: item.q, optionId: correct, letter: LETTERS[idx] };
  });
}

// تصحيح محاولة: answers = {questionId: optionId}
export function grade(layout, correctByQuestion, answers) {
  let score = 0;
  for (const item of layout) {
    if (answers[item.q] !== undefined && Number(answers[item.q]) === correctByQuestion[item.q]) score++;
  }
  return { score, total: layout.length };
}

/**
 * يتحقق من ملف استيراد الأسئلة ويحوّله لصيغة موحدة.
 * يقبل: {questions: [...]} أو مصفوفة مباشرة.
 * كل سؤال: {page, subject, topic, text, options: [نص أو {text}], answer, verified_answer, evidence, reference, confidence, status, issue}
 */
export function parseImport(data) {
  const list = Array.isArray(data) ? data : data && Array.isArray(data.questions) ? data.questions : null;
  if (!list) throw new Error('الملف لا يحتوي على قائمة أسئلة (questions)');
  const out = [];
  const errors = [];
  list.forEach((q, i) => {
    const text = String(q.text || '').trim();
    if (!text) { errors.push(`السؤال ${i + 1}: نص فارغ`); return; }
    const options = (q.options || []).map((o) => String(typeof o === 'object' && o ? o.text ?? '' : o ?? '').trim());
    const srcIdx = answerToIndex(q.answer ?? q.source_answer, options.length);
    const verIdx = answerToIndex(q.verified_answer, options.length);
    const issues = [];
    if (q.issue) issues.push(String(q.issue));
    const filled = options.filter(Boolean);
    if (filled.length < 4) issues.push(`عدد الخيارات المكتملة ${filled.length} من 4`);
    if (new Set(filled.map(normalizeOption)).size !== filled.length) issues.push('يوجد خيار مكرر');
    if (srcIdx === null) issues.push('لا توجد إجابة في المصدر');
    if (srcIdx !== null && !options[srcIdx]) issues.push('الإجابة تشير إلى خيار فارغ');
    if (srcIdx !== null && verIdx !== null && srcIdx !== verIdx) issues.push('تعارض بين إجابة الملزمة والتحقق العلمي');
    const similarTo = Number.isInteger(q.similar_to) ? q.similar_to : null;
    if (similarTo !== null) issues.push(`مشابه لسؤال سابق${q.similar_code ? ' ' + q.similar_code : ''}${typeof q.similarity === 'number' ? ` بنسبة ${Math.round(q.similarity * 100)}%` : ''}`);

    // سياسة الاعتماد الصارمة: مؤهل فقط إذا لا مشاكل وإجابة متحقق منها ومطابقة
    let status = 'pending';
    if (issues.length) status = 'needs_review';
    else if (verIdx !== null && verIdx === srcIdx && q.evidence) status = 'eligible';
    if (q.status === 'duplicate' || q.status === 'مكرر') status = 'needs_review';

    out.push({
      page: q.page ?? null,
      subject: q.subject ?? null,
      topic: q.topic ?? null,
      difficulty: q.difficulty ?? null,
      text,
      options,
      sourceIndex: srcIdx,
      verifiedIndex: verIdx,
      evidence: q.evidence ?? null,
      reference: q.reference ?? null,
      confidence: typeof q.confidence === 'number' ? q.confidence : null,
      hasImage: !!q.has_image,
      originalText: q.original_text ? String(q.original_text) : null,
      similarTo,
      status,
      issue: issues.join('؛ ') || null,
    });
  });
  return { questions: out, errors };
}

export const STATUS_AR = {
  pending: 'بانتظار المراجعة',
  eligible: 'مؤهل للاعتماد',
  needs_review: 'يحتاج مراجعة',
  duplicate: 'مكرر',
  approved: 'معتمد',
  rejected: 'مرفوض',
};
