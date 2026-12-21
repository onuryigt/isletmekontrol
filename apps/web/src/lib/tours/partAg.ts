/**
 * Şube ağı (genel merkez ağ yönetimi) için elle yazılmış tur.
 */
import { WITH_BRANCHES } from '../businessModel';
import { anchor, TABS, TITLE, type TourDef } from './types';
import { tx } from '../../i18n';

export const NETWORK_PATH = '/panel/sube-agi';

export const PART_AG_TOURS: TourDef[] = [
  {
    key: 'ag-sube-agi', path: NETWORK_PATH, title: tx('Şube ağı'), section: tx('Yönetim'),
    permission: 'BRANCH_VIEW', models: WITH_BRANCHES,
    summary: tx('Bölgeler, şube profili ve durumu, açılış projeleri, şube belgeleri, ürün lansmanı ve şubelere toplu görev.'),
    steps: [
      { target: TITLE, title: tx('Şube ağı'), text: tx('Genel merkezin şubeleri tek yerden yönettiği sayfa: hangi şube hangi bölgede, hangi formatta, hangi durumda; açılışlar, belgeler ve lansmanlar nerede.') },
      { target: TABS, title: tx('Bölümler'), text: tx('Şubeler, Bölgeler ve ciro, Açılış projeleri, Şube belgeleri, Ürün lansmanı ve Toplu görev sekmeleri. Seçtiğiniz sekme adreste kalır, bağlantıyla paylaşılabilir.') },
      { target: anchor('ag-ozet'), optional: true, title: tx('Ağın özeti'), text: tx('Şube sayısı, açık şubeler, gecikmesi olan açılışlar ve zorunlu belgesi eksik açık şubeler. Satırdaki kalem profili, Durum düğmesi durumu, saat simgesi durum geçmişini açar.') },
      { target: anchor('ag-bolge'), optional: true, title: tx('Bölgeler ve alanlar'), text: tx('Bölgeleri ve altlarındaki alanları tanımlayın, her birine sorumlu atayın. Bölge sorumlusu şube kapsamlı rolüyle bölgesinin bütün şubelerini görür ve yönetir, başka bölgeyi görmez. Şube seçicileri şubeleri bu bölgelerin başlıkları altında listeler.') },
      { target: anchor('ag-ciro'), optional: true, title: tx('Bölge kırılımlı ciro'), text: tx('Seçtiğiniz aralıkta bölge ve alan cirosu, şube başına ortalama, pay ve önceki eşit döneme göre değişim.') },
      { target: anchor('ag-acilis'), optional: true, title: tx('Açılış projeleri'), text: tx('Yeni şube için proje açın; hazır aşama listesi hedef güne göre takvimlenir. Adımı şube görevine çevirirseniz görev bitince adım da kapanır.') },
      { target: anchor('ag-belge'), optional: true, title: tx('Şube belgeleri'), text: tx('Ruhsat, kira, yangın, sigorta gibi belgeleri dosyasıyla saklayın. Son geçerlilik yaklaşınca şube sorumlularına bildirim gider; zorunlu belge uyumu şube şube görünür.') },
      { target: anchor('ag-lansman'), optional: true, title: tx('Ürün lansmanı'), text: tx('Yeni ürünü bölgeye, formata ya da seçili şubelere planlayın. Fiyat, reçete ve görsel hazırlığı kasa ürününden otomatik denetlenir; şubeler kendi maddelerini işaretler. "Kasada satışa aç" ürünü hedef şubelerde gerçekten açar (lansman gününde kendiliğinden de açılabilir); "Satışı geri al" eski hâline döndürür.') },
      { target: anchor('ag-gorev'), optional: true, title: tx('Toplu görev'), text: tx('Bir görevi birçok şubeye tek seferde verin; kapalı şubeler kendiliğinden atlanır. Tamamlanmayı şube şube izleyin, geciken şubelere hatırlatma gönderin.') },
    ],
  },
];
