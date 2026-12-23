/**
 * Yasal metin TASLAKLARI. Avukat incelemesinden geçmeden yayına alınmamalı.
 * Köşeli parantezli yerler ([ŞİRKET UNVANI] gibi) şirket kurulunca doldurulacak.
 * Sürüm, sunucudaki LEGAL_DOCUMENTS sürümüyle aynı olmalı (apps/api/src/legal/legal.ts).
 */
/** Doldurulmamış köşeli parantez ([ŞİRKET UNVANI], [90] gün, [AVUKAT: ...]) kaldı mı? */
export const hasBlanks = (...docs: LegalText[]) =>
  docs.some((d) => d.sections.some((s) => [s.heading, ...s.paragraphs].some((p) => /\[[^\]]*\]/.test(p))));

export const LEGAL_VERSION = '2026-12-11-taslak';

export type LegalSection = { heading: string; paragraphs: string[] };
export type LegalText = { title: string; path: string; sections: LegalSection[] };

const COMPANY = '[ŞİRKET UNVANI]'; // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek

export const TERMS: LegalText = {
  title: 'Kullanım Koşulları', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
  path: '/kullanim-kosullari',
  sections: [
    {
      heading: '1. Taraflar ve konu', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      paragraphs: [
        `Bu koşullar, ${COMPANY} ("Şirket"; adres: [ADRES], MERSİS no: [MERSİS NO], vergi dairesi ve no: [VERGİ DAİRESİ / NO], KEP: [KEP ADRESİ], e-posta: [İLETİŞİM E-POSTASI]) ile hizmete üye olan gerçek veya tüzel kişi ("Abone") arasındaki ilişkiyi düzenler.`, // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
        'Hizmet; işletme, şube, personel, vardiya, giriş-çıkış, görev ve izin kayıtlarının internet üzerinden tutulmasını sağlayan bir yazılım hizmetidir (SaaS). Abone, hesabını açarken bu koşulları kabul etmiş olur.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      ],
    },
    {
      heading: '2. Hesap ve kullanıcılar', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      paragraphs: [
        'Hesabı açan kişi hesabın sahibidir. Hesap sahibi, ekibine kullanıcı davet edebilir ve onlara rol ve yetki verebilir. Davet edilen kullanıcıların hizmeti bu koşullara uygun kullanmasından Abone sorumludur.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
        'Abone, giriş bilgilerini gizli tutmakla ve hesabında yetkisiz bir kullanım fark ederse Şirkete hemen bildirmekle yükümlüdür.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
        'Abone, hizmete girdiği bilgilerin doğru ve hukuka uygun olmasından sorumludur.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      ],
    },
    {
      heading: '3. Deneme süresi', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      paragraphs: [
        'Yeni hesaplar [14] gün ücretsiz deneme ile açılır. Deneme süresinde kart bilgisi istenmez. Deneme süresinde en fazla [5] etkin şube kullanılabilir.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
        'Deneme süresi bitince abonelik başlatılmamışsa hesap salt okunur olur: kayıtlar görüntülenebilir ama yeni kayıt girilemez. Veriler bu koşulların 8. maddesinde yazılan süre boyunca saklanır.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      ],
    },
    {
      heading: '4. Ücret ve ödeme', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      paragraphs: [
        'Ücret, etkin şube sayısına göre aylık veya yıllık olarak hesaplanır. Güncel fiyatlar abonelik ekranında ve [FİYAT SAYFASI ADRESİ] adresinde yayımlanır. Fiyatlara KDV dahil değildir; KDV ayrıca gösterilir.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
        'Ödemeler, Şirketin anlaştığı lisanslı ödeme kuruluşu ([ÖDEME KURULUŞU ADI]) aracılığıyla kartla alınır. Kart bilgileri Şirkette saklanmaz.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
        'Abonelik, iptal edilmedikçe her dönem sonunda aynı şube sayısı ve dönem için kayıtlı karttan otomatik yenilenir. Yenileme ödemesi alınamazsa ödeme [3] gün boyunca yeniden denenir; bu sürede alınamazsa hesap salt okunur olur.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
        'Dönem içinde şube sayısı artırılırsa dönemin kalan günleri için fark hemen tahsil edilir. Şube sayısını azaltma ve aylık/yıllık değişikliği bir sonraki dönemden geçerli olur.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
        'Faturalar, abonelik ekranındaki fatura bilgilerine göre düzenlenir ve [E-FATURA / E-ARŞİV] olarak gönderilir.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      ],
    },
    {
      heading: '5. İptal ve cayma', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      paragraphs: [
        'Abone, aboneliğini abonelik ekranından istediği zaman iptal edebilir. İptal, ödenmiş dönemin sonunda geçerli olur; dönemin kalanı için ücret iadesi yapılmaz. [AVUKAT: tüketici sıfatıyla abone olanlar için 6502 sayılı Kanun ve Mesafeli Sözleşmeler Yönetmeliği kapsamındaki cayma hakkı ve istisnaları burada açıkça düzenlenmeli; ön bilgilendirme formu ve mesafeli satış sözleşmesi ayrıca hazırlanmalı.]', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      ],
    },
    {
      heading: '6. Kullanım kuralları', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      paragraphs: [
        'Abone ve kullanıcıları hizmeti hukuka aykırı amaçlarla kullanamaz; başkasının hesabına erişmeye çalışamaz; hizmetin işleyişini bozacak, aşırı yük getirecek ya da güvenliğini aşmaya yönelik işlem yapamaz; yazılımı kopyalayamaz, tersine mühendislik yapamaz.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
        'Bu kurallara aykırılık halinde Şirket, önceden bildirerek, acil durumlarda bildirmeden hesabı askıya alabilir.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      ],
    },
    {
      heading: '7. Kişisel veriler', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      paragraphs: [
        'Hesap sahibinin ve kullanıcıların kendi bilgileri KVKK aydınlatma metninde anlatıldığı şekilde işlenir.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
        'Abonenin hizmete girdiği personel verileri (ör. ad, iletişim bilgisi, vardiya, giriş-çıkış ve izin kayıtları, giriş-çıkış sırasında alınan konum) bakımından Abone veri sorumlusu, Şirket ise veri işleyendir. Abone, personelini aydınlatmak ve gereken hallerde açık rıza almakla yükümlüdür. Şirket bu verileri yalnızca hizmeti sunmak için ve Abonenin talimatıyla işler. [AVUKAT: KVKK m.12 kapsamında ayrıntılı veri işleme sözleşmesi eklenmeli.]', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      ],
    },
    {
      heading: '8. Verilerin saklanması ve hesabın kapatılması', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      paragraphs: [
        'Abonelik sona erdikten veya hesap kapatıldıktan sonra Abonenin verileri [90] gün saklanır; bu sürede Abone verilerini dışa aktarmak için Şirkete başvurabilir. Süre sonunda veriler, mevzuatın saklamayı zorunlu kıldığı kayıtlar dışında silinir veya anonim hale getirilir.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      ],
    },
    {
      heading: '9. Hizmet sürekliliği ve sorumluluk', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      paragraphs: [
        'Şirket hizmeti makul özenle ve kesintisiz sunmaya çalışır; ancak bakım, güncelleme, altyapı sağlayıcılarından kaynaklanan arızalar ve mücbir sebepler nedeniyle kesinti olabilir. Planlı bakımlar önceden duyurulur.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
        'Şirketin bu sözleşmeden doğan sorumluluğu, kasıt ve ağır kusur halleri hariç, zararın doğduğu tarihten önceki [12] ayda Abonenin ödediği toplam ücretle sınırlıdır. Dolaylı zararlardan ve kâr kaybından Şirket sorumlu değildir. [AVUKAT: tüketici aboneler için bu sınırın geçerliliği değerlendirilmeli.]', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      ],
    },
    {
      heading: '10. Değişiklikler', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      paragraphs: [
        'Şirket bu koşulları ve fiyatları değiştirebilir. Değişiklikler yürürlüğe girmeden en az [30] gün önce e-postayla ve uygulama içinde bildirilir. Fiyat değişiklikleri, Abonenin ödediği dönemin sonuna kadar uygulanmaz. Değişikliği kabul etmeyen Abone aboneliğini iptal edebilir.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      ],
    },
    {
      heading: '11. Uygulanacak hukuk ve yetki', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      paragraphs: [
        'Bu koşullara Türk hukuku uygulanır. Uyuşmazlıklarda [YETKİLİ MAHKEME VE İCRA DAİRELERİ] yetkilidir. Tüketici sıfatıyla abone olanlar, kanunda belirtilen parasal sınırlar içinde tüketici hakem heyetlerine, bu sınırları aşan durumlarda tüketici mahkemelerine başvurabilir.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      ],
    },
  ],
};

export const PRIVACY_NOTICE: LegalText = {
  title: 'KVKK Aydınlatma Metni', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
  path: '/kvkk',
  sections: [
    {
      heading: '1. Veri sorumlusu', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      paragraphs: [
        `6698 sayılı Kişisel Verilerin Korunması Kanunu ("KVKK") uyarınca veri sorumlusu ${COMPANY}'dir. Adres: [ADRES]. MERSİS no: [MERSİS NO]. KEP: [KEP ADRESİ]. E-posta: [KVKK BAŞVURU E-POSTASI].`, // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
        'Bu metin, hizmete üye olan hesap sahiplerinin ve hesaplara davetle katılan kullanıcıların kişisel verilerinin nasıl işlendiğini anlatır.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
        'Abonelerin hizmete girdiği personel verileri bakımından veri sorumlusu ilgili abone işletmedir; Şirket bu veriler için veri işleyen olarak çalışır. Personel, kendi verileriyle ilgili başvurularını öncelikle çalıştığı işletmeye yapmalıdır.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      ],
    },
    {
      heading: '2. İşlenen kişisel veriler', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      paragraphs: [
        'Kimlik: ad soyad. Fatura bilgisi olarak T.C. kimlik numarası (şahıs aboneler) ya da vergi kimlik numarası.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
        'İletişim: e-posta adresi, telefon numarası (isteğe bağlı), fatura adresi.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
        'Müşteri işlem: abonelik, ödeme ve fatura kayıtları. Kart bilgileri Şirkette tutulmaz; ödeme kuruluşu tarafından işlenir.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
        'İşlem güvenliği: parola (geri çözülemez biçimde, özetlenerek saklanır), giriş kayıtları, IP adresi, kullanım koşullarını ve bu metni onaylama zamanı ve IP adresi.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
        'Çalışma kayıtları: vardiya, giriş-çıkış, görev ve izin kayıtları.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
        'Konum: giriş-çıkış yapılırken, işletme bu özelliği açtıysa ve kullanıcı tarayıcıda izin verdiyse, o andaki konum.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      ],
    },
    {
      heading: '3. İşleme amaçları', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      paragraphs: [
        'Üyelik ve hesabın açılması, kimliğin doğrulanması ve hesap güvenliğinin sağlanması.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
        'Hizmetin sunulması: işletme, şube, personel, vardiya, giriş-çıkış, görev ve izin kayıtlarının tutulması.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
        'Abonelik, ödeme ve faturalandırma işlemlerinin yürütülmesi.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
        'Destek taleplerinin yanıtlanması ve hizmetle ilgili zorunlu bildirimlerin (parola sıfırlama, ödeme, değişiklik duyuruları) gönderilmesi.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
        'Hukuki yükümlülüklerin yerine getirilmesi ve olası uyuşmazlıklarda hakların korunması.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      ],
    },
    {
      heading: '4. Hukuki sebepler', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      paragraphs: [
        'Kişisel veriler KVKK m.5/2 uyarınca; bir sözleşmenin kurulması veya ifasıyla doğrudan ilgili olması (c), veri sorumlusunun hukuki yükümlülüğünü yerine getirmesi (ç), bir hakkın tesisi, kullanılması veya korunması (e) ve ilgili kişinin temel hak ve özgürlüklerine zarar vermemek kaydıyla veri sorumlusunun meşru menfaati (f) hukuki sebeplerine dayanılarak işlenir.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
        'Giriş-çıkış sırasında alınan konum verisi bakımından hukuki sebebin belirlenmesi abone işletmeye aittir. [AVUKAT: konum verisi için açık rıza gerekip gerekmediği değerlendirilmeli.]', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
        'Ticari elektronik ileti (pazarlama e-postası) yalnızca ayrıca onay verilirse gönderilir.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      ],
    },
    {
      heading: '5. Aktarım', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      paragraphs: [
        'Kişisel veriler, yalnızca yukarıdaki amaçlar için gerekli olduğu ölçüde şu alıcılara aktarılabilir: sunucu ve veri tabanı barındırma hizmeti sağlayıcısı ([BARINDIRMA SAĞLAYICISI VE ÜLKESİ]), ödeme kuruluşu ([ÖDEME KURULUŞU ADI]), e-posta gönderim hizmeti sağlayıcısı ([E-POSTA SAĞLAYICISI VE ÜLKESİ]), mali müşavir ve e-fatura entegratörü, talep halinde yetkili kamu kurum ve kuruluşları.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
        'Yurt dışında bulunan bir sağlayıcı kullanılırsa aktarım KVKK m.9 hükümlerine (ör. standart sözleşme ve bildirimi) uygun yapılır. [AVUKAT: seçilen sağlayıcılara göre bu bölüm netleştirilmeli.]', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      ],
    },
    {
      heading: '6. Toplama yöntemi', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      paragraphs: [
        'Veriler; kayıt, davet ve abonelik formları ile uygulamanın kullanımı sırasında elektronik olarak toplanır. Personel verileri, kayıtları giren işletme yöneticileri tarafından da sisteme girilebilir.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      ],
    },
    {
      heading: '7. Saklama süresi', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      paragraphs: [
        'Veriler, üyelik sürdüğü müddetçe ve sona erdikten sonra [90] gün saklanır. Fatura ve ödeme kayıtları vergi mevzuatının öngördüğü süre ([10] yıl) boyunca saklanır. Süre dolan veriler silinir, yok edilir veya anonim hale getirilir.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      ],
    },
    {
      heading: '8. Haklarınız', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      paragraphs: [
        'KVKK m.11 uyarınca; kişisel verilerinizin işlenip işlenmediğini öğrenme, işlenmişse bilgi talep etme, işlenme amacını ve amacına uygun kullanılıp kullanılmadığını öğrenme, yurt içinde veya yurt dışında aktarıldığı üçüncü kişileri bilme, eksik veya yanlış işlenmişse düzeltilmesini isteme, KVKK m.7 çerçevesinde silinmesini veya yok edilmesini isteme, düzeltme ve silme işlemlerinin aktarıldığı üçüncü kişilere bildirilmesini isteme, münhasıran otomatik sistemlerle analiz edilmesi sonucu aleyhinize bir sonuç çıkmasına itiraz etme ve kanuna aykırı işleme nedeniyle zarara uğramanız halinde zararın giderilmesini talep etme haklarına sahipsiniz.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      ],
    },
    {
      heading: '9. Başvuru', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      paragraphs: [
        'Başvurularınızı Veri Sorumlusuna Başvuru Usul ve Esasları Hakkında Tebliğ’e uygun olarak, kimliğinizi doğrulayan bilgilerle birlikte [KVKK BAŞVURU E-POSTASI] adresine kayıtlı e-posta adresinizden, [KEP ADRESİ] adresine KEP ile ya da [ADRES] adresine yazılı olarak iletebilirsiniz. Başvurular en geç 30 gün içinde ücretsiz olarak yanıtlanır.', // i18n-ignore: yasal taslak; Türkçe metin bağlayıcı, avukat onayından sonra çevrilecek
      ],
    },
  ],
};

export const LEGAL_TEXTS = [TERMS, PRIVACY_NOTICE];
