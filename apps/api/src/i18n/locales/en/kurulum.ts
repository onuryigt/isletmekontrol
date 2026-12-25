/** Kurulum sihirbazı iletileri. */
const sozluk: Record<string, string> = {
  "Bölüm adı 1 ile 40 karakter arasında olmalı.": "The area name must be 1 to 40 characters.",
  "Bir bölüme en çok 200 masa eklenir.": "You can add at most 200 tables to one area.",
  "Hizmetler yalnız işletme adımında seçilir.": "Services can only be selected in the business step.",
  "Menü yöntemi yalnız menü adımında seçilir.": "The menu method can only be selected in the menu step.",
  "En az bir hizmet seçin.": "Select at least one service.",
  "Bu adım atlanamaz; kasa bu bilgi olmadan satış yapamaz.": "This step cannot be skipped; the till cannot sell without this information.",
  "Kurulum bitmedi: eksik adımlar var.": "Setup is not finished: some steps are missing.",
  "Kurulum başka bir ekranda değişti. Güncel hâli yükleyip yeniden deneyin.": "The setup was changed on another screen. Load the latest version and try again.",
  "\"{name}\" bölümü listede iki kez var.": "The area \"{name}\" is in the list twice.",
  "Toplu ekleme kaydı bulunamadı.": "Bulk addition not found.",
  "Bu toplu ekleme zaten geri alındı.": "This bulk addition has already been undone.",
  "\"{name}\" bölümünde bu kadar masaya yer yok. Masaları iki bölüme ayırın.": "There is no room for this many tables in \"{name}\". Split the tables into two areas.",
  "Katalog bu sırada başka bir ekranda değişti. Hiçbir ürün eklenmedi; yeniden deneyin.": "The catalog was changed on another screen. No products were added; try again.",
  "Kurulum adımı kaydedildi": "Setup step saved",
  "Kurulum bitirildi": "Setup finished",
  "Kurulum yeniden açıldı": "Setup reopened",
  "Kurulumda masalar topluca eklendi": "Tables added in bulk during setup",
  "Kurulumdaki toplu ekleme geri alındı": "Bulk addition from setup undone",
};

export default sozluk;
