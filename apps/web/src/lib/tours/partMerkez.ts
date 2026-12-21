/**
 * k-merkez turları: merkez ofis muhasebesi ve franchise günlük raporu.
 * Yalnız şubeli işletmelerde görünürler (menü öğeleriyle aynı).
 */
import { WITH_BRANCHES } from '../businessModel';
import { anchor, TABLE, TABS, TITLE, type TourDef } from './types';

const FILTERS = 'main [role="group"][aria-label="Süzgeçler"]';

export const PART_MERKEZ_TOURS: TourDef[] = [
  {
    key: 'k-merkez-ofis', path: '/panel/finans/merkez-ofis', title: 'Merkez ofis muhasebesi', section: 'Muhasebe', permission: 'FINANCE_VIEW', needsModule: 'FINANCE', models: WITH_BRANCHES,
    summary: 'Genel merkez ile şubeler arasındaki cari, mahsup, ekstre ve ücret faturaları.',
    steps: [
      { target: TITLE, title: 'Merkez ofis muhasebesi', text: 'Her şubenin genel merkeze borcu ya da alacağı burada izlenir. Artı bakiye şubenin merkeze borcudur.' },
      { target: TABS, title: 'Bölümler', text: 'Şube carileri, dönem ekstresi, ücret çizelgesi ve dönem faturaları ayrı sekmelerdedir.' },
      { target: anchor('merkez-eylemler'), optional: true, title: 'Hareket, mahsup, ortak gider', text: 'Elle borç ya da ödeme yazın; bir şubenin diğerine verdiği malı mahsup fişiyle kaydedin; ortak gideri şubelere eşit ya da ciro payına göre dağıtın.' },
      { target: TABLE, optional: true, title: 'Şube carileri', text: 'Bakiye, son hareket, bekleyen taslak fatura ve şubenin ekstreye son yanıtı. Ekstre düğmesi o şubenin dönem ekstresini açar.' },
      { title: 'Ekstre ve mutabakat', text: 'Dönem ekstresinde devir, hareketler ve yürüyen bakiye yazar; CSV indirip yazdırabilirsiniz. Şube ekstreyi onaylar ya da gerekçesiyle itiraz eder.' },
      { title: 'Ücret çizelgesi ve faturalar', text: 'Royalty, hizmet ve pazarlama payı kalemleri tarihlidir; dönem faturası her oranı kendi günlerine uygular, asgari tutarı gözetir. Kesilen fatura merkez şubesinde satış, şubede alış faturası olur ve şubenin carisine borç yazılır.' },
      { title: 'Ekstre yanıtı ve yevmiye', text: 'Ekstreyi yalnız şubenin kendi yetkilisi onaylar ya da itiraz eder. Cari hareketler ve ücret faturaları muhasebe aktarımındaki yevmiyeye şube kırılımıyla girer.' },
    ],
  },
  {
    key: 'k-franchise-gunluk', path: '/panel/raporlar/franchise-gunluk', title: 'Franchise günlük raporu', section: 'Raporlar', permission: 'SALES_VIEW', models: WITH_BRANCHES,
    summary: 'Bütün şubelerin günlük özeti ve uyarılar.',
    steps: [
      { target: TITLE, title: 'Franchise günlük raporu', text: 'Seçilen gün için bütün şubelerin cirosu, fişi, ortalama hesabı, indirim, ikram, iptal ve iadesi tek tabloda.' },
      { target: FILTERS, title: 'Gün', text: 'Okla bir önceki ya da sonraki güne geçin. Her şube geçen haftanın aynı günüyle kıyaslanır.' },
      { target: TABLE, optional: true, title: 'Uyarılar', text: 'Satışı olmayan, cirosu geçen haftanın %30\'undan fazla altında kalan ya da iptal oranı yüksek şube işaretlenir.' },
      { title: 'E-posta', text: 'Rapor dosyaları ve abonelikler sayfasında "Franchise günlük raporu" bölümünü seçerseniz bu özet her gün e-postayla gelir.' },
    ],
  },
];
