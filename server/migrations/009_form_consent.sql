-- XSatsu Студия 4.9 · анкета гостя: когда человек согласился на обработку данных.
-- У ответов до 4.9 согласия не спрашивали — там пусто.
ALTER TABLE form_responses
  ADD COLUMN IF NOT EXISTS consent_at DATETIME NULL AFTER ip;
