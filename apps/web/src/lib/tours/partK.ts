/** Genel merkez ↔ şube yazışmaları ve öneri sayfası için elle yazılmış turlar. */
import { WITH_BRANCHES } from '../businessModel';
import { HQ_PERMS } from '../iletisim';
import { anchor, PRIMARY, TABLE, TABS, TITLE, type TourDef } from './types';
import { tx } from '../../i18n';

export const PART_K_TOURS: TourDef[] = [
  {
    key: 'k-sube-yazismalari',
    title: tx('Şube yazışmaları'),
    path: '/panel/sube-yazismalari',
    section: tx('Personel'),
    summary: tx('Genel merkez ile şubeler arasında okundu bilgili, dosyalı yazışma.'),
    anyOf: HQ_PERMS,
    models: WITH_BRANCHES,
    steps: [
      { target: TITLE, title: tx('Şube yazışmaları'), text: tx('Genel merkez ile şubeler arasındaki yazışmalar burada. Başlıkta okunmamış sayısı yazar.') },
      { target: PRIMARY, title: tx('Yeni yazışma'), text: tx('Konu, mesaj ve isterseniz dosya ekleyin. Genel merkez aynı konuyu birden çok şubeye tek seferde açabilir; her şubeye ayrı yazışma açılır. Yanıt beklenen zaman verirseniz geçince yazışma gecikti olarak görünür.') },
      { target: anchor('k-hq-suzgec'), title: tx('Ara ve şube seç'), text: tx('Konu ya da kişi adıyla arayın, tek şubenin yazışmalarına bakın.') },
      { target: TABS, title: tx('Süzgeçler'), text: tx('Süren, yanıtınızı bekleyen, okunmamış ve kapanan yazışmalar; sekmede sayısı yazar.') },
      { target: TABLE, optional: true, title: tx('Yazışmayı açın'), text: tx('Konuya basınca yazışma açılır: karşı yanın mesajı ne zaman gördüğü, dosyalar, göreve ya da destek talebine çevirme orada.') },
    ],
  },
  {
    key: 'k-oneriler',
    title: tx('Öneri ve geri bildirim'),
    path: '/panel/oneriler',
    section: tx('Başlangıç'),
    summary: tx('Ürün ekibine öneri yazın, durumunu ve ekibin notunu izleyin.'),
    steps: [
      { target: TITLE, title: tx('Öneri ve geri bildirim'), text: tx('Ürün ekibine gönderdiğiniz öneriler burada.') },
      { target: PRIMARY, title: tx('Öneri gönder'), text: tx('Öneri, hata bildirimi ya da beğeni seçin; başlık ve açıklama yazın. İsterseniz genel memnuniyetinizi puanlayın. Yardım balonundan açarsanız bulunduğunuz sayfa da eklenir.') },
      { target: TABLE, optional: true, title: tx('Durum ve not'), text: tx('Ekip öneriyi inceler, planlar ya da yayına alır; durum ve not burada görünür, değişince bildirim gelir.') },
    ],
  },
];
