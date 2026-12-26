-- E-postasız kasa personeli, hazırlık: bu dosya hiçbir var olan satırı değiştirmez.
--
-- Kasa personeli ad, rol, şube ve PIN ile eklenir; e-postası, telefonu ve parolası yoktur, tek bir hesaba aittir.
-- Sürüm sırası: e-postası boş kişiyi okuyabilen API her sunucuda çalışmadan ilk kasa personeli eklenmez.
-- İlk kasa personeli eklendikten sonra API bu sürümden öncesine döndürülmez (eski istemci boş e-postayı okuyamaz).

-- 1. Kişi: e-posta boş olabilir. Tekil dizin kalır (PostgreSQL birden çok boş değere izin verir).
ALTER TABLE "users" ALTER COLUMN "email" DROP NOT NULL;
-- Doluysa kişi yalnız bu hesabın kasasında çalışır; hesap kalıcı silinince kişi de silinir.
ALTER TABLE "users" ADD COLUMN "till_account_id" UUID;
ALTER TABLE "users" ADD CONSTRAINT "users_till_account_id_fkey" FOREIGN KEY ("till_account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "users_till_account_id_idx" ON "users"("till_account_id");
-- E-postası olmayan kişi yalnız kasa personeli olabilir; kasa personelinin de e-postası olamaz.
ALTER TABLE "users" ADD CONSTRAINT "users_till_email_check" CHECK (("email" IS NULL) = ("till_account_id" IS NOT NULL));
-- Kasa personeli panele giremez: parola özeti hiçbir parolayla eşleşmeyen '!' değeridir.
ALTER TABLE "users" ADD CONSTRAINT "users_till_no_login_check" CHECK (
  "till_account_id" IS NULL OR ("password_hash" = '!' AND "phone" IS NULL AND "email_verified_at" IS NULL)
);

-- 2. PIN'i yönetici ya da sistem verdiyse kişi ilk girişte kendi PIN'ini belirlemeye çağrılır. Eski PIN'lere sorulmaz.
ALTER TABLE "pos_staff_pins" ADD COLUMN "temporary" BOOLEAN NOT NULL DEFAULT false;

-- 3. Kasa personelini panel üyesine çeviren davet: var olan üyeliğe bağlanır.
ALTER TABLE "invitations" ADD COLUMN "membership_id" UUID;
ALTER TABLE "invitations" ADD COLUMN "previous_user_id" UUID;
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "invitations_membership_id_idx" ON "invitations"("membership_id");
-- Kişi başına tek bekleyen davet.
CREATE UNIQUE INDEX "invitations_membership_waiting_key" ON "invitations"("membership_id") WHERE "accepted_at" IS NULL AND "revoked_at" IS NULL;
