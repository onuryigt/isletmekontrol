/**
 * Adisyon komut kuyruğu (çerçeveden bağımsız, test edilebilir).
 *
 * - Komutlar adisyon başına SIRAYLA gider; her biri bir öncekinin sunucudan
 *   dönen sürümüyle (`version`) gönderilir.
 * - Her komutun `clientOpId`'si kuyruğa girerken bir kez üretilir. Ağ hatası
 *   ya da geçici sunucu hatasında AYNI kimlikle yeniden denenir; sunucu
 *   tekrarı tek uygular.
 * - 409'da (TICKET_VERSION / TICKET_CLOSED) gövdedeki güncel adisyon alınır
 *   ve hata çağırana iletilir; komut kendiliğinden yeniden uygulanmaz.
 * - Adisyon yoksa ilk komuttan önce açılır (POST /pos/tickets).
 */
import { restored } from './payment/restoreResult';
import type { Ticket, TicketCommand, TicketResult } from '../../lib/pos';
import { type CommandBody, conflictTicket, isRetryable, newOpId } from './posApi';

export interface CommandQueueOptions {
  open(clientOpId: string, customerName?: string): Promise<TicketResult>;
  send(ticketId: string, body: CommandBody): Promise<TicketResult>;
  /** Sunucudan gelen her güncel adisyon (başarı ya da çatışma). */
  onTicket?(ticket: Ticket): void;
  /** POS-4b: başarılı komutun yanıtının tamamı (ör. ADD_ITEM `campaignChoices`). */
  onResult?(cmd: TicketCommand, result: TicketResult): void;
  /** Yeniden deneme bekleme süreleri (ms); uzunluğu deneme sayısıdır. */
  retryDelays?: number[];
  sleep?(ms: number): Promise<void>;
  newId?(): string;
}

export const DEFAULT_RETRY_DELAYS = [400, 1200, 3000];

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// Yalnızca isim verilmişse ayrıca SET_INFO göndermek, kesintide isimsiz adisyon bırakabilir.
export function openingName(cmd: TicketCommand) {
  return cmd.type === 'SET_INFO' && cmd.guestCount === undefined && cmd.guests === undefined &&
    cmd.typeName === undefined && cmd.boardingPass === undefined ? cmd.customerName?.trim() || undefined : undefined;
}

const recoveredNameWarning = 'Önceki isimli adisyon geri yüklendi. İşlem eklenmedi. Adisyonu kontrol edin.';

export class CommandQueue {
  private recoveryVersion = 0;
  private current: Ticket | null;
  private tail: Promise<unknown> = Promise.resolve();
  private waiting = 0;
  /** Açılış isteğinin kimliği: başarısız olursa sonraki denemede aynısı kullanılır. */
  private opening: { id: string; name?: string } | null = null;

  constructor(
    ticket: Ticket | null,
    private readonly opts: CommandQueueOptions,
  ) {
    this.current = ticket;
  }

  get ticket(): Ticket | null {
    return this.current;
  }

  /** Kuyrukta bekleyen ya da gönderilmekte olan komut sayısı. */
  get pending(): number {
    return this.waiting;
  }

  /** Dışarıdan gelen güncel hal (ör. yeniden yükleme); yalnız daha yeni sürüm alınır. */
  adopt(ticket: Ticket) {
    if (this.current && ticket.id !== this.current.id) return;
    if (!this.current || ticket.version >= this.current.version) {
      this.current = ticket;
      this.opts.onTicket?.(ticket);
    }
  }

  /** Komutu kuyruğa ekler; sunucunun uyguladığı adisyonla çözülür. */
  run(cmd: TicketCommand, clientOpId: string = (this.opts.newId ?? newOpId)(), beforeSend?: (ticket: Ticket) => void): Promise<Ticket> {
    this.waiting++;
    const version = this.recoveryVersion;
    const job = this.tail.then(() => {
      // Geri yüklenen hesap görülmeden peş peşe girilmiş dokunuşları da durdur.
      if (version !== this.recoveryVersion) throw new Error(recoveredNameWarning);
      return this.execute(cmd, clientOpId, beforeSend);
    });
    this.tail = job.catch(() => undefined);
    return job.finally(() => {
      this.waiting--;
    });
  }

  private async withRetry<T>(fn: () => Promise<T>): Promise<T> {
    const delays = this.opts.retryDelays ?? DEFAULT_RETRY_DELAYS;
    const sleep = this.opts.sleep ?? defaultSleep;
    for (let attempt = 0; ; attempt++) {
      try {
        return await fn();
      } catch (err) {
        if (attempt < delays.length && isRetryable(err)) {
          await sleep(delays[attempt]);
          continue;
        }
        throw err;
      }
    }
  }

  private async execute(cmd: TicketCommand, clientOpId: string, beforeSend?: (ticket: Ticket) => void): Promise<Ticket> {
    if (!this.current && cmd.type === 'PAYMENT_RESTORE') throw new Error('Adisyon açık değil.');
    if (!this.current) {
      const name = openingName(cmd);
      // Yanıt kaybında aynı kimlikle ilk isteğin içeriğini de koru.
      const opening = (this.opening ??= { id: (this.opts.newId ?? newOpId)(), name });
      const opened = await this.withRetry(() => opening.name
        ? this.opts.open(opening.id, opening.name) : this.opts.open(opening.id));
      this.opening = null;
      this.current = opened.ticket;
      this.opts.onTicket?.(opened.ticket);
      if (opening.name && opening.name !== name) {
        this.recoveryVersion++;
        throw new Error(recoveredNameWarning);
      }
      if (name && opened.ticket.customerName === name) {
        beforeSend?.(opened.ticket);
        return opened.ticket;
      }
    }
    const ticket = this.current;
    // Önceki komutlar bitince kontrol et. Yanıt kaybında aynı işlem kimliğiyle yeniden deneme korunur.
    beforeSend?.(ticket);
    const body: CommandBody = { ...cmd, clientOpId, version: ticket.version };
    try {
      let retry = false;
      const res = await this.withRetry(() => {
        if (retry && cmd.type === 'PAYMENT_RESTORE') beforeSend?.(this.current ?? ticket);
        retry = true;
        return this.opts.send(ticket.id, body);
      });
      if (cmd.type === 'PAYMENT_RESTORE') {
        const payment = ticket.payments.find(p => p.id === cmd.paymentId);
        if (!payment || !restored(ticket, payment, res.ticket) || this.current.version > res.ticket.version) throw new Error('Ödeme kaydı doğrulanamadı.');
      }
      this.current = res.ticket;
      this.opts.onTicket?.(res.ticket);
      this.opts.onResult?.(cmd, res);
      return res.ticket;
    } catch (err) {
      const fresh = conflictTicket(err);
      if (fresh && fresh.id === ticket.id && fresh.version >= this.current.version) {
        this.current = fresh;
        this.opts.onTicket?.(fresh);
      }
      throw err;
    }
  }
}
