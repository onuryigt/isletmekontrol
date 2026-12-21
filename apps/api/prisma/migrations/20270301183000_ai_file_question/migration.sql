-- Dosyaya soru: onay, ayırma tablosunda yeni bir durumdur ('quoted'). Bu durumdaki
-- satır kredi ayırmaz; yalnız azami tutarı ve sorulan isteğin özetini 10 dakika tutar.
-- Özet, iş başlarken silinir. Dosya, soru metni ve yanıt burada tutulmaz.
ALTER TABLE ai_call_holds
  DROP CONSTRAINT ai_call_holds_state_check,
  DROP CONSTRAINT ai_call_holds_check,
  ADD COLUMN request_hash char(64),
  ADD CONSTRAINT ai_call_holds_state_check CHECK (state IN ('quoted','reserved','charged','released')),
  ADD CONSTRAINT ai_call_holds_open_check CHECK ((state IN ('quoted','reserved')) = (finished_at IS NULL)),
  ADD CONSTRAINT ai_call_holds_quote_check CHECK (state <> 'quoted' OR request_hash IS NOT NULL);
CREATE INDEX ai_call_holds_quoted ON ai_call_holds(account_id, expires_at) WHERE state = 'quoted';
