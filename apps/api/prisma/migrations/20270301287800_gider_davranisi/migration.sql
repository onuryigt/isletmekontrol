-- Başabaş ciro: gider türü ciroyla mı artar, her ay aynı mı, yoksa hesaba hiç girmez mi? Boşsa türün kendisine göre varsayılır.
-- Varsayılanı olmayan boş sütun: tablo yeniden yazılmaz. Kilit kısa beklenir; alınamazsa geçiş hiçbir şey değiştirmeden düşer, yinelenebilir.
SET LOCAL lock_timeout = '10s';
ALTER TABLE expense_categories ADD COLUMN IF NOT EXISTS cost_behavior TEXT
  CONSTRAINT expense_categories_cost_behavior_check CHECK (cost_behavior IN ('VARIABLE', 'FIXED', 'IGNORE'));
