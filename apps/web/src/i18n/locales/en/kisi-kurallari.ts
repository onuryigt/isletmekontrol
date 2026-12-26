import type { Dictionary } from '../../languages';

const dict: Dictionary = {
  'Satış ekranı PIN\'i kaldırılan kişi sayısı: {n}. Bu kişiler yeni PIN\'lerini Hesabım sayfasından kendileri belirlemeli.': 'People whose sales screen PIN was removed: {n}. They must set a new PIN themselves on the My account page.',
  '{kisi} adlı kişinin satış ekranı PIN\'i kaldırıldı. Yeni PIN\'ini Hesabım sayfasından kendisi belirlemeli.': 'The sales screen PIN of {kisi} was removed. They must set a new PIN themselves on the My account page.',
  'Satış ekranı PIN\'iniz kaldırıldı. Satış ekranına girmek için Hesabım sayfasından yeni PIN\'inizi belirleyin.': 'Your sales screen PIN was removed. To use the sales screen, set a new PIN on the My account page.',
  'Bu roldeki kişi satış ekranı PIN\'ini kendisi belirler (Hesabım sayfasından).': 'People in this role set their own sales screen PIN (on the My account page).',
  'Ekibe katıldınız': 'You joined the team',
  'Durumu düzenle': 'Edit status',
  'Başka bir şubede de açık adisyonu var.': 'There are also open checks at another branch.',
  'Açık kurye vardiyası': 'Open courier shift',
  'Üzerinde nakit var': 'Holding cash',
  'Paket: {n}': 'Deliveries: {n}',
  'Kuryede nakit ya da paket varsa önce satış ekranında paketleri sonuçlandırın, nakdi teslim alıp vardiyayı kapatın.': 'If the courier has cash or deliveries, first complete the deliveries on the sales screen, collect the cash and close the shift.',
  'Açık işler kontrol edilemedi. Pasife almadan önce kasayı ve mesaiyi kontrol edin.': 'Open tasks could not be checked. Check the till and time records before deactivating.',
  'Pasife almadan önce kasaları sayın ve çevrimdışı işlemleri eşitleyin.': 'Count the tills and sync offline transactions before deactivating.',
  'Satış ekranı PIN\'i durur; kişi yeniden etkinleşince geçerli olur.': 'The sales screen PIN is kept; it works again when the person is reactivated.',
};

export default dict;
