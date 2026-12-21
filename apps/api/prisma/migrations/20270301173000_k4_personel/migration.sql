-- Prim/hedef: "Abonelik/üyelik satışı" ölçütü (kapatma turu, P14).
-- Plandaki abonelik ürünlerinin satış adedi ile dönemde kaydedilen yeni sadakat üyeleri toplanır.
-- Not: ALTER TYPE ... ADD VALUE geri alınamaz (enum değeri silinemez).
ALTER TYPE "BonusMetric" ADD VALUE 'SUBSCRIPTIONS';

-- Rapor aboneliği uyarısı: planlanan–gerçekleşen çalışma farkı eşiği (dakika; kapatma turu, 51). Boş: uyarı yok.
ALTER TABLE "sales_report_settings" ADD COLUMN "work_hours_diff_min" INTEGER;
