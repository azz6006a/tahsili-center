#!/usr/bin/env python3
"""إضافة أسئلة جديدة للموقع بنظام المجموعات الكاملة (50 سؤالاً).

الاستخدام:  python3 tools/add_questions.py new.json [--root .]
- new.json: قائمة أسئلة بنفس صيغة docs/data/gN.json (id, d, t, q, o, a, e, src).
- يحذف المكرر (نفس نص السؤال) مقابل المنشور والمنتظر.
- يكمل المجموعة المفتوحة (الأخيرة الناقصة) حتى 50 أولاً.
- ثم يبني مجموعات كاملة جديدة، 50 لكل مجموعة.
- الباقي (أقل من 50) يُحفظ في data/pending.json خارج الموقع المنشور،
  ويدخل مع الدفعة القادمة.
"""
import json, re, sys, pathlib

SIZE = 50

def norm(s):
    return re.sub(r"\s+", " ", s).strip()

def load(p, default):
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else default

def save(p, obj):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(obj, ensure_ascii=False, indent=1), encoding="utf-8")

def main():
    args = sys.argv[1:]
    root = pathlib.Path(args[args.index("--root") + 1]) if "--root" in args else pathlib.Path(".")
    new = load(pathlib.Path(args[0]), [])
    data = root / "docs" / "data"
    index = load(data / "index.json", [])
    pending_p = root / "data" / "pending.json"
    pending = load(pending_p, [])

    seen = set()
    for g in index:
        for q in load(data / g["file"], []):
            seen.add(norm(q["q"]))
    seen |= {norm(q["q"]) for q in pending}

    fresh, dup = [], 0
    for q in new:
        k = norm(q["q"])
        if k in seen:
            dup += 1
            continue
        seen.add(k)
        fresh.append(q)

    pool = pending + fresh
    filled = 0
    if index and index[-1]["count"] < SIZE and pool:
        g = index[-1]
        qs = load(data / g["file"], [])
        take, pool = pool[:SIZE - len(qs)], pool[SIZE - len(qs):]
        qs += take
        save(data / g["file"], qs)
        g["count"] = len(qs)
        filled = len(take)

    created = 0
    while len(pool) >= SIZE:
        n = (index[-1]["group"] + 1) if index else 1
        chunk, pool = pool[:SIZE], pool[SIZE:]
        save(data / f"g{n}.json", chunk)
        index.append({"group": n, "file": f"g{n}.json", "count": SIZE})
        created += 1

    save(data / "index.json", index)
    save(pending_p, pool)
    print(f"جديد: {len(fresh)} | مكرر محذوف: {dup} | أُكملت المجموعة المفتوحة بـ {filled} | مجموعات جديدة كاملة: {created} | في الانتظار: {len(pool)}")

main()
