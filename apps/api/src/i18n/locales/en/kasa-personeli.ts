// Sunucu sözlüğü: kasa-personeli (en). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Bu izin kasa personeline verilemez. Yalnız kasada kullanılan izinler şube kapsamında verilir.": "This permission cannot be given to till staff. Only permissions used at the till can be granted, at branch scope.",
  "Bu kayıt daha önce başka bilgilerle gönderilmiş. Formu yeniden açın.": "This record was already sent with different details. Reopen the form.",
  "Bu kişinin satış, mesai ya da ödeme kaydı var. Silmek yerine işten ayrılışını kaydedin.": "This person has sales, attendance or payment records. Record their departure instead of deleting them.",
  "Bu rol kasa personeline verilemez. Yalnız kasada kullanılan izinleri olan bir rol seçin.": "This role cannot be given to till staff. Choose a role that only has permissions used at the till.",
  "Bu şubede en çok {sinir} etkin kasa personeli olabilir.": "A branch can have at most {sinir} active till staff.",
  "Bu şubede kasa personeli ekleme yetkiniz yok.": "You do not have permission to add till staff at this branch.",
  "Kasa personeli en çok {sinir} şubeye bağlanabilir.": "Till staff can be assigned to at most {sinir} branches.",
  "Kasa personeli yalnız şubeye bağlanır.": "Till staff can only be assigned to branches.",
  "Panel üyesi adını kendi hesabından değiştirir.": "Panel members change their name in their own account.",
  "Şube bulunamadı ya da kapatılmış.": "Branch not found or closed.",
  "Ad geçersiz karakter içeriyor.": "The name contains an invalid character.",
  "Bu kişinin izin, ücret, belge ya da görev kaydı var. Silmek yerine işten ayrılışını kaydedin.": "This person has leave, pay, document or task records. Record their departure instead of deleting them.",
  "Kişinin işten ayrılışı az önce kaydedildi. Sayfayı yenileyip yeniden deneyin.": "This person's departure was just recorded. Refresh the page and try again.",
  "Şu anda başka personel ve PIN işlemleri sürüyor. Biraz sonra yeniden deneyin.": "Other staff and PIN changes are in progress. Try again shortly.",
  "Kişinin bilgileri siz düzenlerken değişti. Sayfayı yenileyip yeniden deneyin.": "This person's details changed while you were editing. Refresh the page and try again.",
  "Kişinin çalıştığı şubelerden birinde PIN yönetme yetkiniz yok; kişiyi o şubeden çıkaramazsınız.": "You do not have permission to manage PINs at one of this person's branches, so you cannot remove them from it.",
  "Başka bir şube": "Another branch",
  "Bu kişinin yetkileri sizinkinden geniş. PIN'ini kendisi ya da daha yetkili bir yönetici belirleyebilir.": "This person has broader permissions than you. Their PIN can be set by themselves or by a manager with broader permissions.",
  "Bu kişinin işten ayrılışı kayıtlı. Yeniden çalışacaksa kişi kartından yeniden işe alın.": "This person's departure is recorded. If they will work again, rehire them from their person card.",
  "Bu kişi yetkiniz dışındaki bir şubede de çalışıyor. Bu işlemi bütün şubelerini yöneten biri yapabilir.": "This person also works at a branch outside your permissions. Someone who manages all of their branches can do this.",
  "Bu kişinin yetkileri sizinkinden geniş. Bu değişikliği daha yetkili bir yönetici yapabilir.": "This person has broader permissions than you. A manager with broader permissions can make this change.",
  "Bu rolün izinleri sizinkinden geniş. Bu rolü daha yetkili bir yönetici değiştirebilir ya da silebilir.": "This role has broader permissions than you. A manager with broader permissions can change or delete it.",
  "Bu kişinin kapanmamış kurye vardiyası var. Önce satış ekranında paketleri sonuçlandırın, elindeki nakdi teslim alıp vardiyayı kapatın.": "This person has a courier shift that is not closed. First complete the deliveries on the sales screen, collect the cash they hold and close the shift.",
  "Bu roldeki {sayi} kişinin kapanmamış kurye vardiyası var. Önce satış ekranında paketleri sonuçlandırın, ellerindeki nakdi teslim alıp vardiyaları kapatın.": "People in this role with a courier shift that is not closed: {sayi}. First complete the deliveries on the sales screen, collect the cash they hold and close the shifts.",
};

export default sozluk;
