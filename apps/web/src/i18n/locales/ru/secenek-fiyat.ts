// Panel dili: ru sözlüğü, "secenek-fiyat" parçası. Anahtar Türkçe kaynak metindir; eksik anahtar Türkçe görünür.
// Ayrıntı: docs/kardo-ustunluk/06-dil-ikinci-asama.md. Elle düzenlenebilir; `node scripts/i18n-parca.mjs` sıralı yazar.
import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  '{ad}: {sube} fiyatı': '{ad}: цена, {sube}',
  '{ad}: bu üründe en az': '{ad}: минимум для этого товара',
  '{ad}: bu üründe en çok': '{ad}: максимум для этого товара',
  '{ad}: bu üründe seçim sınırı': '{ad}: лимит выбора для этого товара',
  '{etiket}: çarpan': '{etiket}: множитель',
  '{grup}: şube fiyatları': '{grup}: цены филиалов',
  '{sube} ({adet} ayrı fiyat)': '{sube} (свои цены: {adet})',
  '{sube} şubesinin fiyatları kaydedildi.': 'Цены филиала «{sube}» сохранены.',
  '0,001 ile {enCok} arasında, en çok üç ondalık yazın.': 'Введите число от 0,001 до {enCok}, не более трёх знаков после запятой.',
  'Ayrı fiyatı olan şube: {subeler}': 'Филиалы со своей ценой: {subeler}',
  'Boşsa yalnız ek fiyat': 'Если пусто, действует только доплата',
  'Bu oranın KDV grubu yok; grup açılmadan yazar kasaya gönderilemez.': 'Для этой ставки нет группы НДС; без группы её нельзя отправить на фискальную кассу.',
  'Bu üründe ayrı sınır': 'Свой лимит для этого товара',
  'Çarpan {carpan}': 'Множитель {carpan}',
  'En az 0 ile {sinir}, en çok 1 ile {sinir} arasında bir sayı olmalı.': 'Минимум должен быть от 0 до {sinir}, максимум от 1 до {sinir}.',
  'Fiyat: ürünün fiyatı × {carpan}, üstüne ek fiyat. ': 'Цена: цена товара × {carpan} плюс доплата. ',
  'Fiyatını değiştirebileceğiniz şube yok.': 'Нет филиала, цены которого вы можете изменить.',
  'Merkez: {fiyat}': 'Центр: {fiyat}',
  'Örn. 1,5': 'Напр. 1,5',
  'Reçete {carpan} ile çarpılır; bağlı stok malzemesi ayrıca bir kez düşer. Stok bağına reçetenin tamamını yazmayın.': 'Рецепт умножается на {carpan}; связанный складской ингредиент дополнительно списывается один раз. Не указывайте в складской связи весь рецепт.',
  'Reçete de {carpan} ile çarpılır.': 'Рецепт тоже умножается на {carpan}.',
  'Seçeneğin ek fiyatı şubeye göre değişebilir. Boş bıraktığınız seçenekte merkez fiyatı geçer; paket ya da QR fiyatı varsa orada o geçer.': 'Доплата за вариант может отличаться по филиалам. Для пустых вариантов действует цена центра; если есть цена доставки или QR, там действует она.',
  'Seçtiğiniz şube artık listede yok. Kaydedilmemiş fiyatlar silindi.': 'Выбранного филиала больше нет в списке. Несохранённые цены удалены.',
  'Son değiştiren: {ad}': 'Последнее изменение: {ad}',
  'Şube değişince kaydedilmemiş fiyatlar silinir.': 'При смене филиала несохранённые цены сбрасываются.',
  'Şube fiyatlarını kaydet': 'Сохранить цены филиала',
  'Ürünün oranı': 'Ставка товара',
  'Yalnız bu üründe geçer. Boş kutuda grubun kendi sınırı kalır.': 'Действует только для этого товара. Пустое поле оставляет лимит группы.',
};

export default dict;
