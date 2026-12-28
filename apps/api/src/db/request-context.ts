import { AsyncLocalStorage } from 'node:async_hooks';

import type { QueueTime } from './pool';

/**
 * Bir veritabanı işleminin kimin adına ve hangi hesapta yapıldığı.
 *
 * `accountId` boşsa yalnızca kişinin kendi üyeliklerini ve üyesi olduğu
 * hesapları okumaya izin verilir (hesap seçme ekranı). Diğer her şey
 * hesap ister.
 */
export interface DbContext {
  userId?: string;
  accountId?: string;
  /** Biliniyorsa işlemin şubesi: bağlantı sırası için (bkz. `Turns`); yetki ve süzgeçte kullanılmaz. */
  branchId?: string;
  /** İşlem başarıyla bitince çalışacak işler (bkz. `onCommit`). İçeride doldurulur. */
  afterCommit?: (() => unknown)[];
}

export const dbContextStorage = new AsyncLocalStorage<DbContext>();

export function currentDbContext(): DbContext | undefined {
  return dbContextStorage.getStore();
}

/**
 * İşlem (transaction) başarıyla kaydedilince çalıştırılacak iş. Bildirimi
 * dış kanala (e-posta, push) göndermek gibi, işlem geri alınırsa yapılmaması
 * gereken işler için. İşlem dışında çağrılırsa hemen çalışır.
 */
export function onCommit(fn: () => unknown) {
  const ctx = dbContextStorage.getStore();
  if (ctx?.afterCommit) ctx.afterCommit.push(fn);
  else void Promise.resolve().then(fn);
}

/**
 * Yerel merkez (docs/pos-cevrimdisi.md §23.9): şu an uygulanan, ana kasanın
 * taşıdığı işlem. Bu bağlamdaki her veritabanı işlemi bunu oturum ayarına
 * yazar; işlemin olayı eklenince veritabanı tetikleyicisi taşıyan ana kasayı
 * aynı işlem (transaction) içinde kaydeder.
 */
export interface RelayMark {
  clientOpId: string;
  relayTerminalId: string;
}

export const relayMarkStorage = new AsyncLocalStorage<RelayMark>();

/** İsteğin kaynağı: işlem kaydına yazılır. */
export interface RequestMeta {
  portal?: import('../platform/portal').Portal;
  roofHost?: boolean;
  portalSessionId?: string;
  diagnosticTerminalAccount?: string;
  /** İsteğin çalıştığı satış şubesi: yalnız bağlantı sırası için (bkz. `Turns`); terminal ya da adisyon bulununca yazılır. */
  branchId?: string;
  /** İsteğin bağlantı sırasında geçirdiği süre; istek içindeki işlemler aynı bekleme payını kullanır. */
  queued?: QueueTime;
  diagnosticCode?: string;
  ip?: string;
  userAgent?: string;
  /** İstemcinin bildirdiği uygulama sürümü (`X-App-Version`); yalnız gösterilir, karar verdirmez. */
  appVersion?: string;
  /** Günlük kayıtlarını ve hata olaylarını aynı isteğe bağlar. */
  requestId?: string;
  method?: string;
  /** Günlüğe yazılabilir yol: sorgu dizesi yok, yol içindeki anahtar maskeli (bkz. `loggedPath`). */
  path?: string;
  /**
   * Salt okunur görüntüleme isteği (destek ekibi ya da personelin gözünden görme): bu istekteki
   * bütün veritabanı işlemleri `READ ONLY` açılır (yazma veritabanında da
   * reddedilir). Kimlik kapısı (AuthGuard) koyar.
   */
  readOnly?: boolean;
  /** İşi kişi değil veri API'si anahtarı yapıyor: işlem kaydına kişi yerine anahtar yazılır. */
  apiKey?: { name: string; prefix: string };
  /** Görüntülemede reddedilen yazmanın hata kodu. */
  readOnlyCode?: string;
}

export const requestMetaStorage = new AsyncLocalStorage<RequestMeta>();

export function currentRequestMeta(): RequestMeta {
  return requestMetaStorage.getStore() ?? {};
}
