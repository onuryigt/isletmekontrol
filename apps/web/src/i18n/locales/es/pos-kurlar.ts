// Panel dili: es sözlüğü, "pos-kurlar" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '-20 ile 20 arası': 'Entre -20 y 20',
  '{kod} kendiliğinden güncellensin': 'Actualizar {kod} automáticamente',
  '{kod} payı (%)': 'Margen de {kod} (%)',
  '{tarih} bülteni, efektif alış kuru.': 'Boletín del {tarih}, tipo de compra de billetes.',
  '0,0001 ile 1000000 arasında, en fazla 6 ondalık basamak girin.': 'Introduce un valor entre 0,0001 y 1000000 con hasta 6 decimales.',
  'Başka döviz': 'Otras divisas',
  'Değişiklikleri incele': 'Revisar cambios',
  'Döviz kurları': 'Tipos de cambio',
  'Döviz kurları kaydedildi.': 'Tipos de cambio guardados.',
  'Döviz listesi doğrulanamadı.': 'No se pudo verificar la lista de divisas.',
  'Dövizle ödeme kapanacak.': 'Se desactivarán los pagos en divisas.',
  'ekle': 'añadir',
  'Güncel kurları getir': 'Actualizar tipos de cambio',
  'İşletme para birimi': 'Moneda de la empresa',
  'kapat': 'desactivar',
  'Kasada dövizle ödeme kapalı.': 'Los pagos en divisas están desactivados en caja.',
  'Kayıt doğrulanamadı. Güncel kurları kontrol edin.': 'No se pudo confirmar el guardado. Revisa los tipos actuales.',
  'Kayıtlı kur': 'Tipo guardado',
  'Kendiliğinden güncellenen kur, yeni bülten çıkınca kasaya geçer. Pay eksi yazılırsa kasada kur o kadar düşük olur.': 'Un tipo actualizado automáticamente llega a la caja cuando se publica un nuevo boletín. Un margen negativo baja el tipo de caja en esa medida.',
  'Kendiliğinden güncellenir, pay {oran}': 'Se actualiza automáticamente, margen {oran}',
  'Kendiliğinden güncellensin': 'Actualizar automáticamente',
  'Kur %20’den fazla değişiyor. Ondalık ayracını kontrol edin.': 'El tipo de cambio varía más del 20 %. Revisa el separador decimal.',
  'Kur okunuyor…': 'Leyendo los tipos…',
  'Kurlar başka bir ekranda değişti. Güncel listeyi açıp değişiklikleri yeniden kontrol edin.': 'Los tipos cambiaron en otra pantalla. Actualiza la lista y revisa los cambios.',
  'Kurları değiştirmek için işletme genelinde yetki gerekir.': 'Necesitas permisos para toda la empresa para modificar los tipos de cambio.',
  'Kurları kaydet': 'Guardar tipos de cambio',
  'Merkez Bankası bu dövizin kurunu yayınlamıyor; kuru elle yazın.': 'El banco central no publica el tipo de esta moneda; escríbalo a mano.',
  'Merkez Bankası kuru {kur} olduğu hâlde kendiliğinden yazılmadı: fark %20’den büyük. Kuru getirip kontrol edin ve kaydedin.': 'El tipo del Banco Central es {kur}, pero no se aplicó automáticamente: la diferencia supera el 20 %. Obtenga el tipo, revíselo y guárdelo.',
  'Merkez Bankası kurunu getir': 'Obtener tipos del banco central',
  'Payınız (%)': 'Su margen (%)',
  'Sunucu güncellenene kadar kurlar yalnızca görüntülenebilir.': 'Los tipos son de solo lectura hasta que se actualice el servidor.',
};

export default dict;
