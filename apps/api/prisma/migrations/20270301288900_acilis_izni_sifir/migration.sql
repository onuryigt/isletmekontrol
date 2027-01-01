-- Uygulamadan önce hiç izin kullanmamış kişi için açılış bakiyesi 0 yazılabilir: "bakıldı, doğru".
ALTER TABLE "leave_balance_adjustments" DROP CONSTRAINT "leave_balance_adjustments_days_check";
ALTER TABLE "leave_balance_adjustments" ADD CONSTRAINT "leave_balance_adjustments_days_check"
  CHECK (("days" <> 0 OR "kind" = 'OPENING') AND "days" BETWEEN -365 AND 365);
