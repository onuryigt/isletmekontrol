-- Bir önceki geçişte satırlara bakmadan eklenen kuralların denetimi: tablo
-- okunurken yazma sürer (SHARE UPDATE EXCLUSIVE).
ALTER TABLE report_files VALIDATE CONSTRAINT report_files_format_check;
ALTER TABLE report_subscriptions VALIDATE CONSTRAINT report_subscriptions_report_check;
