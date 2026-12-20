import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildIndex, findSimilar } from '../public/sim.js';

const idx = buildIndex([
  { id: 1, code: 'Q1', text: 'أي الآتي يستخدم مع محلول قاعدة قوية في عملية التصبن' },
  { id: 2, code: 'Q2', text: 'ما مركز الدائرة التي معادلتها (x-2)² + (y+1)² = 4' },
  { id: 3, code: 'Q3', text: 'عدد تأكسد الكبريت في H₂SO₃' },
]);

test('مطابق تماماً', () => {
  const r = findSimilar(idx, 'أي الاتي يُستخدم مع محلول قاعدة قوية في عملية التصبن؟');
  assert.equal(r.match.id, 1);
  assert.equal(r.level, 'exact');
});

test('متشابه بدرجة عالية', () => {
  const r = findSimilar(idx, 'أي مما يلي يستخدم مع محلول قاعدة قوية في عملية التصبن');
  assert.equal(r.match.id, 1);
  assert.ok(['high', 'exact'].includes(r.level), r.level + ' ' + r.score);
});

test('مختلف', () => {
  const r = findSimilar(idx, 'ما وحدة قياس شدة التيار الكهربائي');
  assert.equal(r.level, 'different');
});
