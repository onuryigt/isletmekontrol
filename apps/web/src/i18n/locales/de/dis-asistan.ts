// Panel dili: de sözlüğü, "dis-asistan" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{ad} adını değiştir': '{ad} umbenennen',
  '{ad} yazma izinleri': 'Schreibrechte für {ad}',
  '{n} çağrı, {hata} hata': '{n} Aufrufe, {hata} Fehler',
  '{n} işlem açık': '{n} Vorgänge erlaubt',
  'Açılan stok kartı arşive taşınır.': 'Der angelegte Lagerartikel wird ins Archiv verschoben.',
  'Alınan ödemeyi taslak kaydeder; cari bakiye ve kasa değişmez.': 'Speichert eine erhaltene Zahlung als Entwurf; Kontosaldo und Kasse ändern sich nicht.',
  'Alış ya da satış faturasını taslak kaydeder; cari bakiye ve stok değişmez.': 'Speichert eine Eingangs- oder Ausgangsrechnung als Entwurf; Kontosaldo und Bestand ändern sich nicht.',
  'Asistan hiçbir şeyi silemez ya da kesinleştiremez.': 'Der Assistent kann nichts löschen oder endgültig buchen.',
  'Bağlandı: {tarih}': 'Verbunden: {tarih}',
  'Bağlantının adını değiştir': 'Verbindung umbenennen',
  'Bağlı asistanların istekleri. Tarih seçmezseniz son 30 gün.': 'Anfragen der verbundenen Assistenten. Ohne Datumsauswahl die letzten 30 Tage.',
  'Bu istek bu cihazdaki bir uygulamadan geliyor. Uygulamayı siz açmadıysanız reddedin.': 'Diese Anfrage kommt von einer App auf diesem Gerät. Lehnen Sie ab, wenn Sie die App nicht geöffnet haben.',
  'Çağrı kaydı': 'Aufrufprotokoll',
  'Eksik stok kartını önerir; miktar ve maliyet yazmaz.': 'Schlägt einen fehlenden Lagerartikel vor; schreibt weder Menge noch Kosten.',
  'En az bir grup seçin. Asistan yalnız sizin görebildiğiniz veriyi okur.': 'Wählen Sie mindestens eine Gruppe. Der Assistent liest nur Daten, die Sie sehen können.',
  'Eşleme kuralı arşive taşınır. Önceden kesilmiş faturalar değişmez.': 'Die Zuordnungsregel wird ins Archiv verschoben. Bereits ausgestellte Rechnungen ändern sich nicht.',
  'Faturadaki ürün adını stok kartına bağlayan kuralı önerir.': 'Schlägt eine Regel vor, die einen Produktnamen auf der Rechnung mit einem Lagerartikel verknüpft.',
  'Günlük çağrılar': 'Aufrufe pro Tag',
  'Müşteri ya da tedarikçi kartında değişiklik önerir.': 'Schlägt eine Änderung an einer Kunden- oder Lieferantenkarte vor.',
  'Öneri ayrıntısı': 'Details des Vorschlags',
  'Panelde onayınızı bekler.': 'Wartet im Panel auf Ihre Freigabe.',
  'Reçetesi olmayan ürün ya da yarı mamul için reçete önerir; var olan reçeteyi değiştirmez.': 'Schlägt ein Rezept für ein Produkt oder Halbfertigprodukt ohne Rezept vor; bestehende Rezepte bleiben unverändert.',
  'Taslak vardiya planına vardiya ekler; personele duyurulmaz.': 'Fügt dem Dienstplanentwurf eine Schicht hinzu; das Personal wird nicht benachrichtigt.',
  'Yalnız taslak yazar.': 'Schreibt nur Entwürfe.',
  'Yazabileceği işlemler (isteğe bağlı)': 'Erlaubte Schreibvorgänge (optional)',
  'Yazmayı kapat': 'Schreiben deaktivieren',
  'Yeni müşteri ya da tedarikçi kartı önerir.': 'Schlägt eine neue Kunden- oder Lieferantenkarte vor.',
  'Yeni stok kategorisi önerir; boş kaldıkça geri alınabilir.': 'Schlägt eine neue Lagerkategorie vor; solange sie leer ist, kann sie rückgängig gemacht werden.',
  'Yetkinizle verebileceğiniz yazma işlemi yok.': 'Mit Ihren Rechten können Sie keine Schreibvorgänge freigeben.',
};

export default dict;
