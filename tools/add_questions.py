#!/usr/bin/env python3
"""إضافة أسئلة جديدة للموقع: كل مادة في مجموعاتها، وكل مجموعة حتى 50 سؤالاً.

الاستخدام:  python3 tools/add_questions.py new.json [--root .]
- new.json: قائمة أسئلة بنفس صيغة docs/data/gN.json (id, d, t, q, o, a, e, src)،
  ومعها اختيارياً img (مثل img/x.png داخل docs) وalt لأسئلة الرسومات.
- يحذف المكرر (نفس نص السؤال والرسمة) مقابل المنشور.
- يكمل آخر مجموعة ناقصة في مادة السؤال، ثم يفتح مجموعة جديدة للمادة نفسها.
- أسئلة ملفات التسريبات (المعرّف يبدأ بـ ts- أو كلمة «تسريب» في src) تذهب وحدها إلى «قسم التسريبات»
  (sec = "leaks" في index.json) ولا تختلط بمجموعات المواد.
- في index.json: group رقم الملف، وd المادة، وn رقم المجموعة داخل مادتها.
"""
import json, re, sys, pathlib

SIZE = 50
SUBJECTS = ["الرياضيات", "الفيزياء", "الكيمياء", "الأحياء"]

def norm(s):
    return re.sub(r"\s+", " ", s).strip()

def key(q):
    # سؤالان بالنص نفسه وبرسمتين مختلفتين ليسا مكررين
    return (norm(q["q"]), q.get("img", ""))

def load(p, default):
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else default

def save(p, obj):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(obj, ensure_ascii=False, indent=1), encoding="utf-8")

def section(q):
    return "leaks" if q["id"].startswith("ts-") or "تسريب" in q.get("src", "") else ""

def main():
    args = sys.argv[1:]
    root = pathlib.Path(args[args.index("--root") + 1]) if "--root" in args else pathlib.Path(".")
    new = load(pathlib.Path(args[0]), [])
    data = root / "docs" / "data"
    index = load(data / "index.json", [])

    bad = sorted({q["d"] for q in new} - set(SUBJECTS))
    if bad:
        sys.exit(f"مادة غير معروفة: {bad}")

    seen = {key(q) for g in index for q in load(data / g["file"], [])}
    fresh, dup = [], 0
    for q in new:
        k = key(q)
        if k in seen:
            dup += 1
            continue
        seen.add(k)
        fresh.append(q)

    created = 0
    for d, sec in [(d, sec) for sec in ("", "leaks") for d in SUBJECTS]:
        pool = [q for q in fresh if q["d"] == d and section(q) == sec]
        mine = [g for g in index if g["d"] == d and g.get("sec", "") == sec]
        if pool and mine and mine[-1]["count"] < SIZE:
            g = mine[-1]
            qs = load(data / g["file"], [])
            room = SIZE - len(qs)
            qs, pool = qs + pool[:room], pool[room:]
            save(data / g["file"], qs)
            g["count"] = len(qs)
        n = len(mine)
        while pool:
            chunk, pool = pool[:SIZE], pool[SIZE:]
            num = max((g["group"] for g in index), default=0) + 1
            n += 1
            save(data / f"g{num}.json", chunk)
            index.append({"group": num, "file": f"g{num}.json", "count": len(chunk), "d": d, "n": n, **({"sec": sec} if sec else {})})
            created += 1

    save(data / "index.json", index)
    print(f"جديد: {len(fresh)} | مكرر محذوف: {dup} | مجموعات جديدة: {created}")
    for d in SUBJECTS:
        print(d, sum(g["count"] for g in index if g["d"] == d and not g.get("sec")),
              "| التسريبات:", sum(g["count"] for g in index if g["d"] == d and g.get("sec")))

main()
