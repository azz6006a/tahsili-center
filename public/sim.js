// كشف التشابه بين الأسئلة (يعمل في المتصفح، ويُختبر في Node)
export function normalize(s) {
  return String(s || '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[إأآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[؟?!،؛:"'«»…]/g, ' ')
    .replace(/\s+/g, ' ').trim().toLowerCase();
}

export function trigrams(s) {
  const t = ' ' + normalize(s) + ' ';
  const set = new Set();
  for (let i = 0; i < t.length - 2; i++) set.add(t.slice(i, i + 3));
  return set;
}

export function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

// يبني فهرساً من أسئلة البنك: [{id, code, text, answer}]
export function buildIndex(items) {
  return items.map((q) => ({ ...q, grams: trigrams(q.text) }));
}

// يعيد أقرب سؤال وتصنيف التشابه
export function findSimilar(index, text) {
  const g = trigrams(text);
  let best = null;
  let score = 0;
  for (const q of index) {
    const s = jaccard(g, q.grams);
    if (s > score) { score = s; best = q; }
  }
  let level = 'different';
  if (score >= 0.97) level = 'exact';
  else if (score >= 0.75) level = 'high';
  else if (score >= 0.55) level = 'partial';
  return { match: best, score, level };
}
