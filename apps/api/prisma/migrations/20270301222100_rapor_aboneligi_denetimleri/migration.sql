-- Bir önceki geçişte satırlara bakmadan eklenen kuralların denetimi: tablo
-- okunurken yazma sürer (SHARE UPDATE EXCLUSIVE).
ALTER TABLE report_subscriptions VALIDATE CONSTRAINT report_subscriptions_frequency_check;
ALTER TABLE report_subscriptions VALIDATE CONSTRAINT report_subscriptions_month_day_check;
ALTER TABLE report_subscriptions VALIDATE CONSTRAINT report_subscriptions_report_check;
ALTER TABLE report_deliveries VALIDATE CONSTRAINT report_deliveries_status_check;
