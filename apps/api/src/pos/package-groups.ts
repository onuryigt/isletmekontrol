/**
 * Satış paketinde ürüne özgü seçim grupları.
 *
 * Paket grubu bir kez taşır, ürünler kimliğiyle anar. Ürüne özgü sınır
 * grubun tanımını o üründe değiştirir; böyle bir ürün için pakete grubun kendi
 * kimlikli bir kopyası konur (`<grup>~…`, `baseGroupId` asıl grup). Kasa ekranı
 * ve kesintide eski paketle çalışan cihaz, kuralı bilmeden doğru sınırı uygular:
 * satışa grup kimliği değil seçenek kimliği gönderilir. Aynı sınırı kullanan
 * ürünler aynı kopyayı paylaşır; özel bir şey yoksa paket değişmez.
 *
 * Çarpanlı boy da ürüne özgüdür: ek fiyatı ürünün fiyatına göre hesaplanıp
 * yazılır (`<grup>~x<fiyat>`), cihaz yalnız farkı toplayarak doğru tutarı bulur.
 */
import { type CatalogGroup, portionDeltaOf } from './selection';

export type PackageGroup = CatalogGroup & { baseGroupId?: string };

export function packageGroups(groups: CatalogGroup[], price: number): PackageGroup[] {
  return pricedGroups(groups, price).map((g, i) => (g !== groups[i] ? { ...g, id: `${g.id}~x${price}`, baseGroupId: g.id } : g.ownLimits ? { ...g, id: `${g.id}~${g.minSelect}-${g.maxSelect ?? ''}`, baseGroupId: g.id } : g));
}

/** Çarpanlı boyların ek fiyatı ürünün (ya da menü bileşeninin) fiyatına göre; çarpansız grup aynen döner. */
export function pricedGroups(groups: CatalogGroup[], price: number): CatalogGroup[] {
  return groups.map((g) => (g.options.some((o) => o.multiplierMilli) ? { ...g, options: g.options.map((o) => ({ ...o, priceDelta: portionDeltaOf(o, price) })) } : g));
}
