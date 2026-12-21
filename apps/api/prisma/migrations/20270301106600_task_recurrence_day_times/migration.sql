-- Tekrarlı görevde güne göre saat: "haftanın seçilen günleri" kuralında her
-- güne ayrı son saat yazılabilir ({ "1": "08:00", "6": "10:30" }). Saati
-- yazılmayan gün kuralın ortak saatini (due_time) kullanır.
--
-- Yıkıcı değildir: yalnız sütun eklenir; mevcut kurallar boş nesneyle kalır
-- ve eskisi gibi çalışır. Tablonun satır güvenliği ve yetkileri değişmez.
-- Geri almak için: ALTER TABLE "task_recurrences" DROP COLUMN "day_times";
ALTER TABLE "task_recurrences" ADD COLUMN "day_times" JSONB NOT NULL DEFAULT '{}'::jsonb;
