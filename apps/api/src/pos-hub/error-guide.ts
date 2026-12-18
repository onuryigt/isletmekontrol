/**
 * Kasa bağlantısı arıza kılavuzu (52. aşama). Olay günlüğündeki her hata
 * kodu için: ne oldu, neden olur, ne yapılmalı. Panel ve yerel ajan aynı
 * kodları kullanır. Yeni bir ret nedeni eklenince buraya da yazılır.
 */
export interface ErrorGuideEntry {
  code: string;
  title: string;
  /** Kısa açıklama: bu hata ne demek. */
  cause: string;
  /** Sırayla denenecek çözüm adımları. */
  steps: string[];
  /** Bekleyince kendiliğinden düzelir mi (ajan yeniden dener). */
  retryable: boolean;
}

const ENTRIES: ErrorGuideEntry[] = [
  {
    code: 'KEY_INVALID',
    title: 'Anahtar tanınmadı',
    cause: 'Gönderilen kasa anahtarı hiçbir kaynağa ait değil. Anahtar eksik kopyalanmış ya da başka bir hesabın anahtarı olabilir.',
    steps: [
      'Kasa programındaki ya da ajan yapılandırmasındaki anahtarın "ikp_" ile başladığını ve eksiksiz olduğunu kontrol edin.',
      'Emin değilseniz Kasa bağlantı merkezinde yeni bir anahtar ya da ajan yapılandırması üretin.',
    ],
    retryable: false,
  },
  {
    code: 'KEY_REVOKED',
    title: 'Anahtar iptal edilmiş',
    cause: 'Bu anahtar panelden iptal edildiği için gönderim kabul edilmiyor.',
    steps: ['Kaynağa yeni bir anahtar ekleyin ve kasa programına ya da ajan yapılandırmasına girin.', 'Eski anahtarı kullanan başka bir bilgisayar kalmadığından emin olun.'],
    retryable: false,
  },
  {
    code: 'SOURCE_ARCHIVED',
    title: 'Kaynak kapatılmış',
    cause: 'Anahtarın bağlı olduğu satış kaynağı kapatıldı; kapatılan kaynağa satış yazılmaz.',
    steps: ['Satış kaynakları sayfasında yeni bir kasa bağlantısı açın.', 'Yeni anahtarı kasa programına girin.'],
    retryable: false,
  },
  {
    code: 'SOURCE_PAUSED',
    title: 'Kaynak duraklatılmış',
    cause: 'Kaynak panelden duraklatıldı. Bu sürede gelen gönderimler reddedilir ve günlüğe yazılır; yerel ajan veriyi kuyrukta bekletir.',
    steps: ['Kaynak kartını ve şubenin Market bölümündeki Yerel kasa ajanı durumunu kontrol edin.', 'Market üzerinden duraklatıldıysa aynı şubede ajanı yeniden etkinleştirin.', 'Sorun giderildiyse kaynağı "Yeniden aç" ile açın; ajan kuyruktaki veriyi kendiliğinden gönderir.'],
    retryable: true,
  },
  {
    code: 'MODULE_DISABLED',
    title: 'Modül kapalı',
    cause: 'Satış ve kasa (ya da Kasa bağlantı merkezi) modülü bu hesapta kapalı olduğu için veri alınmıyor.',
    steps: ['Hesap sahibi Ayarlar > Modüller sayfasından modülü açabilir.', 'Modül açılınca kasa programı yeniden göndermeye başlar.'],
    retryable: true,
  },
  {
    code: 'ACCOUNT_READ_ONLY',
    title: 'Hesap salt okunur',
    cause: 'Deneme süresi ya da abonelik bittiği için hesap yeni veri kabul etmiyor.',
    steps: ['Abonelik sayfasından ödemeyi tamamlayın.', 'Hesap açılınca bekleyen veriyi ajan kendiliğinden gönderir.'],
    retryable: true,
  },
  {
    code: 'BRANCH_ARCHIVED',
    title: 'Şube kapatılmış',
    cause: 'Anahtarın bağlı olduğu şube arşivlendi; arşivdeki şubeye satış yazılmaz.',
    steps: ['Şubeyi Şubeler sayfasından arşivden çıkarın ya da anahtarı doğru şube için yeniden üretin.'],
    retryable: false,
  },
  {
    code: 'VALIDATION',
    title: 'Gönderilen veri hatalı',
    cause: 'Gönderimde zorunlu bir alan eksik ya da bir değer beklenen biçimde değil (ör. tarih, tutar). Hatalı gönderimin tamamı reddedilir, hiçbir fiş yazılmaz.',
    steps: [
      'Olay satırındaki iletide hangi alanın hatalı olduğu yazar.',
      'Kasa programının ya da ajanın gönderdiği biçimi kuru denemeyle (dryRun=1) sınayın; kuru deneme hiçbir şey yazmaz.',
      'Sorun sürerse kasa firmasına iletideki alanı bildirin.',
    ],
    retryable: false,
  },
  {
    code: 'MAPPING_MISSING',
    title: 'Sütun eşlemesi yok',
    cause: 'Ajan klasördeki tablo dosyasını gönderdi ama bu kaynak için sütun eşlemesi kaydedilmemiş.',
    steps: ['Kasa bağlantı merkezi > Yerel ajan sekmesinde ajanı kurarken bir dosya kaynağının eşlemesini seçin ya da dosyaları bizim JSON biçimimizde verin.'],
    retryable: false,
  },
  {
    code: 'MAPPING_INVALID',
    title: 'Sütunlar eşlemeyle uyuşmuyor',
    cause: 'Dosyadaki sütun başlıkları kayıtlı eşlemede beklenenlerle aynı değil (kasa güncellemesiyle değişmiş olabilir).',
    steps: ['İletide eksik sütunun adı yazar.', 'Satış kaynakları sayfasında örnek bir dosya yükleyip eşlemeyi yenileyin, sonra ajan yapılandırmasını yeniden üretin.'],
    retryable: false,
  },
  {
    code: 'BAD_DATE',
    title: 'Geçersiz gün',
    cause: 'Gün sonu raporunun günü geçerli bir tarih değil ya da ileri bir tarih.',
    steps: ['Kasanın tarih ve saatini kontrol edin.', 'Raporu doğru günle yeniden gönderin.'],
    retryable: false,
  },
  {
    code: 'RATE_LIMIT',
    title: 'Çok sık gönderim',
    cause: 'Kısa sürede çok fazla istek geldi; sunucu bir süre bekletiyor.',
    steps: ['Ajan bekleyip kendiliğinden yeniden dener.', 'Kasa programı her fişi ayrı gönderiyorsa toplu göndermeye (en çok 500 fiş) geçirin.'],
    retryable: true,
  },
  {
    code: 'SERVER_ERROR',
    title: 'Sunucu hatası',
    cause: 'Gönderim bizim tarafımızda işlenemedi.',
    steps: ['Ajan bekleyip yeniden dener; veri kaybolmaz.', 'Sorun bir saatten uzun sürerse destekle iletişime geçin ve olay saatini bildirin.'],
    retryable: true,
  },
  {
    code: 'AUTH',
    title: 'Kasa firması bağlantı bilgisini reddetti',
    cause: 'Çekme bağlantısındaki kullanıcı adı, parola ya da erişim anahtarı geçersiz.',
    steps: ['Kasa firmasının panelinden bilgileri kontrol edin.', 'Kaynak kartında "Bağlantı bilgisi" ile yeniden girin ve "Dene" ile sınayın.'],
    retryable: false,
  },
  {
    code: 'CREDITS',
    title: 'Kasa firmasında kontör bitti',
    cause: 'Kasa firmasının API\'si istek başına kontör harcıyor ve bakiye bitti.',
    steps: ['Kasa firmasından kontör yükleyin.', 'Çekme aralığını uzatarak harcamayı azaltabilirsiniz.'],
    retryable: false,
  },
  {
    code: 'PACKAGE',
    title: 'Kasa firması paketi uygun değil',
    cause: 'Kasa firmasındaki paketiniz API erişimini içermiyor.',
    steps: ['Kasa firmasından API erişimi olan pakete geçin ya da ajanla klasörden okumayı kullanın.'],
    retryable: false,
  },
  {
    code: 'NETWORK',
    title: 'Bağlantı kurulamadı',
    cause: 'Kasa firmasının ya da bizim sunucumuzun adresine ulaşılamadı (internet kesintisi, güvenlik duvarı).',
    steps: ['Kasa bilgisayarının internetini kontrol edin.', 'Güvenlik duvarı ya da antivirüs programı ajanın bağlantısını engelliyor olabilir.', 'Ajan bekleyip yeniden dener; veri kuyrukta kalır.'],
    retryable: true,
  },
  {
    code: 'BAD_RESPONSE',
    title: 'Kasa firmasından anlaşılmayan yanıt',
    cause: 'Kasa firmasının API\'si beklenmeyen bir yanıt döndü (bakım, sürüm değişikliği).',
    steps: ['Bir süre sonra kendiliğinden düzelebilir.', 'Sürerse kasa firmasına API\'lerinde değişiklik olup olmadığını sorun.'],
    retryable: true,
  },
  {
    code: 'CONFIG',
    title: 'Bağlantı ayarı eksik',
    cause: 'Bağlantının kayıtlı ayarları okunamadı ya da eksik.',
    steps: ['Kaynak kartında bağlantı bilgisini yeniden girin.'],
    retryable: false,
  },
  {
    code: 'FOLDER_MISSING',
    title: 'Ajan klasörü bulamıyor',
    cause: 'Yerel ajanın izlediği klasör kasa bilgisayarında yok ya da erişim izni yok.',
    steps: ['Kasa programının dışa verdiği klasörün yolunu kontrol edin.', 'Ajan yapılandırmasındaki "klasor" değerini düzeltip ajanı yeniden başlatın.', 'Klasörü keşfetmek için ajanı --kesif ile çalıştırın.'],
    retryable: true,
  },
  {
    code: 'FILE_UNREADABLE',
    title: 'Ajan dosyayı okuyamadı',
    cause: 'Klasördeki bir dosya bozuk, yarım yazılmış ya da biçimi tanınmıyor.',
    steps: ['Ajan dosyayı bir sonraki turda yeniden dener.', 'Sürerse dosyanın CSV ya da JSON olduğunu, kasa programının yazmayı bitirdiğini kontrol edin.'],
    retryable: true,
  },
  {
    code: 'AGENT_DOWN',
    title: 'Ajandan haber yok',
    cause: 'Yerel ajan uzun süredir "çalışıyorum" bildirimi göndermedi: kasa bilgisayarı kapalı, internet kesik ya da ajan durmuş olabilir.',
    steps: ['Kasa bilgisayarının açık ve internete bağlı olduğunu kontrol edin.', 'Windows\'ta Görev Zamanlayıcı\'da "KasaAjani" görevinin çalıştığını kontrol edin.', 'Ajanı --sina ile çalıştırıp çıktıyı okuyun.'],
    retryable: true,
  },
];

const BY_CODE = new Map(ENTRIES.map((e) => [e.code, e]));

export function errorGuide(): ErrorGuideEntry[] {
  return ENTRIES;
}

export function guideFor(code: string | null | undefined): ErrorGuideEntry | null {
  return code ? (BY_CODE.get(code) ?? null) : null;
}
