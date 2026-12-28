// Panel dili: de sözlüğü, "dis-asistan" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{ad} adını değiştir': '{ad} umbenennen',
  '{ad} yazma izinleri': 'Schreibrechte für {ad}',
  '{n} çağrı, {hata} hata': '{n} Aufrufe, {hata} Fehler',
  '{n} işlem açık': '{n} Vorgänge erlaubt',
  'Açılan stok kartı arşive taşınır.': 'Der angelegte Lagerartikel wird ins Archiv verschoben.',
  'Asistan hiçbir şeyi silemez ya da kesinleştiremez.': 'Der Assistent kann nichts löschen oder endgültig buchen.',
  'Bağlandı: {tarih}': 'Verbunden: {tarih}',
  'Bağlantının adını değiştir': 'Verbindung umbenennen',
  'Bağlı asistanların istekleri. Tarih seçmezseniz son 30 gün.': 'Anfragen der verbundenen Assistenten. Ohne Datumsauswahl die letzten 30 Tage.',
  'Bu istek bu cihazdaki bir uygulamadan geliyor. Uygulamayı siz açmadıysanız reddedin.': 'Diese Anfrage kommt von einer App auf diesem Gerät. Lehnen Sie ab, wenn Sie die App nicht geöffnet haben.',
  'Çağrı kaydı': 'Aufrufprotokoll',
  'En az bir grup seçin. Asistan yalnız sizin görebildiğiniz veriyi okur.': 'Wählen Sie mindestens eine Gruppe. Der Assistent liest nur Daten, die Sie sehen können.',
  'Eşleme kuralı arşive taşınır. Önceden kesilmiş faturalar değişmez.': 'Die Zuordnungsregel wird ins Archiv verschoben. Bereits ausgestellte Rechnungen ändern sich nicht.',
  'Günlük çağrılar': 'Aufrufe pro Tag',
  'Öneri ayrıntısı': 'Details des Vorschlags',
  'Panelde onayınızı bekler.': 'Wartet im Panel auf Ihre Freigabe.',
  'Yalnız taslak yazar.': 'Schreibt nur Entwürfe.',
  'Yazabileceği işlemler (isteğe bağlı)': 'Erlaubte Schreibvorgänge (optional)',
  'Yazmayı kapat': 'Schreiben deaktivieren',
  'Yetkinizle verebileceğiniz yazma işlemi yok.': 'Mit Ihren Rechten können Sie keine Schreibvorgänge freigeben.',
};

export default dict;
