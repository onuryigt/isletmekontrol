/**
 * e-Belge entegratörü için sağlayıcıdan bağımsız arayüz (55. aşama).
 *
 * Uygulama yalnızca `EInvoiceProvider` arayüzünü bilir; sunucuda hangi
 * sürücülerin kullanılabileceğini `EINVOICE_DRIVER` seçer (virgülle birden
 * fazlası verilebilir):
 *  - `none` : entegratör yok (varsayılan). Gelen e-Fatura yalnızca UBL-TR
 *             XML dosyası yüklenerek alınır.
 *  - `fake` : yalnızca testler ve geliştirme: bellekteki örnek faturaları
 *             "gelen kutusu" gibi verir, ağa çıkmaz.
 *
 * Gerçek bir entegratör (özel entegratör firmasının web servisi) eklemek
 * için `EInvoiceProvider` uygulayan bir sınıf yazılıp `einvoiceProvidersFromEnv`
 * içine bağlanır; ayrıntı docs/e-belge-entegrator.md. Bu depoda gerçek bir
 * entegratör istemcisi yoktur.
 */
export interface EInvoiceCredentials {
  username: string | null;
  /** Şifresi çözülmüş parola ya da API anahtarı. Yalnızca sürücüye verilir, hiçbir yere yazılmaz. */
  secret: string | null;
  /** İşletmenin VKN'si (varsa). */
  taxId: string | null;
}

export interface IncomingDocument {
  /** ETTN. */
  uuid: string;
  /** UBL-TR XML. */
  xml: string;
}

/** Ticari faturaya verilen uygulama yanıtı (GİB "KABUL" / "RED"). */
export type EInvoiceDecision = 'ACCEPT' | 'REJECT';

export interface EInvoiceResponseReceipt {
  /** Entegratörün yanıt belgesine verdiği kimlik (varsa). */
  reference: string | null;
}

export interface EInvoiceProvider {
  readonly key: string;
  readonly label: string;
  /** Bağlantıyı dener. Başarısızsa kullanıcıya gösterilecek açık bir neden döner. */
  testConnection(creds: EInvoiceCredentials): Promise<{ ok: boolean; message: string }>;
  /** `since` sonrasında gelen e-Faturalar (en çok `limit` belge). */
  listIncoming(creds: EInvoiceCredentials, since: Date | null, limit: number): Promise<IncomingDocument[]>;
  /**
   * Gelen ticari e-faturaya kabul ya da ret yanıtı gönderir. `note` ret
   * gerekçesidir (kabulde boş olabilir). Başarısızsa `EInvoiceProviderError`.
   */
  respondIncoming(creds: EInvoiceCredentials, uuid: string, decision: EInvoiceDecision, note: string | null): Promise<EInvoiceResponseReceipt>;
  /**
   * Yanıt henüz entegratörün kuyruğunda bekliyorsa (GİB'e ulaşmadıysa) geri
   * çeker. GİB'e ulaşan kabul ya da ret geri alınamaz; bunu desteklemeyen
   * entegratör yöntemi hiç tanımlamaz.
   */
  withdrawResponse?(creds: EInvoiceCredentials, uuid: string): Promise<void>;
}

export const EINVOICE_PROVIDERS = Symbol('EINVOICE_PROVIDERS');

/** Sürücü hatası: mesaj kullanıcıya gösterilir (gizli bilgi içermez). */
export class EInvoiceProviderError extends Error {}

/** Test sürücüsü: bellekteki örnek belgeleri verir. Doğru parola "dogru-parola". */
export class FakeEInvoiceProvider implements EInvoiceProvider {
  readonly key = 'FAKE';
  readonly label = 'Deneme entegratörü (test)';
  /** Testler buraya belge ekler. */
  readonly inbox: IncomingDocument[] = [];
  /** Doluysa bütün çağrılar bu hatayla düşer (ulaşılamayan entegratör denemesi). */
  failWith: string | null = null;

  async testConnection(creds: EInvoiceCredentials) {
    if (this.failWith) return { ok: false, message: this.failWith };
    if (!creds.username || !creds.secret) return { ok: false, message: 'Kullanıcı adı ve parola girilmeli.' };
    if (creds.secret !== 'dogru-parola') return { ok: false, message: 'Entegratör kullanıcı adını ya da parolayı kabul etmedi.' };
    return { ok: true, message: 'Bağlantı kuruldu.' };
  }

  async listIncoming(creds: EInvoiceCredentials, _since: Date | null, limit: number) {
    const test = await this.testConnection(creds);
    if (!test.ok) throw new EInvoiceProviderError(test.message);
    return this.inbox.slice(0, limit);
  }

  /**
   * Gönderilen yanıtlar (ETTN küçük harfle). `QUEUED`: entegratörün
   * kuyruğunda, geri çekilebilir; `DELIVERED`: GİB'e ulaştı, geri alınamaz.
   * Testler `deliver` ile kuyruğu boşaltır.
   */
  readonly responses = new Map<string, { decision: EInvoiceDecision; note: string | null; state: 'QUEUED' | 'DELIVERED'; reference: string }>();
  private seq = 0;

  async respondIncoming(creds: EInvoiceCredentials, uuid: string, decision: EInvoiceDecision, note: string | null): Promise<EInvoiceResponseReceipt> {
    const test = await this.testConnection(creds);
    if (!test.ok) throw new EInvoiceProviderError(test.message);
    const key = uuid.toLowerCase();
    if (!this.inbox.some((d) => d.uuid.toLowerCase() === key)) throw new EInvoiceProviderError('Entegratörde bu ETTN ile gelen bir e-Fatura yok.');
    if (this.responses.has(key)) throw new EInvoiceProviderError('Bu e-Faturaya entegratörde zaten yanıt verilmiş.');
    if (decision === 'REJECT' && !note?.trim()) throw new EInvoiceProviderError('Ret yanıtında gerekçe zorunludur.');
    this.seq += 1;
    const reference = `FAKE-YANIT-${String(this.seq).padStart(6, '0')}`;
    this.responses.set(key, { decision, note: note?.trim() || null, state: 'QUEUED', reference });
    return { reference };
  }

  async withdrawResponse(creds: EInvoiceCredentials, uuid: string): Promise<void> {
    const test = await this.testConnection(creds);
    if (!test.ok) throw new EInvoiceProviderError(test.message);
    const r = this.responses.get(uuid.toLowerCase());
    if (!r) throw new EInvoiceProviderError('Entegratörde bu e-Faturaya ait bekleyen bir yanıt yok.');
    if (r.state === 'DELIVERED') throw new EInvoiceProviderError('Yanıt GİB\'e ulaştı; ulaşan kabul ya da ret geri alınamaz.');
    this.responses.delete(uuid.toLowerCase());
  }

  /** Test yardımcısı: kuyruktaki yanıtları GİB'e ulaşmış sayar. */
  deliver(uuid?: string) {
    for (const [k, r] of this.responses) if (!uuid || k === uuid.toLowerCase()) r.state = 'DELIVERED';
  }
}

export function einvoiceProvidersFromEnv(env: NodeJS.ProcessEnv = process.env): EInvoiceProvider[] {
  const drivers = (env.EINVOICE_DRIVER ?? 'none')
    .split(',')
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
  const out: EInvoiceProvider[] = [];
  for (const d of drivers) {
    if (d === 'none') continue;
    if (d === 'fake') out.push(new FakeEInvoiceProvider());
    else throw new Error(`EINVOICE_DRIVER tanınmadı: ${d} (none ya da fake).`);
  }
  return out;
}
