/** Kurulum sihirbazı iletileri. */
const sozluk: Record<string, string> = {
  "Bölüm adı 1 ile 40 karakter arasında olmalı.": "Der Bereichsname muss 1 bis 40 Zeichen lang sein.",
  "Bir bölüme en çok 200 masa eklenir.": "Einem Bereich können höchstens 200 Tische hinzugefügt werden.",
  "Hizmetler yalnız işletme adımında seçilir.": "Leistungen werden nur im Schritt Betrieb ausgewählt.",
  "Menü yöntemi yalnız menü adımında seçilir.": "Die Art der Menüerfassung wird nur im Schritt Menü ausgewählt.",
  "En az bir hizmet seçin.": "Wählen Sie mindestens eine Leistung aus.",
  "Bu adım atlanamaz; kasa bu bilgi olmadan satış yapamaz.": "Dieser Schritt kann nicht übersprungen werden; ohne diese Angaben kann die Kasse nicht verkaufen.",
  "Kurulum bitmedi: eksik adımlar var.": "Die Einrichtung ist nicht abgeschlossen: Es fehlen Schritte.",
  "Kurulum başka bir ekranda değişti. Güncel hâli yükleyip yeniden deneyin.": "Die Einrichtung wurde auf einem anderen Bildschirm geändert. Laden Sie den aktuellen Stand und versuchen Sie es erneut.",
  "\"{name}\" bölümü listede iki kez var.": "Der Bereich „{name}“ steht zweimal in der Liste.",
  "Toplu ekleme kaydı bulunamadı.": "Sammelhinzufügung nicht gefunden.",
  "Bu toplu ekleme zaten geri alındı.": "Diese Sammelhinzufügung wurde bereits rückgängig gemacht.",
  "\"{name}\" bölümünde bu kadar masaya yer yok. Masaları iki bölüme ayırın.": "In „{name}“ ist nicht genug Platz für so viele Tische. Verteilen Sie die Tische auf zwei Bereiche.",
  "Katalog bu sırada başka bir ekranda değişti. Hiçbir ürün eklenmedi; yeniden deneyin.": "Der Katalog wurde inzwischen auf einem anderen Bildschirm geändert. Es wurde kein Produkt hinzugefügt; versuchen Sie es erneut.",
  "Kurulum adımı kaydedildi": "Einrichtungsschritt gespeichert",
  "Kurulum bitirildi": "Einrichtung abgeschlossen",
  "Kurulum yeniden açıldı": "Einrichtung wieder geöffnet",
  "Kurulumda masalar topluca eklendi": "Tische bei der Einrichtung gesammelt hinzugefügt",
  "Kurulumdaki toplu ekleme geri alındı": "Sammelhinzufügung der Einrichtung rückgängig gemacht",
};

export default sozluk;
