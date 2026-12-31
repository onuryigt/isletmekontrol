/**
 * Misafirin gördüğü cümleler (QR menü, kiosk, geri bildirim) altı dilde. Panelin dilinden bağımsızdır:
 * misafirin menüde seçtiği dil geçer. Anahtar Türkçe metnin kendisidir; sözlükte olmayan metin
 * derlenmez. Kısa düğme adları guestWords.ts'tedir.
 */
const LANGS = ['en', 'de', 'fr', 'es', 'ru', 'ar'] as const;
type Row = readonly [en: string, de: string, fr: string, es: string, ru: string, ar: string];
const SAY = {
  'Masanıza dokunun': ['Tap your table', 'Tippen Sie auf Ihren Tisch', 'Touchez votre table', 'Toque su mesa', 'Нажмите на свой стол', 'اضغط على طاولتك'],
  'Döviz karşılığı': ['Show prices also in', 'Preise zusätzlich in', 'Afficher aussi les prix en', 'Mostrar precios también en', 'Показывать цены также в', 'عرض الأسعار أيضًا بعملة'],
  'Gösterme': ["Don't show", 'Nicht anzeigen', 'Ne pas afficher', 'No mostrar', 'Не показывать', 'عدم العرض'],
  'Döviz tutarları yaklaşıktır. Hesabınız {birim} olarak kesilir.': ['Converted prices are approximate. Your bill is in {birim}.', 'Umgerechnete Preise sind ungefähre Angaben. Ihre Rechnung wird in {birim} ausgestellt.', 'Les prix convertis sont approximatifs. Votre addition est établie en {birim}.', 'Los precios convertidos son aproximados. Su cuenta se emite en {birim}.', 'Пересчитанные цены приблизительны. Счёт выставляется в {birim}.', 'الأسعار المحوّلة تقريبية. تصدر فاتورتك بعملة {birim}.'],
  'Kasa': ['Checkout', 'Kasse', 'Caisse', 'Caja', 'Касса', 'الصندوق'],
  'Kapı': ['Door', 'Tür', 'Porte', 'Puerta', 'Дверь', 'الباب'],
  'Tuvalet': ['Toilet', 'Toilette', 'Toilettes', 'Aseo', 'Туалет', 'دورة المياه'],
  'Bar': ['Bar', 'Bar', 'Bar', 'Barra', 'Бар', 'البار'],
  'Mutfak': ['Kitchen', 'Küche', 'Cuisine', 'Cocina', 'Кухня', 'المطبخ'],
  'Merdiven': ['Stairs', 'Treppe', 'Escalier', 'Escaleras', 'Лестница', 'الدرج'],
  '{ad} ağına bağlanma karekodu': ['QR code to join {ad}', 'QR-Code für das WLAN {ad}', 'QR code pour rejoindre {ad}', 'Código QR para conectarse a {ad}', 'QR-код для подключения к {ad}', 'رمز QR للاتصال بشبكة {ad}'],
  'Telefon kamerasıyla karekodu okutun; telefon ağa katılmayı önerir.': ['Scan the QR code with your phone camera; your phone will offer to join the network.', 'Scannen Sie den QR-Code mit der Handykamera; Ihr Handy schlägt die Verbindung vor.', "Scannez le QR code avec l'appareil photo ; votre téléphone proposera de se connecter.", 'Escanee el código QR con la cámara; el teléfono le ofrecerá conectarse.', 'Наведите камеру телефона на QR-код, и телефон предложит подключиться.', 'امسح الرمز بكاميرا الهاتف، وسيعرض عليك الهاتف الاتصال بالشبكة.'],
  'Şifre': ['Password', 'Passwort', 'Mot de passe', 'Contraseña', 'Пароль', 'كلمة المرور'],
  'Şifre kopyalandı': ['Password copied', 'Passwort kopiert', 'Mot de passe copié', 'Contraseña copiada', 'Пароль скопирован', 'تم نسخ كلمة المرور'],
  'Şifreyi kopyala': ['Copy password', 'Passwort kopieren', 'Copier le mot de passe', 'Copiar contraseña', 'Скопировать пароль', 'نسخ كلمة المرور'],
  'Şifresiz ağ.': ['No password needed.', 'Netz ohne Passwort.', 'Réseau sans mot de passe.', 'Red sin contraseña.', 'Сеть без пароля.', 'شبكة بلا كلمة مرور.'],
  'Cihaz konum bilgisi sağlayamıyor.': ["Your device can't provide its location.", 'Ihr Gerät kann den Standort nicht ermitteln.', 'Votre appareil ne peut pas fournir sa position.', 'Su dispositivo no puede indicar la ubicación.', 'Устройство не может определить местоположение.', 'لا يستطيع جهازك تحديد موقعه.'],
  'Sipariş ve çağrı için konum izni verin.': ['Allow location access to order or call staff.', 'Erlauben Sie den Standortzugriff, um zu bestellen oder das Personal zu rufen.', 'Autorisez la localisation pour commander ou appeler le personnel.', 'Permita el acceso a la ubicación para pedir o llamar al personal.', 'Разрешите доступ к местоположению, чтобы сделать заказ или вызвать персонал.', 'اسمح بالوصول إلى الموقع للطلب أو لاستدعاء الموظفين.'],
  'çok': ['any number', 'beliebig viele', 'sans limite', 'sin límite', 'без ограничения', 'بلا حد'],
  '{ad}: en az {n} adet seçin.': ['{ad}: choose at least {n}.', '{ad}: Wählen Sie mindestens {n}.', '{ad} : choisissez-en au moins {n}.', '{ad}: elija al menos {n}.', '{ad}: выберите не менее {n}.', '{ad}: اختر {n} على الأقل.'],
  '{ad}: en fazla {n} adet seçin.': ['{ad}: choose at most {n}.', '{ad}: Wählen Sie höchstens {n}.', '{ad} : choisissez-en {n} au maximum.', '{ad}: elija como máximo {n}.', '{ad}: выберите не более {n}.', '{ad}: اختر {n} كحد أقصى.'],
  'Miktar (kg)': ['Amount (kg)', 'Menge (kg)', 'Quantité (kg)', 'Cantidad (kg)', 'Количество (кг)', 'الكمية (كغ)'],
  '0,001 ile 100 kg arasında bir miktar girin.': ['Enter an amount between 0.001 and 100 kg.', 'Geben Sie eine Menge zwischen 0,001 und 100 kg ein.', 'Saisissez une quantité entre 0,001 et 100 kg.', 'Introduzca una cantidad entre 0,001 y 100 kg.', 'Введите количество от 0,001 до 100 кг.', 'أدخل كمية بين 0.001 و100 كغ.'],
  'Şube seçin': ['Choose a branch', 'Filiale wählen', 'Choisissez un établissement', 'Elija un local', 'Выберите заведение', 'اختر الفرع'],
  'Sipariş için masadaki kodu okutun.': ['To order, scan the code on your table.', 'Zum Bestellen scannen Sie den Code auf dem Tisch.', 'Pour commander, scannez le code sur votre table.', 'Para pedir, escanee el código de la mesa.', 'Чтобы сделать заказ, отсканируйте код на столе.', 'للطلب، امسح الرمز الموجود على طاولتك.'],
  'Menü': ['Menu', 'Speisekarte', 'Menu', 'Carta', 'Меню', 'القائمة'],
  'Yükleniyor…': ['Loading…', 'Wird geladen…', 'Chargement…', 'Cargando…', 'Загрузка…', 'جارٍ التحميل…'],
  'Menü hazırlanıyor…': ['Preparing the menu…', 'Speisekarte wird geladen…', 'Préparation du menu…', 'Preparando la carta…', 'Меню загружается…', 'جارٍ تجهيز القائمة…'],
  'Süzgeç': ['Filter', 'Filter', 'Filtre', 'Filtro', 'Фильтр', 'تصفية'],
  'Süzgeci temizle': ['Clear filter', 'Filter löschen', 'Effacer le filtre', 'Quitar filtro', 'Сбросить фильтр', 'مسح التصفية'],
  'Diğer': ['Other', 'Weitere', 'Autres', 'Otros', 'Другое', 'أخرى'],
  'Bu seçime uyan ürün yok.': ['Nothing matches your choice.', 'Kein Artikel passt zu Ihrer Auswahl.', 'Aucun article ne correspond à votre choix.', 'Ningún producto coincide con su selección.', 'Ничего не найдено по вашему выбору.', 'لا يوجد صنف يطابق اختيارك.'],
  'Kullanabileceğiniz tutar değişti. Puanınızı kullanmak için yeniden seçin.': ['The amount you can use has changed. Select your points again to use them.', 'Der nutzbare Betrag hat sich geändert. Wählen Sie Ihre Punkte erneut aus.', 'Le montant utilisable a changé. Sélectionnez à nouveau vos points.', 'El importe disponible ha cambiado. Vuelva a seleccionar sus puntos.', 'Доступная сумма изменилась. Выберите баллы ещё раз.', 'تغيّر المبلغ المتاح. اختر نقاطك من جديد لاستخدامها.'],
  'Sepetiniz değişti. Puanınızı kullanmak için yeniden seçin.': ['Your basket has changed. Select your points again to use them.', 'Ihr Warenkorb hat sich geändert. Wählen Sie Ihre Punkte erneut aus.', 'Votre panier a changé. Sélectionnez à nouveau vos points.', 'Su cesta ha cambiado. Vuelva a seleccionar sus puntos.', 'Корзина изменилась. Выберите баллы ещё раз.', 'تغيّرت سلتك. اختر نقاطك من جديد لاستخدامها.'],
  'Kullanabileceğiniz puan değişti, siparişiniz gönderilmedi. Puanınızı yeniden seçip gönderin.': ['Your available points have changed, so your order was not sent. Select your points again and send it.', 'Ihre nutzbaren Punkte haben sich geändert, die Bestellung wurde nicht gesendet. Wählen Sie die Punkte erneut und senden Sie sie ab.', "Vos points disponibles ont changé, votre commande n'a pas été envoyée. Sélectionnez-les à nouveau puis envoyez.", 'Sus puntos disponibles han cambiado y el pedido no se envió. Selecciónelos de nuevo y envíelo.', 'Доступные баллы изменились, заказ не отправлен. Выберите баллы ещё раз и отправьте заказ.', 'تغيّرت نقاطك المتاحة ولم يُرسل طلبك. اختر نقاطك من جديد ثم أرسله.'],
  'Siparişi mutfağa gönderelim mi?': ['Send the order to the kitchen?', 'Bestellung an die Küche senden?', 'Envoyer la commande en cuisine ?', '¿Enviar el pedido a la cocina?', 'Отправить заказ на кухню?', 'هل نرسل الطلب إلى المطبخ؟'],
  'Seçiminiz garson onayına gönderilsin mi?': ['Send your selection to the waiter for approval?', 'Auswahl zur Bestätigung an die Bedienung senden?', 'Envoyer votre sélection au serveur pour validation ?', '¿Enviar su selección al camarero para que la confirme?', 'Отправить ваш выбор официанту на подтверждение?', 'هل نرسل اختيارك إلى النادل للموافقة؟'],
  'İsteğiniz iletildi.': ['Your request has been sent.', 'Ihre Anfrage wurde gesendet.', 'Votre demande a été transmise.', 'Su solicitud se ha enviado.', 'Ваш запрос отправлен.', 'تم إرسال طلبك.'],
  'Masada açık adisyon yok.': ['There is no open bill for this table.', 'Für diesen Tisch ist keine Rechnung offen.', "Aucune note n'est ouverte pour cette table.", 'No hay ninguna cuenta abierta en esta mesa.', 'Для этого стола нет открытого счёта.', 'لا يوجد حساب مفتوح لهذه الطاولة.'],
  'En az sepet tutarı': ['Minimum order', 'Mindestbestellwert', 'Commande minimum', 'Pedido mínimo', 'Минимальная сумма заказа', 'الحد الأدنى للطلب'],
  'Promosyon': ['Promotion', 'Aktion', 'Promotion', 'Promoción', 'Акция', 'عرض'],
  'Servis': ['Service', 'Service', 'Service', 'Servicio', 'Обслуживание', 'الخدمة'],
  'Bahşiş seçenekleri': ['Tip options', 'Trinkgeld', 'Pourboire', 'Propina', 'Чаевые', 'خيارات الإكرامية'],
  'Kasada iletebilirsiniz. Sepete eklenmez.': ['You can leave it at the till. It is not added to your basket.', 'Sie können es an der Kasse geben. Es wird nicht zum Warenkorb hinzugefügt.', "Vous pouvez le laisser à la caisse. Il n'est pas ajouté au panier.", 'Puede dejarla en la caja. No se añade a la cesta.', 'Можно оставить на кассе. В корзину не добавляется.', 'يمكنك تركها عند الصندوق. لا تُضاف إلى السلة.'],
  'Önerilen': ['Suggested', 'Empfohlen', 'Suggéré', 'Sugerida', 'Рекомендуем', 'مقترح'],
  'Şu saatlerde: {saat}': ['Available: {saat}', 'Verfügbar: {saat}', 'Disponible : {saat}', 'Disponible: {saat}', 'Доступно: {saat}', 'متاح: {saat}'],
  'Bu ürün şu saatlerde sipariş edilebilir: {saat}.': ['You can order this at these times: {saat}.', 'Zu diesen Zeiten bestellbar: {saat}.', 'Vous pouvez commander cet article à ces horaires : {saat}.', 'Puede pedir este producto en este horario: {saat}.', 'Это можно заказать в такое время: {saat}.', 'يمكن طلب هذا الصنف في هذه الأوقات: {saat}.'],
  'Mutfak şu an çok yoğun, yeni sipariş alınmıyor. Kısa süre sonra yeniden deneyin.': ["The kitchen is very busy and isn't taking new orders right now. Please try again shortly.", 'Die Küche ist gerade sehr ausgelastet und nimmt keine neuen Bestellungen an. Bitte versuchen Sie es in Kürze erneut.', 'La cuisine est très chargée et ne prend pas de nouvelles commandes pour le moment. Réessayez dans un instant.', 'La cocina está muy ocupada y ahora no acepta pedidos nuevos. Inténtelo de nuevo en breve.', 'Кухня сейчас сильно загружена и не принимает новые заказы. Повторите попытку чуть позже.', 'المطبخ مزدحم جدًا ولا يستقبل طلبات جديدة الآن. حاول مرة أخرى بعد قليل.'],
  'Mutfak şu an yoğun. Siparişiniz her zamankinden yaklaşık {n} dakika geç hazır olabilir.': ['The kitchen is busy. Your order may take about {n} minutes longer than usual.', 'Die Küche ist gerade ausgelastet. Ihre Bestellung kann etwa {n} Minuten länger dauern als sonst.', "La cuisine est chargée. Votre commande peut prendre environ {n} minutes de plus que d'habitude.", 'La cocina está ocupada. Su pedido puede tardar unos {n} minutos más de lo habitual.', 'Кухня сейчас загружена. Заказ может готовиться примерно на {n} мин дольше обычного.', 'المطبخ مزدحم الآن. قد يستغرق طلبك حوالي {n} دقيقة أكثر من المعتاد.'],
  'Yaklaşık {n} dakikada hazır': ['Ready in about {n} minutes', 'In etwa {n} Minuten fertig', 'Prêt en {n} minutes environ', 'Listo en unos {n} minutos', 'Будет готово примерно через {n} мин', 'جاهز خلال {n} دقيقة تقريبًا'],
  'Bugün {n} adet satıldı': ['{n} sold today', 'Heute {n} verkauft', "{n} vendus aujourd'hui", '{n} vendidos hoy', 'Сегодня продано: {n}', 'بيع اليوم {n}'],
  'Hesabım': ['My bill', 'Meine Rechnung', 'Mon addition', 'Mi cuenta', 'Мой счёт', 'حسابي'],
  'Yeniden dene': ['Try again', 'Erneut versuchen', 'Réessayer', 'Reintentar', 'Повторить', 'أعد المحاولة'],
  'Hesabınız henüz boş.': ['Your bill is empty so far.', 'Ihre Rechnung ist noch leer.', 'Votre addition est encore vide.', 'Su cuenta aún está vacía.', 'Ваш счёт пока пуст.', 'حسابك فارغ حتى الآن.'],
  'İkram': ['On the house', 'Aufs Haus', 'Offert', 'Invitación', 'За счёт заведения', 'ضيافة'],
  'İndirim': ['Discount', 'Rabatt', 'Remise', 'Descuento', 'Скидка', 'خصم'],
  'Toplam': ['Total', 'Gesamt', 'Total', 'Total', 'Итого', 'الإجمالي'],
  'Ödenen': ['Paid', 'Bezahlt', 'Payé', 'Pagado', 'Оплачено', 'المدفوع'],
  'Kalan': ['Remaining', 'Offen', 'Reste à payer', 'Pendiente', 'Осталось', 'المتبقي'],
  'Kişi sayısı': ['Number of people', 'Anzahl Personen', 'Nombre de personnes', 'Número de personas', 'Количество человек', 'عدد الأشخاص'],
  'Kişi sayısını azalt': ['Fewer people', 'Weniger Personen', 'Moins de personnes', 'Menos personas', 'Меньше человек', 'تقليل عدد الأشخاص'],
  'Kişi sayısını artır': ['More people', 'Mehr Personen', 'Plus de personnes', 'Más personas', 'Больше человек', 'زيادة عدد الأشخاص'],
  'Kişi başı': ['Per person', 'Pro Person', 'Par personne', 'Por persona', 'На человека', 'لكل شخص'],
  'Kartla ödeyeceğim': ["I'll pay by card", 'Ich zahle mit Karte', 'Je paie par carte', 'Pagaré con tarjeta', 'Оплачу картой', 'سأدفع بالبطاقة'],
  'Nakit ödeyeceğim': ["I'll pay cash", 'Ich zahle bar', 'Je paie en espèces', 'Pagaré en efectivo', 'Оплачу наличными', 'سأدفع نقدًا'],
  'Hesap istendi. Garson masanıza gelecek.': ['Bill requested. A waiter will come to your table.', 'Rechnung angefordert. Eine Bedienung kommt an Ihren Tisch.', 'Addition demandée. Un serveur va venir à votre table.', 'Cuenta solicitada. Un camarero irá a su mesa.', 'Счёт запрошен. Официант подойдёт к вашему столу.', 'تم طلب الحساب. سيأتي النادل إلى طاولتك.'],
  'Hesap ödendi. Teşekkür ederiz.': ['The bill is paid. Thank you.', 'Die Rechnung ist bezahlt. Vielen Dank.', "L'addition est réglée. Merci.", 'La cuenta está pagada. Gracias.', 'Счёт оплачен. Спасибо.', 'تم دفع الحساب. شكرًا لك.'],
  'Bilgi içindir, mali belge değildir.': ['For information only, not a fiscal document.', 'Nur zur Information, kein Steuerbeleg.', 'À titre indicatif, sans valeur fiscale.', 'Solo informativo, no es un documento fiscal.', 'Только для информации, не фискальный документ.', 'للعلم فقط، وليس مستندًا ضريبيًا.'],
  'Alerjenler': ['Allergens', 'Allergene', 'Allergènes', 'Alérgenos', 'Аллергены', 'مسببات الحساسية'],
  'Aynısını sepete ekle': ['Add the same again', 'Dasselbe noch einmal', 'Ajouter la même chose', 'Añadir lo mismo', 'Добавить то же самое', 'أضف الطلب نفسه'],
  'Şu an verilemeyen ürünler eklenmedi: {adlar}': ['Not available now, so not added: {adlar}', 'Derzeit nicht verfügbar und nicht hinzugefügt: {adlar}', 'Indisponible pour le moment, non ajouté : {adlar}', 'No disponible ahora, no añadido: {adlar}', 'Сейчас недоступно и не добавлено: {adlar}', 'غير متوفر الآن ولم يُضف: {adlar}'],
  'Ürün tükendi.': ['Sold out.', 'Ausverkauft.', 'Article épuisé.', 'Agotado.', 'Закончилось.', 'نفد الصنف.'],
  'Web sitesi': ['Website', 'Website', 'Site web', 'Sitio web', 'Сайт', 'الموقع الإلكتروني'],
  'Sosyal medya': ['Social media', 'Soziale Medien', 'Réseaux sociaux', 'Redes sociales', 'Соцсети', 'وسائل التواصل'],
  "Google'da yorum yap": ['Review us on Google', 'Auf Google bewerten', 'Donner un avis sur Google', 'Dejar una reseña en Google', 'Оставить отзыв в Google', 'قيّمنا على Google'],
  'Puanınız': ['Your rating', 'Ihre Bewertung', 'Votre note', 'Su valoración', 'Ваша оценка', 'تقييمك'],
  '{n} yıldız': ['{n} stars', '{n} Sterne', '{n} étoiles', '{n} estrellas', 'Звёзд: {n}', '{n} نجوم'],
  'Deneyiminiz nasıldı?': ['How was your experience?', 'Wie war Ihr Besuch?', "Comment s'est passée votre visite ?", '¿Qué tal su experiencia?', 'Как вам у нас?', 'كيف كانت تجربتك؟'],
  'İyi': ['Good', 'Gut', 'Bien', 'Buena', 'Хорошо', 'جيدة'],
  'Orta': ['Average', 'Mittel', 'Moyenne', 'Regular', 'Нормально', 'متوسطة'],
  'Kötü': ['Bad', 'Schlecht', 'Mauvaise', 'Mala', 'Плохо', 'سيئة'],
  'Tavsiye eder misiniz?': ['Would you recommend us?', 'Würden Sie uns empfehlen?', 'Nous recommanderiez-vous ?', '¿Nos recomendaría?', 'Порекомендуете нас?', 'هل توصي بنا؟'],
  'Görüşünüz': ['Your comments', 'Ihre Meinung', 'Votre avis', 'Su opinión', 'Ваш отзыв', 'رأيك'],
  'Üye girişi': ['Member sign-in', 'Mitglieder-Anmeldung', 'Connexion membre', 'Acceso de socios', 'Вход для участников', 'دخول الأعضاء'],
  'Üye girişi şu an kapalı. Siparişinize üyeliksiz devam edebilirsiniz.': ['Member sign-in is off right now. You can continue without it.', 'Die Mitglieder-Anmeldung ist gerade nicht möglich. Sie können ohne sie weiter bestellen.', 'La connexion membre est indisponible. Vous pouvez continuer sans elle.', 'El acceso de socios no está disponible ahora. Puede continuar sin él.', 'Вход для участников сейчас отключён. Можно продолжить без него.', 'دخول الأعضاء متوقف حاليًا. يمكنك إكمال طلبك بدونه.'],
  '{n} deneme hakkınız kaldı.': ['{n} attempts left.', 'Noch {n} Versuche.', 'Il vous reste {n} essais.', 'Le quedan {n} intentos.', 'Осталось попыток: {n}.', 'المحاولات المتبقية: {n}.'],
  'Giriş yolu': ['Sign-in method', 'Anmeldeart', 'Mode de connexion', 'Forma de acceso', 'Способ входа', 'طريقة الدخول'],
  'Telefonla': ['By phone', 'Per Telefon', 'Par téléphone', 'Con teléfono', 'По телефону', 'بالهاتف'],
  'Kart kodu': ['Card code', 'Kartencode', 'Code de carte', 'Código de tarjeta', 'Код карты', 'رمز البطاقة'],
  'Kartınızı okutun ya da kodunu yazın.': ['Scan your card or type its code.', 'Scannen Sie Ihre Karte oder geben Sie den Code ein.', 'Scannez votre carte ou saisissez son code.', 'Escanee su tarjeta o escriba el código.', 'Отсканируйте карту или введите её код.', 'امسح بطاقتك أو اكتب رمزها.'],
  'Puanınızı kullanmak için telefonla girin.': ['To use your points, sign in by phone.', 'Um Punkte einzulösen, melden Sie sich per Telefon an.', 'Pour utiliser vos points, connectez-vous par téléphone.', 'Para usar sus puntos, acceda con el teléfono.', 'Чтобы использовать баллы, войдите по телефону.', 'لاستخدام نقاطك، ادخل برقم الهاتف.'],
  'Telefonunuza giriş kodu göndereceğiz.': ["We'll send a sign-in code to your phone.", 'Wir senden Ihnen einen Code aufs Handy.', 'Nous enverrons un code sur votre téléphone.', 'Le enviaremos un código al teléfono.', 'Мы отправим код на ваш телефон.', 'سنرسل رمز الدخول إلى هاتفك.'],
  'Telefon numarası': ['Phone number', 'Telefonnummer', 'Numéro de téléphone', 'Número de teléfono', 'Номер телефона', 'رقم الهاتف'],
  'Numara kayıtlıysa kod gönderildi.': ['If the number is registered, a code has been sent.', 'Falls die Nummer registriert ist, wurde ein Code gesendet.', 'Si le numéro est enregistré, un code a été envoyé.', 'Si el número está registrado, se ha enviado un código.', 'Если номер зарегистрирован, код отправлен.', 'إذا كان الرقم مسجلًا فقد أُرسل الرمز.'],
  'SMS kodu': ['SMS code', 'SMS-Code', 'Code SMS', 'Código SMS', 'Код из SMS', 'رمز الرسالة'],
  'Kod gönder': ['Send code', 'Code senden', 'Envoyer le code', 'Enviar código', 'Отправить код', 'إرسال الرمز'],
  'Giriş yap': ['Sign in', 'Anmelden', 'Se connecter', 'Entrar', 'Войти', 'دخول'],
  'Yeni kod': ['New code', 'Neuer Code', 'Nouveau code', 'Código nuevo', 'Новый код', 'رمز جديد'],
  'Yeni kod gönder': ['Send a new code', 'Neuen Code senden', 'Envoyer un nouveau code', 'Enviar un código nuevo', 'Отправить новый код', 'إرسال رمز جديد'],
  'sn': ['s', 'Sek.', 's', 's', 'с', 'ث'],
  'Numarayı değiştir': ['Change number', 'Nummer ändern', 'Changer de numéro', 'Cambiar número', 'Изменить номер', 'تغيير الرقم'],
  'Siparişe dön': ['Back to order', 'Zurück zur Bestellung', 'Retour à la commande', 'Volver al pedido', 'Вернуться к заказу', 'العودة إلى الطلب'],
  'Kartla girdiniz. Puanınızı kullanmak için telefonunuzu doğrulayın.': ['You signed in with your card. Verify your phone to use your points.', 'Sie haben sich mit der Karte angemeldet. Bestätigen Sie Ihr Telefon, um Punkte einzulösen.', 'Vous êtes connecté avec votre carte. Vérifiez votre téléphone pour utiliser vos points.', 'Ha entrado con la tarjeta. Verifique su teléfono para usar los puntos.', 'Вы вошли по карте. Подтвердите телефон, чтобы использовать баллы.', 'دخلت بالبطاقة. أكّد هاتفك لاستخدام نقاطك.'],
  'Bu siparişte kullanılabilecek puanınız yok.': ['You have no points to use on this order.', 'Sie haben keine Punkte für diese Bestellung.', "Vous n'avez pas de points utilisables pour cette commande.", 'No tiene puntos para usar en este pedido.', 'Нет баллов, доступных для этого заказа.', 'ليست لديك نقاط يمكن استخدامها في هذا الطلب.'],
  'Üye indiriminizi bu dönem kullandınız.': ['You have already used your member discount for this period.', 'Sie haben Ihren Mitgliederrabatt für diesen Zeitraum bereits genutzt.', 'Vous avez déjà utilisé votre remise membre pour cette période.', 'Ya ha usado su descuento de socio en este período.', 'Скидка участника за этот период уже использована.', 'لقد استخدمت خصم العضوية لهذه الفترة.'],
  'Üyeliğiniz dondurulmuş. Görevliye başvurun.': ['Your membership is on hold. Please ask a member of staff.', 'Ihre Mitgliedschaft ist gesperrt. Bitte wenden Sie sich an das Personal.', 'Votre adhésion est suspendue. Adressez-vous au personnel.', 'Su membresía está suspendida. Consulte al personal.', 'Членство приостановлено. Обратитесь к персоналу.', 'عضويتك مجمّدة. يُرجى مراجعة الموظف.'],
  'Puanınız bu siparişte kullanılamıyor. Görevliye başvurabilirsiniz.': ["Your points can't be used on this order. You can ask a member of staff.", 'Ihre Punkte können hier nicht eingelöst werden. Fragen Sie gern das Personal.', 'Vos points ne sont pas utilisables pour cette commande. Vous pouvez demander au personnel.', 'Sus puntos no se pueden usar en este pedido. Puede consultar al personal.', 'Баллы нельзя использовать в этом заказе. Обратитесь к персоналу.', 'لا يمكن استخدام نقاطك في هذا الطلب. يمكنك سؤال الموظف.'],
  'Kullanılacak tutar ({birim})': ['Amount to use ({birim})', 'Einzulösender Betrag ({birim})', 'Montant à utiliser ({birim})', 'Importe a usar ({birim})', 'Сумма к использованию ({birim})', 'المبلغ المراد استخدامه ({birim})'],
  'Üye indirimimi kullan': ['Use my member discount', 'Mitgliederrabatt nutzen', 'Utiliser ma remise membre', 'Usar mi descuento de socio', 'Использовать скидку участника', 'استخدام خصم العضوية'],
  'Ödülümü kullan': ['Use my reward', 'Prämie einlösen', 'Utiliser ma récompense', 'Usar mi recompensa', 'Использовать награду', 'استخدام مكافأتي'],
  'Puanımı kullan': ['Use my points', 'Punkte einlösen', 'Utiliser mes points', 'Usar mis puntos', 'Использовать баллы', 'استخدام نقاطي'],
  'Üyelik': ['Membership', 'Mitgliedschaft', 'Adhésion', 'Membresía', 'Членство', 'العضوية'],
  '{oran} üye indirimi': ['{oran} member discount', '{oran} Mitgliederrabatt', '{oran} de remise membre', '{oran} de descuento de socio', 'скидка участника {oran}', 'خصم العضوية {oran}'],
  '{n} damga': ['{n} stamps', '{n} Stempel', '{n} tampons', '{n} sellos', 'Штампов: {n}', '{n} ختم'],
  '{puan} puan': ['{puan} points', '{puan} Punkte', '{puan} points', '{puan} puntos', 'Баллы: {puan}', '{puan} نقطة'],
  'Üyelikten çık': ['Sign out', 'Abmelden', 'Se déconnecter', 'Salir', 'Выйти', 'تسجيل الخروج'],
  'Ödül seçin': ['Choose a reward', 'Prämie wählen', 'Choisissez une récompense', 'Elija una recompensa', 'Выберите награду', 'اختر مكافأة'],
  'En çok {tutar}': ['Up to {tutar}', 'Höchstens {tutar}', "Jusqu'à {tutar}", 'Hasta {tutar}', 'Не более {tutar}', 'حتى {tutar}'],
  'Tutarı uygula': ['Apply amount', 'Betrag übernehmen', 'Appliquer le montant', 'Aplicar importe', 'Применить сумму', 'تطبيق المبلغ'],
  'En çok {tutar} kullanabilirsiniz. Tutarı düzeltin ya da silin.': ['You can use up to {tutar}. Correct or clear the amount.', 'Sie können höchstens {tutar} einlösen. Korrigieren oder löschen Sie den Betrag.', "Vous pouvez utiliser jusqu'à {tutar}. Corrigez ou effacez le montant.", 'Puede usar hasta {tutar}. Corrija o borre el importe.', 'Можно использовать не более {tutar}. Исправьте или удалите сумму.', 'يمكنك استخدام {tutar} كحد أقصى. صحّح المبلغ أو احذفه.'],
  'Yazdığınız tutarı uygulayın ya da silin.': ['Apply or clear the amount you typed.', 'Übernehmen oder löschen Sie den eingegebenen Betrag.', 'Appliquez ou effacez le montant saisi.', 'Aplique o borre el importe escrito.', 'Примените или удалите введённую сумму.', 'طبّق المبلغ الذي كتبته أو احذفه.'],
  'Telefonumu doğrula': ['Verify my phone', 'Telefon bestätigen', 'Vérifier mon téléphone', 'Verificar mi teléfono', 'Подтвердить телефон', 'تأكيد هاتفي'],
  'Gluten içeren tahıllar': ['Cereals containing gluten', 'Glutenhaltiges Getreide', 'Céréales contenant du gluten', 'Cereales con gluten', 'Злаки, содержащие глютен', 'حبوب تحتوي على الغلوتين'],
  'Kabuklu deniz ürünleri': ['Crustaceans', 'Krebstiere', 'Crustacés', 'Crustáceos', 'Ракообразные', 'القشريات'],
  'Yumurta': ['Eggs', 'Eier', 'Œufs', 'Huevos', 'Яйца', 'البيض'],
  'Balık': ['Fish', 'Fisch', 'Poisson', 'Pescado', 'Рыба', 'سمك'],
  'Yer fıstığı': ['Peanuts', 'Erdnüsse', 'Arachides', 'Cacahuetes', 'Арахис', 'الفول السوداني'],
  'Soya': ['Soy', 'Soja', 'Soja', 'Soja', 'Соя', 'الصويا'],
  'Süt (laktoz dahil)': ['Milk (including lactose)', 'Milch (einschließlich Laktose)', 'Lait (y compris lactose)', 'Leche (incluida la lactosa)', 'Молоко (включая лактозу)', 'الحليب (بما فيه اللاكتوز)'],
  'Sert kabuklu yemişler': ['Tree nuts', 'Schalenfrüchte', 'Fruits à coque', 'Frutos de cáscara', 'Орехи', 'المكسرات'],
  'Kereviz': ['Celery', 'Sellerie', 'Céleri', 'Apio', 'Сельдерей', 'الكرفس'],
  'Hardal': ['Mustard', 'Senf', 'Moutarde', 'Mostaza', 'Горчица', 'الخردل'],
  'Susam': ['Sesame', 'Sesam', 'Sésame', 'Sésamo', 'Кунжут', 'السمسم'],
  'Kükürt dioksit ve sülfitler': ['Sulphur dioxide and sulphites', 'Schwefeldioxid und Sulfite', 'Anhydride sulfureux et sulfites', 'Dióxido de azufre y sulfitos', 'Диоксид серы и сульфиты', 'ثاني أكسيد الكبريت والكبريتيت'],
  'Acı bakla (lupin)': ['Lupin', 'Lupine', 'Lupin', 'Altramuz', 'Люпин', 'الترمس (لوبين)'],
  'Yumuşakçalar': ['Molluscs', 'Weichtiere', 'Mollusques', 'Moluscos', 'Моллюски', 'الرخويات'],
} satisfies Record<string, Row>;

export type GuestPhrase = keyof typeof SAY;
const primary = (lang: string) => lang.toLowerCase().split(/[-_]/)[0];

/** Karşılığı olmayan yabancı dilde (menüde Lehçe gibi) Türkçe değil İngilizce yazılır. */
export function say(lang: string, text: GuestPhrase, vars: Record<string, string | number> = {}): string {
  const code = primary(lang), at = LANGS.indexOf(code as (typeof LANGS)[number]);
  const out = code === 'tr' ? text : SAY[text][at < 0 ? 0 : at];
  return out.replace(/\{(\p{L}+)\}/gu, (whole, key: string) => (key in vars ? String(vars[key]) : whole));
}

export const knownPhrase = (text: string): text is GuestPhrase => Object.hasOwn(SAY, text);

/** Sunucunun Türkçe kısaltmalı gün ve saat metni ("Pzt, Sal · 09:00–12:00") misafirin dilinde. */
const DAYS = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
export function sayHours(lang: string, text: string): string {
  if (primary(lang) === 'tr') return text;
  const day = new Intl.DateTimeFormat(lang, { weekday: 'short', timeZone: 'UTC' });
  // 5 Ocak 2026 pazartesidir.
  return text.replace(/\p{L}+/gu, (word) => { const i = DAYS.indexOf(word); return i < 0 ? word : day.format(Date.UTC(2026, 0, 5 + i)); });
}

/** Menünün açılacağı dil: telefonun dili (`extra`: ürün adlarının çevrildiği öbür diller); tanımadığımız dilde İngilizce. */
export function deviceLanguage(extra: readonly string[] = []): string {
  const wanted = typeof navigator === 'undefined' ? [] : navigator.languages?.length ? navigator.languages : [navigator.language ?? ''];
  for (const tag of wanted) {
    const code = primary(tag);
    if (code === 'tr' || extra.includes(code) || LANGS.includes(code as (typeof LANGS)[number])) return code;
  }
  return wanted.some(Boolean) ? 'en' : 'tr';
}
