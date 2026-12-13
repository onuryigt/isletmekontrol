-- 38. aşama: açık adisyon durumu. Ayrı migration: yeni enum değeri, eklendiği
-- işlemde kullanılamaz.
ALTER TYPE "SaleStatus" ADD VALUE IF NOT EXISTS 'OPEN';
