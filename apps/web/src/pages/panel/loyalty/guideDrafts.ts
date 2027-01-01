/**
 * "Nasıl kullanılır" rehberinin hazır taslakları (docs/sozlesme/uygulama-icerigi.md). Adımlar müşteri uygulamasının gerçek
 * bölümlerini anlatır; bölüm adları oradaki çeviriyle yazılır. Taslak panelin diliyle dolar, kaydetmeden düzenlenir.
 */
import { t, tx } from '../../../i18n';

const TABS = { kartim: tx('Kartım'), hediye: tx('Hediye'), siparis: tx('Sipariş'), gecmis: tx('Geçmiş') };

export const GUIDE_DRAFTS: { id: string; title: string; steps: string[] }[] = [
  {
    id: 'card',
    title: tx('Kartınızı kasada kullanın'),
    steps: [
      tx('Uygulamada “{kartim}” bölümünü açın. Kart kodunuz oradadır.'),
      tx('Hesabı ödemeden önce kodu kasadaki arkadaşımıza gösterin.'),
      tx('Hesap kapanınca kazandığınız kartınıza yazılır. “{gecmis}” bölümünde görebilirsiniz.'),
    ],
  },
  {
    id: 'reward',
    title: tx('Hediyenizi alın'),
    steps: [
      tx('“{hediye}” bölümünü açın ve katalogdan bir hediye seçin.'),
      tx('Çıkan kodu kasada gösterin.'),
      tx('Kodu kullanmazsanız süresi dolunca puanınız geri gelir.'),
    ],
  },
  {
    id: 'coupon',
    title: tx('Kupon kodunu ekleyin'),
    steps: [
      tx('Fişte ya da mesajda gelen kodu hazırlayın.'),
      tx('“{hediye}” bölümünde kupon kodunu yazıp ekleyin.'),
      tx('Öderken kuponun kodunu ya da barkodunu kasada gösterin.'),
    ],
  },
  {
    id: 'order',
    title: tx('Masanızdan sipariş verin'),
    steps: [
      tx('“{siparis}” bölümünü açın ve masadaki karekodu okutun.'),
      tx('Ürünleri seçip siparişi gönderin.'),
      tx('Sipariş kartınıza bağlanır; kazandığınız, hesap kapanınca kendiliğinden yazılır.'),
    ],
  },
  {
    id: 'install',
    title: tx('Uygulamayı ana ekrana ekleyin'),
    steps: [
      tx('iPhone: sayfayı Safari ile açın, paylaş düğmesine basın ve “Ana Ekrana Ekle” seçeneğini seçin.'),
      tx('Android: sayfayı Chrome ile açın, sağ üstteki üç noktaya basın ve ana ekrana ekleme seçeneğini seçin.'),
      tx('Artık ana ekrandaki simgeden açabilirsiniz.'),
    ],
  },
  {
    id: 'notify',
    title: tx('Bildirimleri açın'),
    steps: [
      tx('iPhone kullanıyorsanız önce uygulamayı ana ekrana ekleyip oradan açın.'),
      tx('“{kartim}” bölümünde “{ac}” düğmesine basın ve telefonun sorusuna izin verin.'),
      tx('Siparişiniz hazır olunca ya da size bir hediye gelince haber veririz.'),
    ],
  },
];

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function guideDraft(id: string): { title: string; body: string } | null {
  const d = GUIDE_DRAFTS.find((x) => x.id === id);
  if (!d) return null;
  const names = { ...Object.fromEntries(Object.entries(TABS).map(([k, v]) => [k, t(v)])), ac: t('Bildirimleri aç') };
  return { title: t(d.title), body: `<ol>${d.steps.map((s) => `<li>${escape(t(s, names))}</li>`).join('')}</ol>` };
}
