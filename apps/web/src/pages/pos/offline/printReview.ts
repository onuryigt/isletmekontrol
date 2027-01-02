import { ApiError } from '../../../api/client';
import type { PosDb } from './idb';

// Gerçek ödeme kuyruğundan ayrı tutulur. Bu kayıt hiçbir zaman PAY'e dönüşmez.
export interface PrintReview {
  paymentCurrency?: string;
  external?: 'ASK' | 'CHARGED';
  // Sonucu belirsiz veya yolda olan kapatmalar. Eski true kaydı da bir denemedir.
  closingExternal?: true | number;
  lastCloseAt?: number;
  closeEpoch?: number;
  reservedHub?: boolean;
  reservedHere?: boolean;
  notifyingHub?: boolean;
  chargeNotified?: boolean;
  notifiedHubId?: string;
  returnedBy?: string;
  awaitingDeviceReport?: true;
  reportAttempt?: string;
  scope?: string;
  recovery?: { mode: 'FULL' | 'AMOUNT'; tip: number; allocated?: boolean };
  originTerminalId?: string;
  originTerminalName?: string;
  methodId?: string;
  tip?: number;
  expectedRemaining?: number;
  confirmation?: true;
  abandonBy?: string;
  opId: string;
  ticketId: string;
  terminalId: string;
  membershipId: string;
  staffName?: string;
  ticket: string;
  amount: number;
  card: boolean;
  simpleCash?: boolean;
  manualCash?: boolean;
  unsentCharge?: boolean;
  tendered?: number;
  cashShare?: { parts: number; paidParts: number; nextShare: number };
  at: string;
}

const key = (terminalId: string) => 'paymentPrintReview:' + terminalId;
const blocked = () => new ApiError(409, 'Fiş basımı sırasında yarım kalan bir ödeme var. Yeniden para almadan önce kasayı ve ödeme geçmişini kontrol edin.', 'POS_PAY_REVIEW');

// Sayfa yenilense de aynı sekmede kalır. Ödeme komutu, kart bilgisi veya yetki içermez.
const intentKey = (terminalId: string) => 'ik.pos.confirm.' + terminalId;
const review = () => new ApiError(409, 'Ödeme belirsiz. Tekrar para almayın.', 'POS_PAY_REVIEW');

export class PrintReviews {
  private readonly active = new Map<string, PrintReview>();
  private readonly listeners = new Set<(source?: 'route') => void>();
  constructor(private db: PosDb, private alias: (id: string) => string) {}

  private confirming = new Set<string>();

  private confirmations(terminalId: string): PrintReview[] {
    try {
      const rows: PrintReview[] = JSON.parse(sessionStorage.getItem(intentKey(terminalId)) ?? '[]');
      if (!Array.isArray(rows) || rows.some(r => r?.terminalId !== terminalId || r.confirmation !== true ||
        !r.ticketId || !r.opId || !r.membershipId || !Number.isSafeInteger(r.amount))) throw review();
      return rows;
    } catch { throw review(); }
  }

  clearConfirmation(terminalId: string, opId: string) {
    const rows = this.confirmations(terminalId);
    const left = rows.filter(r => r.opId !== opId);
    if (rows.length === left.length) return;
    if (left.length) sessionStorage.setItem(intentKey(terminalId), JSON.stringify(left));
    else sessionStorage.removeItem(intentKey(terminalId));
    if (!this.confirming.has(opId)) for (const listener of this.listeners) listener();
  }

  // İlk ağ veya veritabanı beklemesinden önce yaz. Yenilemede yalnız kontrol istenir.
  async confirm<T>(entry: PrintReview, run: (retain: () => void) => Promise<T>): Promise<T> {
    const { terminalId, opId } = entry;
    const rows = this.confirmations(terminalId);
    if (!terminalId || rows.some(r => this.alias(r.ticketId) === this.alias(entry.ticketId))) throw review();
    try {
      sessionStorage.setItem(intentKey(terminalId), JSON.stringify([...rows, { ...entry, confirmation: true }]));
    } catch { throw review(); }
    let retained = false;
    let durable = false;
    let reviewOnly = false;
    this.confirming.add(opId);
    try {
      // Tek yazma işlemiyle diğer sekmeleri dışla. İstek bundan önce başlayamaz.
      if (this.db.persistent) {
        await this.db.ready;
        if (!this.db.persistent) throw review();
        await this.db.updateMeta<PrintReview[]>(key(terminalId), (pending = []) => {
          if (entry.external === 'CHARGED' && (entry.reservedHub || entry.reservedHere)) {
            const previous = pending.find(r => r.opId === opId);
            const active = this.active.get(opId);
            // Diğer sekme ayırmayı kapatmış olsa da cihazda para çekilmiş
            // olabilir. İlk ayırmayı sakla, otomatik PAY ve baskı başlatma.
            if (!previous && active?.external === 'ASK' && (active.reservedHub || active.reservedHere) && active.confirmation &&
                active.terminalId === terminalId && active.ticketId === entry.ticketId &&
                active.amount === entry.amount && active.membershipId === entry.membershipId &&
                active.methodId === entry.methodId && active.expectedRemaining === entry.expectedRemaining) {
              reviewOnly = true;
              return [...pending, { ...active, external: 'CHARGED' as const, notifyingHub: true }];
            }
            if (active?.external !== 'ASK' || previous?.external !== 'ASK' || previous.reservedHere !== entry.reservedHere || previous.closingExternal || previous.abandonBy ||
                previous.ticketId !== entry.ticketId || previous.terminalId !== terminalId ||
                previous.amount !== entry.amount || previous.membershipId !== entry.membershipId ||
                previous.methodId !== entry.methodId || previous.expectedRemaining !== entry.expectedRemaining) throw review();
            pending = pending.filter(r => r !== previous);
          }
          if (pending.some(r => r.opId === opId || this.alias(r.ticketId) === this.alias(entry.ticketId))) throw review();
          return [...pending, { ...entry, confirmation: true }];
        }).catch(() => { throw review(); });
        durable = true;
        if (entry.external) this.active.delete(opId);
      }
      if (reviewOnly || ((entry.reservedHub || entry.reservedHere) && !durable)) throw review();
      return await run(() => { retained = true; });
    } catch (error) {
      if (entry.external) {
        this.active.delete(opId);
        retained = true;
      }
      throw error;
    } finally {
      // Kesinleşen ödemeyi kayıt temizliği yüzünden başarısız gösterme.
      try {
        // Baskı veya yönetici incelemesine dönüşmüş kayıt ayrı bir kararla kapanır.
        if (durable && !retained) await this.db.updateMeta<PrintReview[]>(key(terminalId), (pending = []) =>
          pending.filter(r => r.opId !== opId || !r.confirmation || !!r.abandonBy));
        if (!retained || durable) this.clearConfirmation(terminalId, opId);
      }
      catch { retained = true; }
      this.confirming.delete(opId);
      if (retained) for (const listener of this.listeners) listener();
    }
  }

  onChange(fn: (source?: 'route') => void) {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  async list(terminalId: string, includeLocalCard = false) {
    const items = await this.db.get<PrintReview[]>('meta', key(terminalId));
    const rows = (items ?? []).filter(r => (includeLocalCard && r.reservedHere) || !r.confirmation || !this.confirming.has(r.opId));
    const confirmations = this.confirmations(terminalId).filter(r =>
      ((includeLocalCard && r.reservedHere) || !this.confirming.has(r.opId)) && !rows.some(item => item.opId === r.opId));
    return [...rows, ...confirmations];
  }

  async interrupted(terminalId: string) {
    return (await this.list(terminalId)).filter(item => !this.active.has(item.opId));
  }

  inProgress(terminalId: string, ticketId: string, mine?: string) {
    for (const item of this.active.values()) {
      if (item.opId !== mine && item.terminalId === terminalId && this.alias(item.ticketId) === this.alias(ticketId)) return true;
    }
    return false;
  }

  async pendingAmount(terminalId: string, ticketId: string) {
    // Yerel nakit kendi ayırma isteğini burada sınar. Onaylanan kart ise diğer kasaları durdurmalı.
    const rows = await this.list(terminalId, true);
    return rows.find(row => this.alias(row.ticketId) === this.alias(ticketId))?.amount;
  }

  /** `mine`: bu ödemenin kendi yarım kaydı engel sayılmaz. */
  async verify(terminalId: string, ticketId: string, mine?: string) {
    const items = (await this.list(terminalId).catch(() => { throw blocked(); })).filter(item => item.opId !== mine);
    if (items.some(item => item.confirmation && this.alias(item.ticketId) === this.alias(ticketId))) throw review();
    if (this.inProgress(terminalId, ticketId, mine) || items.some(item => this.alias(item.ticketId) === this.alias(ticketId))) throw blocked();
  }

  async begin(item: PrintReview) {
    const unavailable = () => new ApiError(409, 'Ödeme güvenli biçimde saklanamadı. Fiş gönderilmedi. Para almayın.', 'POS_PAY_REVIEW');
    if (this.active.has(item.opId) || this.inProgress(item.terminalId, item.ticketId)) throw blocked();
    // Ödeme baskısı beklerken bağlantı dönebilir. İlk disk yazısından
    // önce de aynı adisyon için otomatik mutfak gönderimine izin verme.
    this.active.set(item.opId, item);
    try {
      await this.db.ready;
      if (!item.terminalId || !this.db.persistent) throw unavailable();
      await this.db.updateMeta<PrintReview[]>(key(item.terminalId), (rows = []) => {
        rows = rows.filter(r => !(r.confirmation && !r.abandonBy && this.confirming.has(item.opId) &&
          r.opId === item.opId && this.alias(r.ticketId) === this.alias(item.ticketId)));
        if (rows.some(row => row.opId === item.opId || this.alias(row.ticketId) === this.alias(item.ticketId))) throw blocked();
        return [...rows, item];
      });
    } catch (err) {
      this.active.delete(item.opId);
      throw err instanceof ApiError ? err : unavailable();
    }
  }

  async restore(item: PrintReview) {
    if (!this.db.persistent || !item.terminalId) return;
    await this.db.updateMeta<PrintReview[]>(key(item.terminalId), (rows = []) =>
      rows.some(r => r.opId === item.opId) ? rows : [...rows, { ...item, confirmation: true }]);
    this.refresh();
  }

  // Başka kasadan gelen bilgi yerel bir PAY komutu oluşturmaz.
  async noteRemoteCharge(terminalId: string, match: (r: PrintReview) => boolean) {
    let found = false;
    const rows = await this.db.updateMeta<PrintReview[]>(key(terminalId), (items = []) =>
      items.map(r => {
        if (r.terminalId !== terminalId || !r.originTerminalId || !match(r)) return r;
        found = true;
        return { ...r, external: 'CHARGED' as const, abandonBy: undefined, closingExternal: undefined };
      }));
    if (found) this.refresh();
    return found && rows.some(r => match(r) && r.external === 'CHARGED');
  }

  async chargeDelivered(item: PrintReview, notifiedHubId: string) {
    await this.db.updateMeta<PrintReview[]>(key(item.terminalId), (items = []) => items.map(r =>
      r.opId === item.opId && r.ticketId === item.ticketId && r.membershipId === item.membershipId &&
      r.methodId === item.methodId && r.amount === item.amount && r.external === 'CHARGED' && !r.originTerminalId
        ? { ...r, chargeNotified: true, notifiedHubId } : r));
  }

  async routeCharge(item: PrintReview, accepted: boolean) {
    const rows = await this.db.updateMeta<PrintReview[]>(key(item.terminalId), (items = []) =>
      items.map(r => r.opId === item.opId && r.external === 'CHARGED' && !r.abandonBy &&
        r.terminalId === item.terminalId && r.ticketId === item.ticketId && r.membershipId === item.membershipId &&
        r.amount === item.amount && r.methodId === item.methodId && r.expectedRemaining === item.expectedRemaining &&
        (!r.reservedHub || r.notifyingHub) ? { ...r, reservedHub: true, notifyingHub: !accepted } : r));
    // Bildirimin kendi durum değişikliği yeni bir ağ isteği başlatmasın.
    for (const listener of this.listeners) listener('route');
    return rows.some(r => r.opId === item.opId && r.notifyingHub);
  }

  async confirmDeviceReturn(item: PrintReview, member: string, awaitingDeviceReport = false, reportId?: string) {
    await this.db.updateMeta<PrintReview[]>(key(item.terminalId), (rows = []) => {
      const stored = rows.find(r => r.opId === item.opId);
      if (!stored || stored.external !== 'CHARGED' || stored.abandonBy || stored.closingExternal ||
          stored.membershipId !== item.membershipId || stored.originTerminalId !== item.originTerminalId ||
          (stored.membershipId !== member && !awaitingDeviceReport) ||
          stored.amount !== item.amount || stored.methodId !== item.methodId || stored.ticketId !== item.ticketId ||
          stored.terminalId !== item.terminalId || !stored.confirmation) throw review();
      return rows.map(r => r === stored ? { ...r, returnedBy: r.returnedBy ?? member,
        reportAttempt: r.returnedBy || r.awaitingDeviceReport ? undefined : reportId, ...(awaitingDeviceReport && { awaitingDeviceReport: true as const }) } : r);
    });
    this.refresh();
  }

  // Yanıtı kaybolmuş eski beyan veya diğer sekmenin sonraki kararı silinmez.
  async undoDeclinedReport(item: PrintReview, reportId: string) {
    await this.db.updateMeta<PrintReview[]>(key(item.terminalId), (rows = []) => rows.map(r => {
      if (r.opId !== item.opId || r.reportAttempt !== reportId || !r.awaitingDeviceReport) return r;
      const { reportAttempt, returnedBy, awaitingDeviceReport, ...previous } = r;
      return previous;
    }));
    this.refresh();
  }

  // Ayrı sekmeler aynı soruya farklı yanıt verebilir. Kapatma kararıyla
  // çekim onayını aynı kayıt üzerinde sırala. Ağ hatasında aynı karar yinelenebilir.
  async claimExternalClose(item: PrintReview) {
    if (!this.db.persistent || this.active.has(item.opId)) return false;
    return this.lockExternalClose(item, false);
  }

  // Açık kalmış kart penceresi, başka sekmenin kesinleştirdiği çekimi silemez.
  // Pencere açıkken hesap değişse de cihazda alınan para ilk işlemle izlenir.
  async retainCharge(terminalId: string, opId: string) {
    const item = this.active.get(opId);
    if ((!item?.reservedHub && !item?.reservedHere) || item.external !== 'ASK' || item.terminalId !== terminalId) throw review();
    await this.db.updateMeta<PrintReview[]>(key(terminalId), (rows = []) => {
      const stored = rows.find(r => r.opId === opId);
      if (!stored && item.confirmation) return [...rows, { ...item, external: 'CHARGED' as const, notifyingHub: true, unsentCharge: true }];
      if (!stored || stored.external !== 'ASK' || stored.abandonBy || stored.closingExternal || (!stored.reservedHub && !stored.reservedHere) ||
          stored.membershipId !== item.membershipId || stored.ticketId !== item.ticketId ||
          stored.amount !== item.amount || stored.methodId !== item.methodId || stored.closeEpoch !== item.closeEpoch) throw review();
      return rows.map(r => r === stored ? { ...r, external: 'CHARGED' as const, notifyingHub: true, unsentCharge: true } : r);
    });
    this.finish(opId);
  }

  /** Yalnız onay sırasında ana kasaya ulaşılamadıysa, sunucuya PAY gitmeden önce. */
  async markUnsentCharge(terminalId: string, opId: string) {
    if (!this.confirming.has(opId)) return;
    await this.db.updateMeta<PrintReview[]>(key(terminalId), (rows = []) => rows.map(row =>
      row.opId === opId && row.terminalId === terminalId && row.external === 'CHARGED' &&
      row.confirmation && row.reservedHub && !row.originTerminalId && !row.abandonBy &&
      !row.returnedBy && !row.closingExternal ? { ...row, unsentCharge: true } : row));
  }

  async claimExternalCancel(terminalId: string, opId: string) {
    const item = this.active.get(opId);
    if (!this.db.persistent || item?.external !== 'ASK' || (!item.reservedHub && !item.reservedHere) || item.terminalId !== terminalId) return false;
    return this.lockExternalClose(item, true);
  }

  private async lockExternalClose(item: PrintReview, cancel: boolean) {
    const matches = (r: PrintReview) => r.opId === item.opId && r.external === 'ASK' && !r.returnedBy &&
      r.ticketId === item.ticketId && r.terminalId === item.terminalId && r.membershipId === item.membershipId &&
      r.amount === item.amount && r.methodId === item.methodId && r.expectedRemaining === item.expectedRemaining;
    let claimed = false;
    await this.db.updateMeta<PrintReview[]>(key(item.terminalId), (items = []) => {
      const saved = items.find(matches);
      if (!saved || item.closeEpoch !== saved.closeEpoch || item.abandonBy !== saved.abandonBy || (cancel && (saved.abandonBy || saved.closingExternal || (!saved.reservedHub && !saved.reservedHere)))) return items;
      claimed = true;
      return items.map(r => r === saved ? { ...r, lastCloseAt: Date.now(), closingExternal: Number(r.closingExternal ?? 0) + 1 } : r);
    });
    // Çevrimdışı kararı zaten arka planda izliyoruz. Yeni bildirim sorguyu yeniden başlatır.
    if (!cancel && !item.abandonBy && !item.closingExternal) this.refresh();
    return claimed;
  }

  // Bir başka sekmenin açık veya eski isteği çekim kararını değiştiremesin.
  async sealLocalRejection(item: PrintReview) {
    let sealed = false;
    await this.db.updateMeta<PrintReview[]>(key(item.terminalId), (rows = []) => rows.map(r => {
      if (r.opId !== item.opId || r.terminalId !== item.terminalId || r.membershipId !== item.membershipId ||
          r.external !== 'ASK' || !r.confirmation || r.originTerminalId || r.returnedBy || r.abandonBy ||
          r.methodId !== item.methodId || r.amount !== item.amount || r.expectedRemaining !== item.expectedRemaining ||
          r.reservedHub !== item.reservedHub || r.ticketId !== item.ticketId || r.closeEpoch !== item.closeEpoch ||
          r.closingExternal !== 1) return r;
      sealed = true;
      return { ...r, closeEpoch: (r.closeEpoch ?? 0) + 1 };
    }));
    return sealed;
  }

  // Yalnız bu çağrıyı düş. Başka sekmedeki istek veya yanıtı kayıp önceki
  // kapatma varken kesin ret kartın tekrar kaydedilmesine izin vermemeli.
  async undoExternalClose(item: PrintReview, rejected = false) {
    await this.db.updateMeta<PrintReview[]>(key(item.terminalId), (rows = []) =>
      rows.map(r => {
        if (r.opId !== item.opId || r.ticketId !== item.ticketId || r.external !== 'ASK' || !r.closingExternal || r.closeEpoch !== item.closeEpoch) return r;
        const left = Number(r.closingExternal) - 1;
        // Sunucu reddettiyse aynı kararı arka planda tekrar göndermeyelim.
        // Önceki yanıtsız deneme varsa çekim kilidi ayrıca korunur.
        const clear = rejected && item.abandonBy && item.abandonBy === r.abandonBy;
        return { ...r, closingExternal: left || undefined, ...(clear ? { abandonBy: undefined } : {}) };
      }));
    if (rejected || !item.abandonBy) this.refresh();
  }

  // Sunucunun olumsuz yanıtı yalnız sorgudan önce yeterince beklemiş,
  // o sırada değişmemiş kapatma için geçerli. Ödeme inceleme kaydı silinmez.
  async reopenExternalReview(item: PrintReview, cutoff: number) {
    let reopened = false;
    await this.db.updateMeta<PrintReview[]>(key(item.terminalId), (rows = []) =>
      rows.map(r => {
        if (r.opId !== item.opId || r.ticketId !== item.ticketId || r.membershipId !== item.membershipId ||
            r.external !== 'ASK' || !r.closingExternal || r.closeEpoch !== item.closeEpoch ||
            r.lastCloseAt !== item.lastCloseAt || r.lastCloseAt === undefined || !(r.lastCloseAt <= cutoff)) return r;
        reopened = true;
        return { ...r, closingExternal: undefined, lastCloseAt: undefined, abandonBy: undefined,
          closeEpoch: (r.closeEpoch ?? 0) + 1 };
      }));
    if (reopened) this.refresh();
    return reopened;
  }

  async rejectDeferredClose(item: PrintReview) {
    if (!item.abandonBy || item.external) return;
    await this.db.updateMeta<PrintReview[]>(key(item.terminalId), (rows = []) =>
      rows.map(r => !r.external && r.opId === item.opId && r.ticketId === item.ticketId &&
        r.abandonBy === item.abandonBy && r.membershipId === item.membershipId && r.amount === item.amount
        ? { ...r, abandonBy: undefined } : r));
    this.refresh();
  }

  // Sunucu kapatması harici kartın çekilmediğini kanıtlamaz. Son karar
  // sorgu sırasında değişebilir. Silinmeden önce aynı kayıtta onayı durdur.
  async guardAbandoned(item: PrintReview) {
    let result: 'unknown' | 'charged' | 'clear' = 'unknown';
    await this.db.updateMeta<PrintReview[]>(key(item.terminalId), (rows = []) => {
      const saved = rows.find(r => r.opId === item.opId);
      if (!saved || saved.ticketId !== item.ticketId || saved.terminalId !== item.terminalId ||
          saved.membershipId !== item.membershipId || saved.amount !== item.amount ||
          saved.methodId !== item.methodId || saved.external !== item.external ||
          saved.reservedHub !== item.reservedHub) return rows;
      if (saved.external === 'CHARGED') {
        result = saved.returnedBy ? 'clear' : 'charged';
        return rows;
      }
      result = 'clear';
      return rows.map(r => r === saved ? { ...r, closingExternal: true as const,
        lastCloseAt: undefined, closeEpoch: (r.closeEpoch ?? 0) + 1 } : r);
    });
    return result as 'unknown' | 'charged' | 'clear';
  }

  async markCharged(item: PrintReview, requireCharged = false, submitting = false) {
    await this.db.updateMeta<PrintReview[]>(key(item.terminalId), (rows = []) => {
      const saved = rows.find(r => r.opId === item.opId);
      if (!saved || !saved.external || (submitting && item.unsentCharge && !saved.unsentCharge) || (requireCharged && saved.external !== 'CHARGED') || saved.closingExternal || saved.returnedBy || saved.abandonBy || saved.scope !== item.scope || saved.originTerminalId !== item.originTerminalId ||
          saved.membershipId !== item.membershipId || saved.ticketId !== item.ticketId ||
          saved.methodId !== item.methodId || saved.amount !== item.amount ||
          saved.expectedRemaining !== item.expectedRemaining || saved.recovery?.mode !== item.recovery?.mode ||
          saved.recovery?.allocated !== item.recovery?.allocated || saved.recovery?.tip !== item.recovery?.tip) throw review();
      return rows.map(row => row === saved ? { ...row, external: 'CHARGED' as const, ...(submitting && { unsentCharge: undefined }) } : row);
    });
    this.refresh();
  }

  async deferAbandon(item: PrintReview, member: string) {
    if (!this.db.persistent || this.active.has(item.opId)) throw blocked();
    await this.db.updateMeta<PrintReview[]>(key(item.terminalId), (rows = []) => {
      const existing = rows.find(r => r.opId === item.opId);
      if (item.originTerminalId || existing?.originTerminalId || existing?.external === 'CHARGED') throw blocked();
      if (!existing && !this.confirmations(item.terminalId).some(r => r.opId === item.opId)) throw blocked();
      return [...rows.filter(r => r.opId !== item.opId), { ...(existing ?? item), abandonBy: member }];
    });
    for (const listener of this.listeners) listener();
  }

  async remove(terminalId: string, opId: string, reviewed?: PrintReview) {
    this.clearConfirmation(terminalId, opId);
    await this.db.updateMeta<PrintReview[]>(key(terminalId), (rows = []) => {
      if (reviewed && rows.some(r => r.opId === opId && r.external === 'CHARGED' &&
          reviewed.external !== 'CHARGED')) throw review();
      return rows.filter(row => row.opId !== opId);
    });
  }

  refresh() { for (const listener of this.listeners) listener(); }

  finish(opId: string) {
    if (this.active.delete(opId)) for (const listener of this.listeners) listener();
  }
}
