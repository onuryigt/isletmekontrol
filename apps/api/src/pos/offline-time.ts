/**
 * POS-10a/10b: kuyruktan gelen işlemin cihaz saati (docs/pos-cevrimdisi.md §7, §16).
 *
 * Cihaz saati kayabilir; iş günü ve satış kaydı sunucu saatinden türer. Tek
 * istisna (POS-10b): çevrimdışı alınan ödemenin kapattığı adisyonun kapanış
 * anı, cihaz saati güvenli sınırlar içindeyse cihaz saatidir — gece yarısını
 * aşan kesintide satış, internet varken düşeceği güne düşsün. Aynı sınırlar
 * kesintide verilen siparişin kampanya saatini de belirler (§25).
 * Kalem kapsamlı kampanya kalemin sipariş anına (`orderedAt`), adisyon kapsamlı
 * kampanya adisyonun değerlendirme anına (`promoAt`) bakar.
 */

/** Cihaz saati en çok bu kadar ileride olabilir; fazlası sunucu saatine çekilir (reddedilmez). */
export const CLIENT_CLOCK_SKEW_MS = 5 * 60_000;
/** Çevrimdışı satış süresinin üst sınırı (ayar 30–720 dk): daha eski cihaz saati güvenilmez sayılır. */
export const OFFLINE_CLOSE_MAX_AGE_MS = 12 * 60 * 60_000;

/** Kuyruktan gelen işlemin cihaz saati: yoksa ya da bozuksa null, 5 dk'dan çok ilerideyse şimdiki an. */
export function clientTime(raw: string | undefined | null, now = Date.now()): Date | null {
  if (!raw) return null;
  const at = new Date(raw).getTime();
  if (!Number.isFinite(at)) return null;
  return new Date(at > now + CLIENT_CLOCK_SKEW_MS ? now : at);
}

/**
 * Çevrimdışı ödemenin kapattığı adisyonun kapanış anı. Cihaz saati şu
 * sınırlardaysa o, değilse sunucu saati (`now`):
 * - şimdiden ileri değil (5 dk kayma şimdiye çekilir),
 * - en çok 12 saat geride (çevrimdışı süre sınırı 720 dk),
 * - adisyonun açılışından (cihazda açıldıysa cihazdaki açılıştan) 5 dk'dan çok önce değil.
 */
export function offlineCloseAt(clientAt: Date | null, now: Date, opened: { openedAt: Date; clientOpenedAt?: Date | null }): Date {
  if (!clientAt) return now;
  const at = Math.min(clientAt.getTime(), now.getTime());
  const floor = (opened.clientOpenedAt ?? opened.openedAt).getTime() - CLIENT_CLOCK_SKEW_MS;
  if (at < now.getTime() - OFFLINE_CLOSE_MAX_AGE_MS || at < floor) return now;
  return new Date(at);
}

/**
 * Kesintide yapılan komutun kampanya anı (docs/pos-cevrimdisi.md §25): yeni
 * kalemin sipariş anı ve kampanyaların hesaplandığı an. Sınırlar kapanış
 * anıyla aynıdır; dışındaysa sunucu saati. Çevrimiçi komutta cihazın beyanı
 * hiç okunmaz (null). Cihazdaki açılış saati yalnız kesintide açılmış
 * adisyonda alt sınırdır, yoksa beyanla alt sınır da geriye çekilebilirdi.
 * `relayedAt`: ana kasanın taşıdığı işlemde `hub.service`in sınırladığı an.
 */
export function offlineCommandAt(
  dto: { offline?: boolean; clientAt?: string | null },
  now: Date,
  ticket: { openedAt: Date; clientOpenedAt: Date | null; offline: boolean },
  relayedAt?: Date | null,
): Date | null {
  if (!dto.offline) return null;
  return offlineCloseAt(relayedAt ?? clientTime(dto.clientAt, now.getTime()), now, { openedAt: ticket.openedAt, clientOpenedAt: ticket.offline ? ticket.clientOpenedAt : null });
}
