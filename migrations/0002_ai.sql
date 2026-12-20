-- النص الأصلي عند إعادة الصياغة الآلية، وتقدم المعالجة التلقائية لكل ملف
ALTER TABLE questions ADD COLUMN original_text TEXT;
ALTER TABLE files ADD COLUMN ai_next_page INTEGER NOT NULL DEFAULT 1;
ALTER TABLE files ADD COLUMN ai_tokens_in INTEGER NOT NULL DEFAULT 0;
ALTER TABLE files ADD COLUMN ai_tokens_out INTEGER NOT NULL DEFAULT 0;
