-- Alış faturası vadesi, toplu okuma özeti ve mesaiye gelmeyen kişi bildirimi (docs/sozlesme/vade-ve-acik-bildirim.md).
-- Üç tablo da küçüktür ve hiçbir satır yeniden yazılmaz.

-- Vade hatırlatması alış faturasını da kapsar (tekil kayıt: fatura + vade günü).
ALTER TABLE ledger_due_reminders DROP CONSTRAINT ledger_due_reminders_kind_check;
ALTER TABLE ledger_due_reminders ADD CONSTRAINT ledger_due_reminders_kind_check CHECK (kind IN ('INSTALLMENT', 'PROMISE', 'INVOICE'));

-- Partinin bittiği başlatan kişiye bir kez bildirilir. Var olan partiler bildirilmiş sayılır:
-- sabit varsayılan satır yazmadan verilir, sonra kaldırılır.
ALTER TABLE invoice_read_batches ADD COLUMN read_notified_at timestamp(3) DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE invoice_read_batches ALTER COLUMN read_notified_at DROP DEFAULT;

-- Boş: "giriş yapılmadı" anahtarını izler (bugünkü ekran yalnız onu bilir).
ALTER TABLE reminder_policies ADD COLUMN no_show_enabled boolean;
