-- Gider, benzeriyle yan yana gösterilince "ikisi de doğru" denilen an: iki kez yazılmış mı diye yeniden sorulmaz.
-- Eski sürüm okumaz ve yazmaz.
ALTER TABLE "expenses" ADD COLUMN "not_double_at" TIMESTAMP(3);
