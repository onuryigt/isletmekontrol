-- Olağanından yüksek gelen gidere "baktım, doğru" denilen tutar: tutar değişmedikçe yeniden sorulmaz.
-- Eski sürüm okumaz ve yazmaz.
ALTER TABLE "expenses" ADD COLUMN "checked_amount" INTEGER;
