import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeArabic, answerToIndex, generateForms, answerKey, grade, parseImport, shuffle } from '../src/lib.js';

test('normalizeArabic يوحد الصيغ', () => {
  assert.equal(normalizeArabic('أيُّ الآتي يُستخدم؟'), normalizeArabic('اي الاتي يستخدم'));
  assert.equal(normalizeArabic('الطاقة  المرونية'), normalizeArabic('الطاقه المرونيه'));
  assert.notEqual(normalizeArabic('x^2 - 1'), normalizeArabic('x^2 1'));
});

test('answerToIndex', () => {
  assert.equal(answerToIndex('أ', 4), 0);
  assert.equal(answerToIndex('ب', 4), 1);
  assert.equal(answerToIndex('ج (الجلفنة)', 4), 2);
  assert.equal(answerToIndex('د', 4), 3);
  assert.equal(answerToIndex('C', 4), 2);
  assert.equal(answerToIndex('د', 3), null);
  assert.equal(answerToIndex('', 4), null);
});

function bank(n) {
  const qs = [];
  const correct = {};
  for (let i = 1; i <= n; i++) {
    const optionIds = [i * 10 + 1, i * 10 + 2, i * 10 + 3, i * 10 + 4];
    qs.push({ id: i, optionIds });
    correct[i] = optionIds[i % 4];
  }
  return { qs, correct };
}

test('generateForms: 50 سؤالاً، نماذج مختلفة، ومفتاح صحيح بعد الخلط', () => {
  const { qs, correct } = bank(64);
  const forms = generateForms(qs, 50, 3);
  assert.equal(forms.length, 3);
  assert.deepEqual(forms.map((f) => f.label), ['A', 'B', 'C']);
  const setA = new Set(forms[0].layout.map((x) => x.q));
  for (const f of forms) {
    assert.equal(f.layout.length, 50);
    assert.equal(new Set(f.layout.map((x) => x.q)).size, 50, 'لا تكرار داخل النموذج');
    for (const item of f.layout) {
      assert.ok(setA.has(item.q), 'النماذج تتشارك نفس الأسئلة');
      assert.deepEqual([...item.o].sort(), [...qs.find((q) => q.id === item.q).optionIds].sort());
    }
    const key = answerKey(f.layout, correct);
    key.forEach((k, i) => {
      // الحرف في المفتاح يشير فعلاً للخيار الصحيح في هذا النموذج
      const shownIdx = ['أ', 'ب', 'ج', 'د'].indexOf(k.letter);
      assert.equal(f.layout[i].o[shownIdx], correct[f.layout[i].q]);
    });
  }
  const orderA = forms[0].layout.map((x) => x.q).join();
  const orderB = forms[1].layout.map((x) => x.q).join();
  assert.notEqual(orderA, orderB, 'ترتيب النموذجين مختلف');
});

test('generateForms يرفض إذا الأسئلة المعتمدة أقل من المطلوب', () => {
  const { qs } = bank(10);
  assert.throws(() => generateForms(qs, 50, 1), /أقل من المطلوب/);
});

test('grade يصحح بمعرف الخيار', () => {
  const { qs, correct } = bank(5);
  const [form] = generateForms(qs, 5, 1);
  const answers = {};
  form.layout.forEach((it, i) => { answers[it.q] = i < 3 ? correct[it.q] : -1; });
  assert.deepEqual(grade(form.layout, correct, answers), { score: 3, total: 5 });
});

test('shuffle يحافظ على العناصر', () => {
  const a = [1, 2, 3, 4, 5, 6];
  assert.deepEqual(shuffle(a).sort(), a);
});

test('parseImport: سياسة صارمة للحالة', () => {
  const { questions, errors } = parseImport({
    questions: [
      { text: 'س1', options: ['1', '2', '3', '4'], answer: 'ب', verified_answer: 'ب', evidence: 'دليل' },
      { text: 'س2', options: ['1', '2', '3', '4'], answer: 'ب' },
      { text: 'س3', options: ['1', '2', '3', ''], answer: 'أ' },
      { text: 'س4', options: ['1', '2', '3', '4'], answer: 'أ', verified_answer: 'ج', evidence: 'x' },
      { text: 'س5', options: ['1', '1', '3', '4'], answer: 'أ' },
      { text: '', options: [] },
      { text: 'س6', options: ['-10', '10', '(2,-1)', '(2,1)'], answer: 'أ', verified_answer: 'أ', evidence: 'x' },
    ],
  });
  assert.equal(errors.length, 1);
  assert.deepEqual(questions.map((q) => q.status), ['eligible', 'pending', 'needs_review', 'needs_review', 'needs_review', 'eligible']);
  assert.match(questions[3].issue, /تعارض/);
  assert.match(questions[4].issue, /مكرر/);
});
