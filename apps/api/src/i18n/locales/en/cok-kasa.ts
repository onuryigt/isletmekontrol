// Sunucu sözlüğü: cok-kasa (en). Anahtar Türkçe metindir; bkz. src/i18n/dictionary.ts.
const sozluk: Record<string, string> = {
  "Bu cihaz başka kasaya bağlı. O kasada yalnız yönetici işlem yapabilir.": "This device belongs to another till. Only a manager can work on that till.",
  "Bu kasa zaten açık.": "This till is already open.",
  "Paranın gideceği kasa aynı iş gününde açık olmalı.": "The till receiving the money must be open on the same business day.",
  "Paranın gideceği kasa bu arada kapanıp yeniden açıldı. Bu işlem kaydedilmedi. Kasa ekranını yenileyip yeniden girin.": "The till receiving the money was closed and reopened in the meantime. This transaction was not saved. Refresh the till screen and enter it again.",
  "Başka bir kasa seçin.": "Choose a different till.",
  "Kasa bu şubede bulunamadı.": "The till was not found in this branch.",
  "Cihazın kasası açık. Önce kasayı kapatın.": "This device's till is open. Close the till first.",
  "Bir şubede en çok {sayi} kasa olabilir.": "A branch can have at most {sayi} tills.",
  "Ana kasa kaldırılamaz.": "The main till cannot be removed.",
  "Önce kasayı kapatın.": "Close the till first.",
  "Bu adda bir kasa var.": "There is already a till with this name.",
  "Şubeye kasa eklendi": "Till added to the branch",
  "Kasanın adı değişti": "Till renamed",
  "Kasa kaldırıldı": "Till removed",
};
export default sozluk;
