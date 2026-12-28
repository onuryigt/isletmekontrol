import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  'Bu ürün katalogda veya arşivde zaten var. Adı değiştirin veya satırı çıkarın.': 'This product is already in the catalog or archive. Change the name or remove the row.',
  'Bu ad listede başka bir satırda da var. Adı değiştirin veya satırı çıkarın.': 'This name is also used in another row. Change the name or remove the row.',
  'Bu kategori satışa uygun değil. Farklı bir kategori yazın.': 'This category cannot be used for sales. Enter a different category.',
  '{ilk}-{son} / {toplam} ürün': '{ilk}-{son} of {toplam} products',
  'Aynı ad birden çok kategoride geçiyordu. Satışta karışmasın diye {n} ürünün adına kategorisi eklendi: {adlar}': 'The same name appeared in more than one category. To avoid mix-ups at the till, the category was added to {n} product names: {adlar}',
  'Menüde birebir tekrar eden {n} satır bir kez alındı.': '{n} exact duplicate rows in the menu were skipped.',
  'Sıradakine git': 'Go to next',
  '{toplam} üründen {n} tanesinde düzeltme gerekiyor. Hepsi düzelince kaydedebilirsiniz.': '{n} of {toplam} products need fixing. You can save once all are fixed.',
  'Katalogda olan {n} satırı çıkar': 'Remove {n} rows already in the catalog',
  'Kaydetmek için yukarıdaki onay kutusunu işaretleyin.': 'Tick the confirmation box above to save.',
};

export default dict;
