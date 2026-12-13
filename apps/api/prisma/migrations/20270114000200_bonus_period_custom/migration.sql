-- 38. aşama (P36): hedef planı serbest tarih aralığıyla da kurulabilir.
-- Yeni enum değeri ayrı göçte eklenir (aynı işlemde kullanılamaz).
ALTER TYPE "BonusPeriod" ADD VALUE IF NOT EXISTS 'CUSTOM';
