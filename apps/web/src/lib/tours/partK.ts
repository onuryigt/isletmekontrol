/** Genel merkez ↔ şube yazışmaları ve öneri sayfası için elle yazılmış turlar. */
import { WITH_BRANCHES } from '../businessModel';
import { anchor, PRIMARY, TABLE, TABS, TITLE, type TourDef } from './types';

export const PART_K_TOURS: TourDef[] = [
  {
    key: 'k-sube-yazismalari',
    title: 'Şube yazışmaları',
    path: '/panel/sube-yazismalari',
    section: 'Personel',
    summary: 'Genel merkez ile şubeler arasında okundu bilgili, dosyalı yazışma.',
    anyOf: ['ANNOUNCEMENT_MANAGE', 'TASK_MANAGE'],
    models: WITH_BRANCHES,
    steps: [
      { target: TITLE, title: 'Şube yazışmaları', text: 'Genel merkez ile şubeler arasındaki yazışmalar burada. Başlıkta okunmamış sayısı yazar.' },
      { target: PRIMARY, title: 'Yeni yazışma', text: 'Konu, mesaj ve isterseniz dosya ekleyin. Genel merkez aynı konuyu birden çok şubeye tek seferde açabilir; her şubeye ayrı yazışma açılır. Yanıt beklenen zaman verirseniz geçince yazışma gecikti olarak görünür.' },
      { target: anchor('k-hq-suzgec'), title: 'Ara ve şube seç', text: 'Konu ya da kişi adıyla arayın, tek şubenin yazışmalarına bakın.' },
      { target: TABS, title: 'Süzgeçler', text: 'Süren, yanıtınızı bekleyen, okunmamış ve kapanan yazışmalar; sekmede sayısı yazar.' },
      { target: TABLE, optional: true, title: 'Yazışmayı açın', text: 'Konuya basınca yazışma açılır: karşı yanın mesajı ne zaman gördüğü, dosyalar, göreve ya da destek talebine çevirme orada.' },
    ],
  },
  {
    key: 'k-oneriler',
    title: 'Öneri ve geri bildirim',
    path: '/panel/oneriler',
    section: 'Başlangıç',
    summary: 'Ürün ekibine öneri yazın, durumunu ve ekibin notunu izleyin.',
    steps: [
      { target: TITLE, title: 'Öneri ve geri bildirim', text: 'Ürün ekibine gönderdiğiniz öneriler burada.' },
      { target: PRIMARY, title: 'Öneri gönder', text: 'Öneri, hata bildirimi ya da beğeni seçin; başlık ve açıklama yazın. İsterseniz genel memnuniyetinizi puanlayın. Yardım balonundan açarsanız bulunduğunuz sayfa da eklenir.' },
      { target: TABLE, optional: true, title: 'Durum ve not', text: 'Ekip öneriyi inceler, planlar ya da yayına alır; durum ve not burada görünür, değişince bildirim gelir.' },
    ],
  },
];
