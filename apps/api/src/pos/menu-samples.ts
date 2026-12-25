/**
 * Sektöre göre örnek menüler. Yalnız ad ve kategori taşır; fiyat, alerjen ve
 * kalori yazılmaz: bunlar işletmeye özgüdür, uydurulmuş değer satışa geçmesin.
 * Ürün adının dilleri ürün kartındakilerdir (en, de, fr, ru, ar).
 */
import { tmsg } from '../i18n/msg';
import type { I18nNames } from './catalog-extras';

type Names = readonly [tr: string, en: string, de: string, fr: string, ru: string, ar: string];

const CATEGORIES = {
  hot: ['Sıcak İçecekler', 'Hot Drinks', 'Heiße Getränke', 'Boissons chaudes', 'Горячие напитки', 'المشروبات الساخنة'],
  coffee: ['Kahveler', 'Coffee', 'Kaffee', 'Cafés', 'Кофе', 'القهوة'],
  iced: ['Soğuk Kahveler', 'Iced Coffee', 'Eiskaffee', 'Cafés glacés', 'Холодный кофе', 'القهوة الباردة'],
  cold: ['Soğuk İçecekler', 'Cold Drinks', 'Kalte Getränke', 'Boissons fraîches', 'Холодные напитки', 'المشروبات الباردة'],
  breakfast: ['Kahvaltı', 'Breakfast', 'Frühstück', 'Petit-déjeuner', 'Завтрак', 'الفطور'],
  eggs: ['Yumurtalar', 'Eggs', 'Eierspeisen', 'Œufs', 'Блюда из яиц', 'أطباق البيض'],
  soup: ['Çorbalar', 'Soups', 'Suppen', 'Soupes', 'Супы', 'الشوربات'],
  starter: ['Başlangıçlar', 'Starters', 'Vorspeisen', 'Entrées', 'Закуски', 'المقبلات'],
  meze: ['Mezeler', 'Meze', 'Meze', 'Mezzés', 'Мезе', 'المازات'],
  salad: ['Salatalar', 'Salads', 'Salate', 'Salades', 'Салаты', 'السلطات'],
  main: ['Ana Yemekler', 'Main Courses', 'Hauptgerichte', 'Plats principaux', 'Основные блюда', 'الأطباق الرئيسية'],
  pasta: ['Makarnalar', 'Pasta', 'Pasta', 'Pâtes', 'Паста', 'المعكرونة'],
  pizza: ['Pizzalar', 'Pizzas', 'Pizzen', 'Pizzas', 'Пицца', 'البيتزا'],
  burger: ['Burgerler', 'Burgers', 'Burger', 'Burgers', 'Бургеры', 'البرغر'],
  sides: ['Yan Ürünler', 'Sides', 'Beilagen', 'Accompagnements', 'Гарниры', 'الأطباق الجانبية'],
  kebab: ['Kebaplar', 'Kebabs', 'Kebabs', 'Kebabs', 'Кебабы', 'الكباب'],
  doner: ['Dönerler', 'Doner', 'Döner', 'Döner', 'Донер', 'الشاورما'],
  pide: ['Pide ve Lahmacun', 'Pide and Lahmacun', 'Pide und Lahmacun', 'Pide et lahmacun', 'Пиде и лахмаджун', 'البيدا واللحم بعجين'],
  fish: ['Balıklar', 'Fish', 'Fisch', 'Poissons', 'Рыба', 'الأسماك'],
  seafood: ['Deniz Ürünleri', 'Seafood', 'Meeresfrüchte', 'Fruits de mer', 'Морепродукты', 'المأكولات البحرية'],
  sandwich: ['Sandviçler', 'Sandwiches', 'Sandwiches', 'Sandwichs', 'Сэндвичи', 'السندويشات'],
  dessert: ['Tatlılar', 'Desserts', 'Desserts', 'Desserts', 'Десерты', 'الحلويات'],
  cake: ['Pastalar', 'Cakes', 'Torten', 'Gâteaux', 'Торты', 'الكعك'],
  pastry: ['Hamur İşleri', 'Pastries', 'Gebäck', 'Viennoiseries et feuilletés', 'Выпечка', 'المعجنات'],
} as const satisfies Record<string, Names>;

const DISHES = {
  tea: ['Çay', 'Tea', 'Tee', 'Thé', 'Чай', 'شاي'],
  herbal: ['Bitki Çayı', 'Herbal Tea', 'Kräutertee', 'Tisane', 'Травяной чай', 'شاي أعشاب'],
  turkish: ['Türk Kahvesi', 'Turkish Coffee', 'Türkischer Kaffee', 'Café turc', 'Кофе по-турецки', 'قهوة تركية'],
  espresso: ['Espresso', 'Espresso', 'Espresso', 'Espresso', 'Эспрессо', 'إسبريسو'],
  americano: ['Americano', 'Americano', 'Americano', 'Americano', 'Американо', 'أمريكانو'],
  latte: ['Latte', 'Latte', 'Latte', 'Latte', 'Латте', 'لاتيه'],
  cappuccino: ['Cappuccino', 'Cappuccino', 'Cappuccino', 'Cappuccino', 'Капучино', 'كابتشينو'],
  filter: ['Filtre Kahve', 'Filter Coffee', 'Filterkaffee', 'Café filtre', 'Фильтр-кофе', 'قهوة مفلترة'],
  chocolate: ['Sıcak Çikolata', 'Hot Chocolate', 'Heiße Schokolade', 'Chocolat chaud', 'Горячий шоколад', 'شوكولاتة ساخنة'],
  icedLatte: ['Buzlu Latte', 'Iced Latte', 'Iced Latte', 'Latte glacé', 'Айс-латте', 'لاتيه مثلج'],
  icedAmericano: ['Buzlu Americano', 'Iced Americano', 'Iced Americano', 'Americano glacé', 'Айс-американо', 'أمريكانو مثلج'],
  coldBrew: ['Soğuk Demleme Kahve', 'Cold Brew', 'Cold Brew', 'Café infusé à froid', 'Колд брю', 'قهوة باردة التحضير'],
  water: ['Su', 'Water', 'Wasser', 'Eau', 'Вода', 'ماء'],
  soda: ['Maden Suyu', 'Sparkling Mineral Water', 'Mineralwasser', 'Eau gazeuse', 'Минеральная вода', 'مياه معدنية فوارة'],
  cola: ['Kola', 'Cola', 'Cola', 'Cola', 'Кола', 'كولا'],
  ayran: ['Ayran', 'Ayran', 'Ayran', 'Ayran', 'Айран', 'عيران'],
  lemonade: ['Limonata', 'Lemonade', 'Limonade', 'Citronnade', 'Лимонад', 'ليموناضة'],
  orange: ['Taze Portakal Suyu', 'Fresh Orange Juice', 'Frischer Orangensaft', 'Jus d’orange frais', 'Свежий апельсиновый сок', 'عصير برتقال طازج'],
  icedTea: ['Soğuk Çay', 'Iced Tea', 'Eistee', 'Thé glacé', 'Холодный чай', 'شاي مثلج'],
  turnip: ['Şalgam', 'Fermented Turnip Juice', 'Fermentierter Rübensaft', 'Jus de navet fermenté', 'Шалгам', 'عصير اللفت المخمّر'],
  spread: ['Serpme Kahvaltı', 'Traditional Breakfast Spread', 'Türkisches Frühstück', 'Petit-déjeuner turc complet', 'Турецкий завтрак', 'فطور تركي متنوع'],
  plate: ['Kahvaltı Tabağı', 'Breakfast Plate', 'Frühstücksteller', 'Assiette petit-déjeuner', 'Завтрак на тарелке', 'طبق فطور'],
  honey: ['Bal ve Kaymak', 'Honey and Clotted Cream', 'Honig mit Kaymak', 'Miel et crème kaymak', 'Мёд с каймаком', 'عسل وقشطة'],
  menemen: ['Menemen', 'Menemen', 'Menemen', 'Menemen', 'Менемен', 'مينيمين'],
  omelette: ['Peynirli Omlet', 'Cheese Omelette', 'Käseomelett', 'Omelette au fromage', 'Омлет с сыром', 'أومليت بالجبن'],
  sucuk: ['Sucuklu Yumurta', 'Eggs with Sucuk Sausage', 'Eier mit Sucuk', 'Œufs au sucuk', 'Яичница с суджуком', 'بيض بالسجق'],
  friedEggs: ['Sahanda Yumurta', 'Fried Eggs', 'Spiegeleier', 'Œufs au plat', 'Яичница-глазунья', 'بيض مقلي'],
  lentil: ['Mercimek Çorbası', 'Lentil Soup', 'Linsensuppe', 'Soupe de lentilles', 'Чечевичный суп', 'شوربة عدس'],
  ezogelin: ['Ezogelin Çorbası', 'Ezogelin Soup', 'Ezogelin-Suppe', 'Soupe ezogelin', 'Суп эзогелин', 'شوربة إزوجلين'],
  fishSoup: ['Balık Çorbası', 'Fish Soup', 'Fischsuppe', 'Soupe de poisson', 'Рыбный суп', 'شوربة سمك'],
  sigara: ['Sigara Böreği', 'Fried Cheese Rolls', 'Käseröllchen', 'Cigares au fromage', 'Жареные рулетики с сыром', 'لفائف الجبن المقلية'],
  hummus: ['Humus', 'Hummus', 'Hummus', 'Houmous', 'Хумус', 'حمص'],
  haydari: ['Haydari', 'Haydari Yoghurt Dip', 'Haydari-Joghurtdip', 'Haydari (yaourt aux herbes)', 'Хайдари', 'حيدري'],
  ezme: ['Acılı Ezme', 'Spicy Tomato Relish', 'Scharfe Tomatenpaste', 'Ezme épicé', 'Острая закуска эзме', 'إزمه حارة'],
  eggplant: ['Patlıcan Salatası', 'Smoked Aubergine Salad', 'Auberginensalat', 'Caviar d’aubergine', 'Салат из баклажанов', 'سلطة الباذنجان'],
  shepherd: ['Çoban Salatası', 'Shepherd’s Salad', 'Hirtensalat', 'Salade du berger', 'Салат чобан', 'سلطة الراعي'],
  caesar: ['Sezar Salata', 'Caesar Salad', 'Caesar Salad', 'Salade César', 'Салат «Цезарь»', 'سلطة سيزر'],
  season: ['Mevsim Salata', 'Seasonal Salad', 'Saisonsalat', 'Salade de saison', 'Сезонный салат', 'سلطة موسمية'],
  arugula: ['Roka Salatası', 'Rocket Salad', 'Rucolasalat', 'Salade de roquette', 'Салат из рукколы', 'سلطة الجرجير'],
  grillKofte: ['Izgara Köfte', 'Grilled Meatballs', 'Gegrillte Köfte', 'Boulettes grillées', 'Кёфте на гриле', 'كفتة مشوية'],
  chicken: ['Izgara Tavuk', 'Grilled Chicken', 'Gegrilltes Hähnchen', 'Poulet grillé', 'Курица на гриле', 'دجاج مشوي'],
  saute: ['Et Sote', 'Sautéed Beef', 'Sautiertes Rindfleisch', 'Sauté de bœuf', 'Соте из говядины', 'سوتيه لحم'],
  schnitzel: ['Tavuk Şinitzel', 'Chicken Schnitzel', 'Hähnchenschnitzel', 'Escalope de poulet panée', 'Куриный шницель', 'شنيتزل دجاج'],
  bolognese: ['Spagetti Bolonez', 'Spaghetti Bolognese', 'Spaghetti Bolognese', 'Spaghetti bolognaise', 'Спагетти болоньезе', 'سباغيتي بولونيز'],
  alfredo: ['Fettuccine Alfredo', 'Fettuccine Alfredo', 'Fettuccine Alfredo', 'Fettuccine Alfredo', 'Феттучине Альфредо', 'فيتوتشيني ألفريدو'],
  arrabbiata: ['Penne Arrabbiata', 'Penne Arrabbiata', 'Penne Arrabbiata', 'Penne arrabbiata', 'Пенне арраббьята', 'بيني أرابياتا'],
  margherita: ['Pizza Margherita', 'Pizza Margherita', 'Pizza Margherita', 'Pizza Margherita', 'Пицца «Маргарита»', 'بيتزا مارغريتا'],
  mixed: ['Karışık Pizza', 'Mixed Pizza', 'Gemischte Pizza', 'Pizza mixte', 'Пицца ассорти', 'بيتزا مشكّلة'],
  veggiePizza: ['Sebzeli Pizza', 'Vegetable Pizza', 'Gemüsepizza', 'Pizza aux légumes', 'Овощная пицца', 'بيتزا بالخضار'],
  tunaPizza: ['Ton Balıklı Pizza', 'Tuna Pizza', 'Thunfischpizza', 'Pizza au thon', 'Пицца с тунцом', 'بيتزا بالتونة'],
  fourCheese: ['Dört Peynirli Pizza', 'Four Cheese Pizza', 'Vier-Käse-Pizza', 'Pizza quatre fromages', 'Пицца «Четыре сыра»', 'بيتزا الأجبان الأربعة'],
  hamburger: ['Hamburger', 'Hamburger', 'Hamburger', 'Hamburger', 'Гамбургер', 'همبرغر'],
  cheeseburger: ['Cheeseburger', 'Cheeseburger', 'Cheeseburger', 'Cheeseburger', 'Чизбургер', 'تشيز برغر'],
  chickenBurger: ['Tavuk Burger', 'Chicken Burger', 'Hähnchenburger', 'Burger au poulet', 'Куриный бургер', 'برغر دجاج'],
  mushroomBurger: ['Mantarlı Burger', 'Mushroom Burger', 'Pilzburger', 'Burger aux champignons', 'Бургер с грибами', 'برغر بالفطر'],
  veggieBurger: ['Sebze Burger', 'Veggie Burger', 'Gemüseburger', 'Burger végétarien', 'Овощной бургер', 'برغر نباتي'],
  fries: ['Patates Kızartması', 'French Fries', 'Pommes frites', 'Frites', 'Картофель фри', 'بطاطس مقلية'],
  onion: ['Soğan Halkası', 'Onion Rings', 'Zwiebelringe', 'Rondelles d’oignon', 'Луковые кольца', 'حلقات البصل'],
  nuggets: ['Tavuk Nugget', 'Chicken Nuggets', 'Chicken Nuggets', 'Nuggets de poulet', 'Куриные наггетсы', 'ناغتس دجاج'],
  rice: ['Pilav', 'Rice Pilaf', 'Reispilaw', 'Riz pilaf', 'Плов', 'أرز بيلاف'],
  adana: ['Adana Kebap', 'Adana Kebab', 'Adana Kebab', 'Adana kebab', 'Адана-кебаб', 'كباب أضنة'],
  urfa: ['Urfa Kebap', 'Urfa Kebab', 'Urfa Kebab', 'Urfa kebab', 'Урфа-кебаб', 'كباب أورفا'],
  shish: ['Kuzu Şiş', 'Lamb Shish', 'Lammspieß', 'Brochette d’agneau', 'Шашлык из баранины', 'شيش لحم غنم'],
  chickenShish: ['Tavuk Şiş', 'Chicken Shish', 'Hähnchenspieß', 'Brochette de poulet', 'Куриный шашлык', 'شيش طاووق'],
  iskender: ['İskender', 'Iskender Kebab', 'Iskender Kebab', 'Iskender kebab', 'Искендер-кебаб', 'كباب إسكندر'],
  doner: ['Et Döner', 'Beef Doner', 'Rinderdöner', 'Döner de bœuf', 'Донер из говядины', 'شاورما لحم'],
  chickenDoner: ['Tavuk Döner', 'Chicken Doner', 'Hähnchendöner', 'Döner de poulet', 'Куриный донер', 'شاورما دجاج'],
  durum: ['Döner Dürüm', 'Doner Wrap', 'Dürüm Döner', 'Döner en galette', 'Донер в лаваше', 'لفافة شاورما'],
  lahmacun: ['Lahmacun', 'Lahmacun', 'Lahmacun', 'Lahmacun', 'Лахмаджун', 'لحم بعجين'],
  kasarli: ['Kaşarlı Pide', 'Cheese Pide', 'Käse-Pide', 'Pide au fromage', 'Пиде с сыром', 'بيدا بالجبن'],
  kiymali: ['Kıymalı Pide', 'Minced Meat Pide', 'Hackfleisch-Pide', 'Pide à la viande hachée', 'Пиде с фаршем', 'بيدا باللحم المفروم'],
  levrek: ['Levrek Izgara', 'Grilled Sea Bass', 'Gegrillter Wolfsbarsch', 'Bar grillé', 'Сибас на гриле', 'قاروص مشوي'],
  cipura: ['Çipura Izgara', 'Grilled Sea Bream', 'Gegrillte Dorade', 'Daurade grillée', 'Дорада на гриле', 'دنيس مشوي'],
  hamsi: ['Hamsi Tava', 'Fried Anchovies', 'Gebratene Sardellen', 'Anchois frits', 'Жареные анчоусы', 'أنشوجة مقلية'],
  salmon: ['Somon Izgara', 'Grilled Salmon', 'Gegrillter Lachs', 'Saumon grillé', 'Лосось на гриле', 'سلمون مشوي'],
  calamari: ['Kalamar Tava', 'Fried Calamari', 'Frittierte Calamari', 'Calamars frits', 'Жареные кальмары', 'كاليماري مقلي'],
  shrimp: ['Karides Güveç', 'Shrimp Casserole', 'Garnelentopf', 'Cassolette de crevettes', 'Креветки в горшочке', 'طاجن روبيان'],
  octopus: ['Ahtapot Izgara', 'Grilled Octopus', 'Gegrillter Oktopus', 'Poulpe grillé', 'Осьминог на гриле', 'أخطبوط مشوي'],
  toast: ['Kaşarlı Tost', 'Cheese Toastie', 'Käsetoast', 'Toast au fromage', 'Тост с сыром', 'توست بالجبن'],
  mixedToast: ['Karışık Tost', 'Mixed Toastie', 'Gemischter Toast', 'Toast mixte', 'Тост ассорти', 'توست مشكّل'],
  club: ['Kulüp Sandviç', 'Club Sandwich', 'Club-Sandwich', 'Club sandwich', 'Клубный сэндвич', 'كلوب ساندويتش'],
  simit: ['Simit', 'Simit', 'Simit', 'Simit', 'Симит', 'سميط'],
  pogaca: ['Peynirli Poğaça', 'Cheese Pogaca', 'Käse-Poğaça', 'Poğaça au fromage', 'Погача с сыром', 'بوغاتشا بالجبن'],
  acma: ['Açma', 'Soft Bagel', 'Açma (weicher Hefekringel)', 'Açma (brioche salée)', 'Ачма', 'أتشما'],
  borek: ['Su Böreği', 'Water Borek', 'Su Böreği (Schichtgebäck)', 'Börek feuilleté au fromage', 'Су-бёрек', 'بوريك الماء'],
  croissant: ['Kruvasan', 'Croissant', 'Croissant', 'Croissant', 'Круассан', 'كرواسون'],
  baklava: ['Baklava', 'Baklava', 'Baklava', 'Baklava', 'Пахлава', 'بقلاوة'],
  kunefe: ['Künefe', 'Kunefe', 'Künefe', 'Künefe', 'Кюнефе', 'كنافة'],
  sutlac: ['Fırın Sütlaç', 'Baked Rice Pudding', 'Gebackener Milchreis', 'Riz au lait au four', 'Запечённый рисовый пудинг', 'أرز بالحليب مخبوز'],
  sanSebastian: ['San Sebastian Cheesecake', 'San Sebastian Cheesecake', 'San-Sebastian-Käsekuchen', 'Cheesecake San Sebastian', 'Чизкейк «Сан-Себастьян»', 'تشيز كيك سان سيباستيان'],
  brownie: ['Brownie', 'Brownie', 'Brownie', 'Brownie', 'Брауни', 'براوني'],
  tiramisu: ['Tiramisu', 'Tiramisu', 'Tiramisu', 'Tiramisu', 'Тирамису', 'تيراميسو'],
  chocoCake: ['Çikolatalı Pasta', 'Chocolate Cake', 'Schokoladentorte', 'Gâteau au chocolat', 'Шоколадный торт', 'كعكة الشوكولاتة'],
  fruitCake: ['Meyveli Pasta', 'Fruit Cake', 'Obsttorte', 'Gâteau aux fruits', 'Фруктовый торт', 'كعكة الفواكه'],
  eclair: ['Ekler', 'Éclair', 'Eclair', 'Éclair', 'Эклер', 'إكلير'],
  cookie: ['Kurabiye', 'Cookie', 'Keks', 'Biscuit', 'Печенье', 'بسكويت'],
  semolina: ['İrmik Helvası', 'Semolina Halva', 'Grießhalva', 'Halva de semoule', 'Манная халва', 'حلاوة السميد'],
} as const satisfies Record<string, Names>;

type CategoryKey = keyof typeof CATEGORIES;
type DishKey = keyof typeof DISHES;
const COLD = ['water', 'soda', 'cola', 'icedTea'] as const;

const MENUS = {
  CAFE: { name: tmsg('Kafe'), menu: {
    coffee: ['turkish', 'espresso', 'americano', 'latte', 'cappuccino', 'filter'], iced: ['icedLatte', 'icedAmericano', 'coldBrew'], hot: ['tea', 'herbal', 'chocolate'],
    cold: [...COLD, 'lemonade', 'orange'], sandwich: ['toast', 'mixedToast', 'club'], dessert: ['sanSebastian', 'brownie', 'tiramisu'],
  } },
  RESTAURANT: { name: tmsg('Restoran'), menu: {
    soup: ['lentil', 'ezogelin'], starter: ['sigara', 'hummus', 'fries'], salad: ['shepherd', 'caesar', 'season'], main: ['grillKofte', 'chicken', 'saute', 'schnitzel'],
    pasta: ['bolognese', 'alfredo'], dessert: ['sutlac', 'baklava'], cold: [...COLD, 'ayran'], hot: ['tea', 'turkish'],
  } },
  KEBAB: { name: tmsg('Kebap ve döner'), menu: {
    soup: ['lentil', 'ezogelin'], meze: ['haydari', 'ezme', 'eggplant'], kebab: ['adana', 'urfa', 'shish', 'chickenShish'], doner: ['doner', 'chickenDoner', 'iskender', 'durum'],
    pide: ['lahmacun', 'kasarli', 'kiymali'], salad: ['shepherd'], dessert: ['kunefe', 'baklava'], cold: [...COLD, 'ayran', 'turnip'], hot: ['tea'],
  } },
  PIZZERIA: { name: tmsg('Pizzacı'), menu: {
    pizza: ['margherita', 'mixed', 'veggiePizza', 'tunaPizza', 'fourCheese'], pasta: ['bolognese', 'alfredo', 'arrabbiata'], salad: ['caesar', 'arugula'],
    sides: ['fries', 'onion'], dessert: ['tiramisu', 'brownie'], cold: [...COLD, 'ayran', 'lemonade'],
  } },
  BURGER: { name: tmsg('Burgerci'), menu: {
    burger: ['hamburger', 'cheeseburger', 'chickenBurger', 'mushroomBurger', 'veggieBurger'], sides: ['fries', 'onion', 'nuggets'], salad: ['caesar'],
    dessert: ['brownie', 'cookie'], cold: [...COLD, 'ayran', 'lemonade'],
  } },
  SEAFOOD: { name: tmsg('Balık restoranı'), menu: {
    soup: ['fishSoup'], meze: ['haydari', 'hummus', 'ezme', 'eggplant'], salad: ['season', 'arugula'], seafood: ['calamari', 'shrimp', 'octopus'],
    fish: ['levrek', 'cipura', 'hamsi', 'salmon'], dessert: ['semolina', 'sutlac'], cold: [...COLD], hot: ['tea', 'turkish'],
  } },
  BREAKFAST: { name: tmsg('Kahvaltı salonu'), menu: {
    breakfast: ['spread', 'plate', 'honey'], eggs: ['menemen', 'omelette', 'sucuk', 'friedEggs'], pastry: ['simit', 'pogaca', 'borek'], sandwich: ['toast', 'mixedToast'],
    hot: ['tea', 'herbal', 'turkish', 'filter'], cold: [...COLD, 'orange'],
  } },
  BAKERY: { name: tmsg('Pastane ve fırın'), menu: {
    pastry: ['simit', 'pogaca', 'acma', 'borek', 'croissant'], cake: ['chocoCake', 'fruitCake', 'sanSebastian'], dessert: ['eclair', 'cookie', 'baklava', 'sutlac'],
    hot: ['tea', 'turkish', 'filter'], cold: [...COLD, 'lemonade'],
  } },
} satisfies Record<string, { name: string; menu: Partial<Record<CategoryKey, readonly DishKey[]>> }>;

export type SampleSector = keyof typeof MENUS;
export const SAMPLE_SECTORS = Object.keys(MENUS) as SampleSector[];

export interface SampleItem { key: string; name: string; nameI18n: I18nNames; category: string }

const i18n = ([, en, de, fr, ru, ar]: Names): I18nNames => ({ en, de, fr, ru, ar });
export const sampleName = (sector: SampleSector) => MENUS[sector].name;

/** Seçilen sektörün ürünleri, menüdeki sırasıyla. */
export function sampleItems(sector: SampleSector): SampleItem[] {
  return (Object.entries(MENUS[sector].menu) as [CategoryKey, readonly DishKey[]][])
    .flatMap(([c, keys]) => keys.map((key) => ({ key, name: DISHES[key][0], nameI18n: i18n(DISHES[key]), category: CATEGORIES[c][0] })));
}

/** Örnek kategori adının diğer dilleri (yalnız yeni açılan kategoriye yazılır). */
export const sampleCategoryI18n = new Map<string, I18nNames>(Object.values(CATEGORIES).map((c: Names) => [c[0], i18n(c)]));

const HINTS: [SampleSector, RegExp][] = [
  ['KEBAB', /kebap|döner|ocakbaşi|pide|lahmacun|kebab/], ['PIZZERIA', /pizza/], ['BURGER', /burger/], ['SEAFOOD', /balik|deniz ürün|fish|seafood/],
  ['BREAKFAST', /kahvalti|breakfast/], ['BAKERY', /pastane|firin|unlu mamul|tatli|bakery/], ['CAFE', /kafe|cafe|café|kahve|coffee/], ['RESTAURANT', /restoran|restaurant|lokanta/],
];
/** İşletmenin serbest yazılmış sektöründen öneri; tanınmıyorsa `null`. */
export function suggestedSector(sector: string | null | undefined): SampleSector | null {
  const text = (sector ?? '').toLocaleLowerCase('tr').replace(/ı/g, 'i'); // "PIZZA" ile "pizza" aynıdır
  return HINTS.find(([, re]) => re.test(text))?.[0] ?? null;
}
