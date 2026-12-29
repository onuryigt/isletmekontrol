import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  'Bu ürün katalogda veya arşivde zaten var. Adı değiştirin veya satırı çıkarın.': 'Этот товар уже есть в каталоге или архиве. Измените название или уберите строку.',
  'Bu ad listede başka bir satırda da var. Adı değiştirin veya satırı çıkarın.': 'Это название есть и в другой строке. Измените название или уберите строку.',
  'Bu kategori satışa uygun değil. Farklı bir kategori yazın.': 'Эта категория не подходит для продажи. Введите другую категорию.',
  '{ilk}-{son} / {toplam} ürün': '{ilk}-{son} из {toplam} товаров',
  'Aynı ad birden çok kategoride geçiyordu. Satışta karışmasın diye {n} ürünün adına kategorisi eklendi: {adlar}': 'Одно и то же название встречалось в нескольких категориях. Чтобы не путать их при продаже, к названиям добавлена категория ({n}): {adlar}',
  'Menüde birebir tekrar eden {n} satır bir kez alındı.': 'Полностью повторяющиеся строки меню ({n}) взяты один раз.',
  'Sıradakine git': 'К следующей',
  '{toplam} üründen {n} tanesinde düzeltme gerekiyor. Hepsi düzelince kaydedebilirsiniz.': 'Нужно исправить {n} из {toplam} товаров. После этого можно сохранить.',
  'Katalogda olan {n} satırı çıkar': 'Убрать строки, которые уже есть в каталоге ({n})',
  'Kaydetmek için yukarıdaki onay kutusunu işaretleyin.': 'Чтобы сохранить, отметьте поле подтверждения выше.',
};

export default dict;
