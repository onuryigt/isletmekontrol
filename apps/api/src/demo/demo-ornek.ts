/**
 * Demo verisi: "dolu" örnek işletme (deneme hesabı için derinlik).
 *
 * Ana kurulumun en sonunda, `demo.seeded` kaydından hemen önce çağrılır. Önceki
 * adımların kurduğu satış, sayım, stok ve satış ekranı üstüne şunları ekler:
 * reçeteler ve satıştan stok düşümü, tedarikçi carileri, alış faturaları,
 * siparişler, giderler, kasa kapanışları (`demo-ornek-mal.ts`); açık adisyonlar,
 * mutfak kuyruğu, paket ve gel-al, sadakat, QR menü (`demo-ornek-kasa.ts`);
 * ürün görselleri (`demo-ornek-gorsel.ts`).
 *
 * Her şey uygulamanın kendi uçlarından yazılır. Yalnız ucun geçmiş tarih kabul
 * etmediği iki yer (sadakat hareketinin anı, siparişin açılış günü) yazıldıktan
 * sonra geriye çekilir. Hiçbir paket platformu, kurye ya da ödeme bağlantısı
 * kurulmaz; dışarıya istek gitmez. Kişiler, telefonlar ve firmalar uydurmadır.
 */
import type { PrismaService } from '../db/prisma.service';
import { seedOrnekGorsel } from './demo-ornek-gorsel';
import { seedOrnekKasa } from './demo-ornek-kasa';
import { seedOrnekMal } from './demo-ornek-mal';

export interface OrnekSession {
  token: string;
  accountId: string;
}

export interface OrnekMember {
  name: string;
  membershipId: string;
  session: OrnekSession;
  branchId: string | null;
  person: { position: string } | null;
}

export interface OrnekContext {
  baseUrl: string;
  db: PrismaService;
  call<T = any>(session: OrnekSession, method: string, path: string, body?: unknown): Promise<T>;
  owner: OrnekSession;
  /** İşletme müdürü: siparişleri o açar, hesap sahibi onaylar. */
  manager: OrnekSession;
  accountId: string;
  businessId: string;
  /** Kurulum sırasıyla: Alsancak, Bornova, Karşıyaka. */
  branches: { id: string; key: string; name: string }[];
  members: OrnekMember[];
  /** `şube anahtarı|gün` → o gün satılan adetler (ürün koduna göre). */
  sold: Map<string, { qty: Map<string, number> }>;
  start: string;
  today: string;
  /** Saatin gösterdiği gün; kurulum gece yarısını aşarsa `today`den bir gün ileridedir. */
  clockDay(): string;
  addDays(day: string, n: number): string;
  bump(key: string, n?: number): void;
  log(line: string): void;
}

/** Bu bölümün istediği modüller. Satış ekranı adımından önce açılır: cari müşterileri o adım ekler. */
export async function openOrnekModules(ctx: Pick<OrnekContext, 'call' | 'owner'>) {
  for (const key of ['FINANCE', 'LOYALTY']) await ctx.call(ctx.owner, 'PUT', `/modules/${key}`, { enabled: true });
}

export async function seedDemoOrnek(ctx: OrnekContext) {
  const at = Date.now();
  const lap = (name: string) => ctx.log(`  ${name} tamam (${Math.round((Date.now() - at) / 1000)} sn)`);
  ctx.log('Örnek işletme dolduruluyor…');
  await seedOrnekMal(ctx);
  lap('reçete, satın alma ve gider');
  await seedOrnekGorsel(ctx);
  lap('ürün görselleri');
  await seedOrnekKasa(ctx);
  await tidyBell(ctx);
  lap('kasa, mutfak, paket ve sadakat');
}

/**
 * Kurulum iki haftalık kapanışı ve günün siparişlerini birkaç dakikada yazar;
 * bildirimleri zili doldurur ve kritik stok gibi önemli olanları aşağı iter.
 * Hesap sahibinin zilinde bu türlerin yalnız en yeni üçü bırakılır.
 */
async function tidyBell({ call, owner }: OrnekContext) {
  const noisy = ['POS_ORDER_NOTIFY', 'POS_PAYMENT_NOTIFY', 'FINANCE_CLOSING_SUBMITTED'];
  const bell = await call<{ items: { id: string; kind: string }[] }>(owner, 'GET', '/notifications?limit=100');
  const ids = noisy.flatMap((kind) => bell.items.filter((n) => n.kind === kind).slice(3)).map((n) => n.id);
  if (ids.length) await call(owner, 'POST', '/notifications/delete', { ids });
}
