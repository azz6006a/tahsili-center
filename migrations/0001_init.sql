-- المستخدمون: admin أو student
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','student')),
  pw_hash TEXT NOT NULL,
  pw_salt TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- الملفات الأصلية (المحتوى نفسه في KV ولا يُعدّل)
CREATE TABLE files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  pages INTEGER,
  storage_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'uploaded', -- uploaded | extracted
  uploaded_by INTEGER REFERENCES users(id),
  uploaded_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- الأسئلة
-- status: pending (بانتظار المراجعة) | eligible (مؤهل للاعتماد) | needs_review | duplicate | approved | rejected
CREATE TABLE questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  file_id INTEGER REFERENCES files(id),
  page INTEGER,
  subject TEXT,
  topic TEXT,
  difficulty TEXT,
  text TEXT NOT NULL,
  norm_text TEXT NOT NULL,
  image_key TEXT,
  source_answer_option_id INTEGER,
  verified_answer_option_id INTEGER,
  final_answer_option_id INTEGER,
  evidence TEXT,
  reference TEXT,
  confidence REAL,
  status TEXT NOT NULL DEFAULT 'pending',
  issue TEXT,
  duplicate_of INTEGER REFERENCES questions(id),
  reviewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_questions_status ON questions(status);
CREATE INDEX idx_questions_subject ON questions(subject);
CREATE INDEX idx_questions_norm ON questions(norm_text);

-- الخيارات بمعرّف ثابت؛ الإجابة الصحيحة تُخزن بمعرّف الخيار لا بالحرف
CREATE TABLE options (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  text TEXT NOT NULL
);
CREATE INDEX idx_options_q ON options(question_id);

-- سجل التعديلات والاعتمادات
CREATE TABLE question_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id),
  action TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- الاختبارات ونماذجها
CREATE TABLE tests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  question_count INTEGER NOT NULL,
  published INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- layout_json: [{"q": questionId, "o": [optionId, ...]}, ...] بالترتيب المعروض
CREATE TABLE test_forms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  test_id INTEGER NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  layout_json TEXT NOT NULL
);

CREATE TABLE attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  form_id INTEGER NOT NULL REFERENCES test_forms(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  answers_json TEXT NOT NULL DEFAULT '{}',
  score INTEGER,
  total INTEGER,
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  submitted_at TEXT
);
