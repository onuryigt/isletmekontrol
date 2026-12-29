// Panel dili: de sözlüğü, "satis-saati" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  'Bu saatlerin dışında ürün kasada satılamaz (ör. kahvaltı tabağı 07:00–11:00). Şubenin saati geçerlidir; 22:00–02:00 gibi gece yarısını aşan aralık da olur.': 'Außerhalb dieser Zeiten kann der Artikel an der Kasse nicht verkauft werden (z. B. Frühstücksteller 07:00–11:00). Es gilt die Ortszeit der Filiale; auch Zeiträume über Mitternacht wie 22:00–02:00 sind möglich.',
  'Bu tutar listede var.': 'Dieser Betrag ist bereits in der Liste.',
  'Hazır yükleme tutarları': 'Vorgegebene Aufladebeträge',
  'Kasada müşteri hesabına QR ile bakiye yüklerken çıkan düğmeler. En çok 6 tutar; boşsa düğme çıkmaz.': 'Schaltflächen an der Kasse beim Aufladen eines Kundenkontos per QR. Höchstens 6 Beträge; leer: keine Schaltflächen.',
  'Önceden seçili yükleme tutarı': 'Vorausgewählter Aufladebetrag',
  'Satıldığı günler (seçilmezse her gün)': 'Verkaufstage (ohne Auswahl jeden Tag)',
  'Satış başlangıcı': 'Verkaufsbeginn',
  'Satış başlangıcını ve bitişini birlikte, birbirinden farklı yazın.': 'Geben Sie Verkaufsbeginn und Verkaufsende zusammen und unterschiedlich ein.',
  'Satış bitişi': 'Verkaufsende',
  'Satış saatini ya da en az bir günü seçin.': 'Wählen Sie Verkaufszeiten oder mindestens einen Tag.',
  'Satış saatleri': 'Verkaufszeiten',
  'Yalnız belirli saat ve günlerde sat': 'Nur zu bestimmten Zeiten und Tagen verkaufen',
  'Yükleme kutusu bu tutarla açılır; kasiyer değiştirebilir.': 'Das Aufladefeld öffnet sich mit diesem Betrag; die Kasse kann ihn ändern.',
  'Yükleme tutarı 0,01 ile 10.000.000 arasında olmalı.': 'Der Aufladebetrag muss zwischen 0,01 und 10.000.000 liegen.',
};

export default dict;
