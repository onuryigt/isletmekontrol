/** Kurulum sihirbazı iletileri. */
const sozluk: Record<string, string> = {
  "Bölüm adı 1 ile 40 karakter arasında olmalı.": "Название зала должно содержать от 1 до 40 символов.",
  "Bir bölüme en çok 200 masa eklenir.": "В один зал можно добавить не более 200 столов.",
  "Hizmetler yalnız işletme adımında seçilir.": "Услуги выбираются только на шаге заведения.",
  "Menü yöntemi yalnız menü adımında seçilir.": "Способ ввода меню выбирается только на шаге меню.",
  "En az bir hizmet seçin.": "Выберите хотя бы одну услугу.",
  "Bu adım atlanamaz; kasa bu bilgi olmadan satış yapamaz.": "Этот шаг нельзя пропустить: без этих данных касса не может продавать.",
  "Kurulum bitmedi: eksik adımlar var.": "Настройка не завершена: не хватает шагов.",
  "Kurulum başka bir ekranda değişti. Güncel hâli yükleyip yeniden deneyin.": "Настройка была изменена на другом экране. Загрузите актуальную версию и повторите попытку.",
  "\"{name}\" bölümü listede iki kez var.": "Зал «{name}» указан в списке дважды.",
  "Toplu ekleme kaydı bulunamadı.": "Массовое добавление не найдено.",
  "Bu toplu ekleme zaten geri alındı.": "Это массовое добавление уже отменено.",
  "\"{name}\" bölümünde bu kadar masaya yer yok. Masaları iki bölüme ayırın.": "В зале «{name}» нет места для такого количества столов. Разделите столы на два зала.",
  "Katalog bu sırada başka bir ekranda değişti. Hiçbir ürün eklenmedi; yeniden deneyin.": "Каталог был изменён на другом экране. Товары не добавлены; повторите попытку.",
  "Kurulum adımı kaydedildi": "Шаг настройки сохранён",
  "Kurulum bitirildi": "Настройка завершена",
  "Kurulum yeniden açıldı": "Настройка открыта снова",
  "Kurulumda masalar topluca eklendi": "Столы массово добавлены при настройке",
  "Kurulumdaki toplu ekleme geri alındı": "Массовое добавление при настройке отменено",
};

export default sozluk;
