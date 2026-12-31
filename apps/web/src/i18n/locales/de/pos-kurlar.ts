// Panel dili: de sözlüğü, "pos-kurlar" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '-20 ile 20 arası': 'Zwischen -20 und 20',
  '{kod} kendiliğinden güncellensin': '{kod} automatisch aktualisieren',
  '{kod} payı (%)': '{kod}-Aufschlag (%)',
  '{tarih} bülteni, efektif alış kuru.': 'Bulletin vom {tarih}, Ankaufskurs für Bargeld.',
  '0,0001 ile 1000000 arasında, en fazla 6 ondalık basamak girin.': 'Wert zwischen 0,0001 und 1000000 mit bis zu 6 Nachkommastellen eingeben.',
  'Başka döviz': 'Weitere Währungen',
  'Değişiklikleri incele': 'Änderungen prüfen',
  'Döviz kurları': 'Wechselkurse',
  'Döviz kurları kaydedildi.': 'Wechselkurse gespeichert.',
  'Döviz listesi doğrulanamadı.': 'Währungsliste konnte nicht überprüft werden.',
  'Dövizle ödeme kapanacak.': 'Fremdwährungszahlungen werden deaktiviert.',
  'ekle': 'hinzufügen',
  'Güncel kurları getir': 'Kurse neu laden',
  'İşletme para birimi': 'Betriebswährung',
  'kapat': 'deaktivieren',
  'Kasada dövizle ödeme kapalı.': 'Fremdwährungszahlungen sind an der Kasse deaktiviert.',
  'Kayıt doğrulanamadı. Güncel kurları kontrol edin.': 'Speicherung nicht bestätigt. Aktuelle Kurse prüfen.',
  'Kayıtlı kur': 'Gespeicherter Kurs',
  'Kendiliğinden güncellenen kur, yeni bülten çıkınca kasaya geçer. Pay eksi yazılırsa kasada kur o kadar düşük olur.': 'Ein automatisch aktualisierter Kurs gilt an der Kasse, sobald ein neues Bulletin erscheint. Ein negativer Aufschlag senkt den Kassenkurs entsprechend.',
  'Kendiliğinden güncellenir, pay {oran}': 'Wird automatisch aktualisiert, Aufschlag {oran}',
  'Kendiliğinden güncellensin': 'Automatisch aktualisieren',
  'Kur %20’den fazla değişiyor. Ondalık ayracını kontrol edin.': 'Der Kurs ändert sich um mehr als 20 %. Prüfen Sie das Dezimaltrennzeichen.',
  'Kur okunuyor…': 'Kurse werden gelesen…',
  'Kurlar başka bir ekranda değişti. Güncel listeyi açıp değişiklikleri yeniden kontrol edin.': 'Kurse wurden an einem anderen Gerät geändert. Liste neu laden und Änderungen prüfen.',
  'Kurları değiştirmek için işletme genelinde yetki gerekir.': 'Zum Ändern der Kurse ist eine Berechtigung für den gesamten Betrieb erforderlich.',
  'Kurları kaydet': 'Kurse speichern',
  'Merkez Bankası bu dövizin kurunu yayınlamıyor; kuru elle yazın.': 'Die Zentralbank veröffentlicht für diese Währung keinen Kurs; geben Sie ihn von Hand ein.',
  'Merkez Bankası kuru {kur} olduğu hâlde kendiliğinden yazılmadı: fark %20’den büyük. Kuru getirip kontrol edin ve kaydedin.': 'Der Zentralbankkurs beträgt {kur}, wurde aber nicht automatisch übernommen: Die Abweichung liegt über 20 %. Kurs abrufen, prüfen und speichern.',
  'Merkez Bankası kurunu getir': 'Zentralbankkurse abrufen',
  'Payınız (%)': 'Ihr Aufschlag (%)',
  'Sunucu güncellenene kadar kurlar yalnızca görüntülenebilir.': 'Bis zur Serveraktualisierung können Kurse nur angezeigt werden.',
};

export default dict;
