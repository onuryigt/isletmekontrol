/**
 * Satış paketinde ürüne özgü seçim grupları.
 *
 * Paket grubu bir kez taşır, ürünler kimliğiyle anar. Ürüne özgü sınır
 * grubun tanımını o üründe değiştirir; böyle bir ürün için pakete grubun kendi
 * kimlikli bir kopyası konur (`<grup>~…`, `baseGroupId` asıl grup). Kasa ekranı
 * ve kesintide eski paketle çalışan cihaz, kuralı bilmeden doğru sınırı uygular:
 * satışa grup kimliği değil seçenek kimliği gönderilir. Aynı sınırı kullanan
 * ürünler aynı kopyayı paylaşır; özel bir şey yoksa paket değişmez.
 */
import type { CatalogGroup } from './selection';

export type PackageGroup = CatalogGroup & { baseGroupId?: string };

export function packageGroups(groups: CatalogGroup[]): PackageGroup[] {
  return groups.map((g) => (g.ownLimits ? { ...g, id: `${g.id}~${g.minSelect}-${g.maxSelect ?? ''}`, baseGroupId: g.id } : g));
}
