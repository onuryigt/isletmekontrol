-- Erişimini uzun süredir kullanmayan kişi için "erişimi kalsın" denildiği an: bir süre yeniden sorulmaz.
-- Eski sürüm okumaz ve yazmaz.
ALTER TABLE "member_security" ADD COLUMN "idle_kept_at" TIMESTAMP(3);
