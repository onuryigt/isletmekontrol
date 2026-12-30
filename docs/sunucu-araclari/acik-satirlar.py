"""Açık (eksik/bilinmiyor) her satırı tam bir kere bir listeye bağlar; eksik ya da fazla varsa durur. Kullanım: acik.py [yaz]"""
import re,sys,os
p=os.environ.get('TABLO') or 'docs/ustunluk.md'; s=open(p).read()
ac=[c[1].strip() for l in s.split('\n') for c in [re.split(r'(?<!\\)\|',l)] if len(c)==10 and c[6].strip() in('eksik','bilinmiyor')]
O=[('Banka kart cihazı','Bankayla ya da cihaz üreticisiyle anlaşma, deneme cihazı ve gerçek ödeme denemesi. Sürücüyü biz yazarız.','isletme-10 isletme-14 isletme-26 isletme-99 simpra-satis-39 simpra-satis-40 simpra-satis-82 simpra-satis-108 simpra-satis-112 simpra-musteri-baglanti-18 simpra-musteri-baglanti-52'),
('Yazarkasa','Gerçek Hugin ve Ingenico cihazı, üretici izni ve kitaplığı, Ingenico hesabı ve şubede deneme.','isletme-27 simpra-satis-67 simpra-musteri-baglanti-49 simpra-musteri-baglanti-50 simpra-musteri-baglanti-51 simpra-rapor-personel-33 simpra-ek-5 simpra-ek-6'),
('Ödeme kuruluşu','Karekodla, bağlantıyla ve uygulamadan ödeme için sözleşme ve işyeri hesabı.','simpra-satis-36 simpra-musteri-baglanti-24 simpra-musteri-baglanti-26 simpra-musteri-baglanti-56 bildirim-mobil-64 bildirim-mobil-78 bildirim-mobil-79 bildirim-mobil-87'),
('E-fatura, e-arşiv ve e-adisyon','Bir entegratörle sözleşme, deneme hesabı ve mali mühür.','isletme-52 isletme-54 isletme-95 isletme-114 isletme-115 simpra-musteri-baglanti-46 simpra-musteri-baglanti-47 simpra-urun-stok-114'),
('Fatura okuma hizmeti (WeFact)','WeFact hesabı. Toplu okumada durdurma ve 50 belge sınırı hesap beklemeden yazılıyor.','asistan-28 isletme-55'),
('Muhasebe ve kaynak programları','Paraşüt ve DIA hesabı, uygulama onayı; büyük programlarda müşterinin kendi hesabı.','isletme-56 isletme-57 isletme-103 simpra-musteri-baglanti-45 simpra-ek-2 simpra-urun-stok-121'),
('Yemek platformları','Her platformdan resmî deneme hesabı ve sunucumuza izin. Eşlemeyi biz tamamlarız.','isletme-47 simpra-musteri-baglanti-36 simpra-musteri-baglanti-37 simpra-musteri-baglanti-38'),
('Yemek kartı ve mobil cüzdanla ödeme','Yemek kartı firmalarıyla sözleşme ya da kartı kabul eden ödeme cihazı.','simpra-musteri-baglanti-53'),
('Kurye şirketleri','En az bir kurye şirketiyle anlaşma ve deneme hesabı.','isletme-51 simpra-musteri-baglanti-35'),
('Harita hizmeti','Harita sağlayıcısı seçimi ve ücreti. Mahalle listesiyle teslimat bölgesi bugün çalışıyor.','simpra-musteri-baglanti-32 simpra-musteri-baglanti-33'),
('SMS gönderimi','SMS firması hesabı, onaylı gönderici adı ve ileti ücreti.','kurulum-rapor-3 kurulum-rapor-4 bildirim-mobil-44 simpra-rapor-personel-48'),
('Uygulama mağazaları ve telefon bildirimi','Apple ve Google geliştirici hesabı, imza, Mac ile derleme ve gerçek telefon.','simpra-satis-101 simpra-urun-stok-81 simpra-rapor-personel-42 simpra-rapor-personel-45'),
('Telefon cüzdanında üye kartı','Önce Apple ve Samsung, sonra Google: cüzdan hesabı ve sertifikası. Şirket kurulunca açılır.','isletme-163 kurulum-rapor-80 simpra-musteri-baglanti-16'),
('Gerçek Windows kasa','Fiş yazıcılı ve ikinci ekranlı bir Windows bilgisayar, kasa programı için imza sertifikası ve bir pilot şube.','isletme-28 simpra-satis-99 simpra-kasa-9'),
('Destek numarası','Destek telefonu ve WhatsApp numarası.','kurulum-rapor-17 asistan-76'),
('Özel donanım','Kapandığını bildiren para çekmecesi, tepsi kamerası, bileklik okuyucu ve servis robotu. Müşteri istemeden alınması önerilmez.','simpra-satis-65 simpra-satis-80 simpra-satis-81 simpra-satis-113'),
('Google ve Instagram rezervasyonu, telefon asistanı','Google ve Meta ortaklığı ile telefon hattı.','simpra-musteri-baglanti-28'),
('Dış sadakat ve otel programları','İlgili firmayla anlaşma; müşterinin kullandığı programa göre seçilir.','simpra-musteri-baglanti-17 simpra-kasa-7'),
('Yurt dışı mali kayıt','Hangi ülkeye satılacağı kararı ve o ülkenin mali kayıt izni.','simpra-musteri-baglanti-57'),
('Gizlilik kararı','İşletme sahibi, ekibin asistanla yazışmasını okuyabilsin mi?','asistan-46'),
('Rakip hesabında bakma','Kardo\'nun Genel Merkez paneli ile Simpra\'nın mutfak, stok, denetim ve dış rapor ekranları açık kaynaktan görülemiyor. Bakmak için açık hesap gerekir; görülmeden durum değişmez.','isletme-9 isletme-124 isletme-153 isletme-178 satis-ui-ux-1 simpra-satis-86 asistan-66 asistan-70 asistan-75 kurulum-rapor-85 kurulum-rapor-86 kurulum-rapor-87 kurulum-rapor-88 simpra-urun-stok-120 simpra-rapor-personel-15 simpra-rapor-personel-16 simpra-rapor-personel-29 simpra-rapor-personel-72 bildirim-mobil-26')]
N=[('Kanun engelliyor','30 Ocak 2026 yönetmeliğiyle lokantada servis ve kuver ücreti alınamıyor.','simpra-satis-5 simpra-satis-26 simpra-rapor-personel-53'),
('İzi silen işlem','Kapalı fişi iz bırakmadan silmek ve PIN\'i açıkça göstermek güvenliği düşürür.','simpra-satis-42 isletme-63'),
('Sağlık bilgisi','Kan grubu ve engel durumu bilerek tutulmuyor.','bildirim-mobil-90 bildirim-mobil-46'),
('Rakibe özgü yapı','Eski ana sayfa, ayrı merkez paneli, iki ayrı üründen biri, kontör düzeni. İşletmeye bir şey kazandırmıyor.','kurulum-rapor-28 kurulum-rapor-89 simpra-urun-stok-48 asistan-62 asistan-72'),
('Oturum süresi','Boşta 1 saat, en çok 12 saat; 12 saati Onur seçti. Süre dolunca parola istenir, yazılan form kaybolmaz.','bildirim-mobil-51'),
('Çok dar kullanım','Hazır basılı fatura kâğıdı ve havalimanı biniş kartı. İsteyen müşteri çıkarsa yapılır.','simpra-satis-92 simpra-kasa-8')]
Y=[('Test edildi, yayın sırasında','','asistan-69 kurulum-rapor-7 bildirim-mobil-45 bildirim-mobil-95 simpra-urun-stok-13 simpra-urun-stok-14'),
('Yazılıyor','','simpra-satis-100 simpra-musteri-baglanti-43 kurulum-rapor-64'),
('Satış ekranı ve menü','','simpra-satis-1 simpra-satis-74 simpra-satis-77 simpra-urun-stok-3 simpra-urun-stok-27 simpra-urun-stok-36 simpra-urun-stok-39 simpra-urun-stok-57'),
('Asistan','','asistan-22 asistan-25 asistan-30 asistan-41 asistan-43 asistan-51 asistan-53 asistan-54 asistan-56 asistan-57 asistan-60 isletme-59'),
('Uygulama ve müşteri','','bildirim-mobil-63 bildirim-mobil-65 bildirim-mobil-81 bildirim-mobil-83 kurulum-rapor-90 simpra-musteri-baglanti-71'),
('Kurulum, dil, hesap','','kurulum-rapor-8 simpra-musteri-baglanti-62 simpra-musteri-baglanti-64 bildirim-mobil-42 bildirim-mobil-55 simpra-ek-4 isletme-25'),
('Dış geliştirici','','simpra-musteri-baglanti-42 simpra-musteri-baglanti-58 kurulum-rapor-82')]
hep=[i for L in(O,N,Y) for g in L for i in g[2].split()]
iki={i for i in hep if hep.count(i)>1}; print('açık',len(ac),'listesiz',sorted(set(ac)-set(hep)),'fazla',sorted(set(hep)-set(ac)),'iki kez',iki)
ok=set(ac)==set(hep) and not iki
f=lambda L:'\n'.join(f"- **{a}:** {b+' ' if b else ''}({', '.join(i.split())})" for a,b,i in L); n=lambda L:sum(len(g[2].split()) for g in L)
print(n(O),n(N),n(Y))
blk=f"""## Onur bekliyor

Açık {len(ac)} satırın her biri aşağıdaki üç listeden birindedir. Hiçbiri bitmiş sayılmaz; durumları eksik ya da bilinmiyor kalır.

### Senden bir şey bekleyen {n(O)} satır

Dış anlaşma, para, gerçek cihaz, karar ya da rakip hesabı ister.

{f(O)}

### Yapmamayı önerdiğimiz {n(N)} satır

Rakipte var, bizde olması işletmeye zarar verir ya da bir şey kazandırmaz. Son söz Onur'un; o söyleyene kadar "eksik" sayılırlar.

{f(N)}

### Yalnız yazılım isteyen {n(Y)} satır

Onur'dan bir şey beklemez, ekip sırayla yapar.

{f(Y)}

Ayrıca: e-posta gönderimi deneme kurulumunda kapalı olduğu için tedarikçi siparişi (simpra-urun-stok-91) ve rapor aboneliği (simpra-rapor-personel-26) gerçek adrese gönderilerek denenmedi.

"""
if len(sys.argv)>1:
  assert ok; a=s.index('## Onur bekliyor'); b=s.index('## 1. Satış ekranı'); open(p,'w').write(s[:a]+blk+s[b:])
