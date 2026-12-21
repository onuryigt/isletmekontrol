/**
 * Muhasebe programı sürücüleri.
 *
 * Gerçek WEGS, Paraşüt ve WeFact bağlantısı YOKTUR: bu sağlayıcıların hesabı,
 * test ortamı ve API sözleşmesi olmadan gönderim yazılmadı. Bu sağlayıcılar
 * seçilebilir ve anahtar saklanabilir; ancak bağlantı testi ve gönderim açıkça
 * "canlı sürücü yok" hatasıyla biter, hiçbir adisyon aktarılmış sayılmaz.
 *
 * Yalnız "sahte" (FAKE) sağlayıcı çalışır ve yalnız üretim dışı ortamda.
 */
import { createHash } from 'node:crypto';

import type { AccountingProvider, TransferItem } from './transfer-logic';

export const NO_LIVE_DRIVER = 'Bu muhasebe programı için canlı bağlantı henüz yok (sağlayıcı hesabı ve onayı gerekir). Aktarım yapılmadı.';
export const FAKE_DISABLED = 'Deneme sağlayıcısı canlı ortamda kapalıdır.';

export interface TransferDocument {
  key: string;
  kind: 'SALE' | 'REFUND';
  ticketNumber: number;
  date: string;
  total: number;
  items: TransferItem[];
  vat: { rateBp: number; net: number; tax: number }[];
}

export interface AccountingDriver {
  /** Gerçek bir sürücü mü? (Ekranda dürüstçe gösterilir.) */
  readonly live: boolean;
  test(apiKey: string | null): { ok: boolean; message: string };
  send(doc: TransferDocument, apiKey: string | null): { ok: true; ref: string } | { ok: false; error: string };
}

export const fakeAccountingEnabled = () => process.env.NODE_ENV !== 'production';

class FakeDriver implements AccountingDriver {
  readonly live = false;
  test() {
    return fakeAccountingEnabled()
      ? { ok: true, message: 'Deneme sağlayıcısına bağlanıldı. Gerçek muhasebe programına veri gitmez.' }
      : { ok: false, message: FAKE_DISABLED };
  }
  send(doc: TransferDocument): { ok: true; ref: string } | { ok: false; error: string } {
    if (!fakeAccountingEnabled()) return { ok: false, error: FAKE_DISABLED };
    // Aynı belge anahtarı her zaman aynı kayıt numarasını verir (sağlayıcı tarafı tekilliği).
    return { ok: true, ref: 'DENEME-' + createHash('sha256').update(doc.key).digest('hex').slice(0, 12).toUpperCase() };
  }
}

class MissingDriver implements AccountingDriver {
  readonly live = false;
  test() { return { ok: false, message: NO_LIVE_DRIVER }; }
  send(): { ok: false; error: string } { return { ok: false, error: NO_LIVE_DRIVER }; }
}

export function accountingDriver(provider: AccountingProvider | string): AccountingDriver | null {
  if (provider === 'NONE') return null;
  if (provider === 'FAKE') return new FakeDriver();
  return new MissingDriver();
}
