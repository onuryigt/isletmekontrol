import { HttpException, Injectable } from '@nestjs/common';
import type { PosFiscalDevice } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { allocate, vatOf } from '../money';
import { tmsg } from '../../i18n/msg';

export const commands = ['PAIR', 'SEND', 'CHECK', 'CANCEL', 'VOID', 'PRINT', 'CLOSE', 'REFUND', 'X', 'Z', 'LAST'] as const;
export type Command = typeof commands[number];
export const errors = {
  OFFLINE: 'Cihaz bağlı değil. Bağlantıyı sınayıp yeniden deneyin.',
  PAPER: 'Kâğıt bitti. Ruloyu değiştirip yeniden deneyin.',
  UNSUPPORTED: 'Köprü bu cihazı desteklemiyor. ÖKC yeteneğini denetleyin.',
  TSM: 'TSM kodunu kaydedip bağlantıyı sınayın.',
  DRIVER: 'Deneme sürücüsü devre dışı.',
};
export function fail(status: number, code: string, message: string): never {
  throw new HttpException({ statusCode: status, code, message }, status);
}
export const unavailable = (reason: keyof typeof errors) => fail(503, 'FISCAL_UNAVAILABLE', errors[reason]);
export type FiscalLine = { id: string; name: string; amount: number; rateBp: number; department: number; tax: number };
export type Tender = { id: string; kind: string; source: string; amount: number; method: string | null };
export const sum = (rows: { amount: number }[]) => rows.reduce((s, r) => s + r.amount, 0);

/** Kısmi fişlerin toplamında hem tutar hem vergi korunur. */
export function portion(lines: FiscalLine[], issued: FiscalLine[], amount: number): FiscalLine[] {
  const left = lines.map(l => {
    const used = issued.filter(x => x.id === l.id);
    return { ...l, amount: l.amount - sum(used), tax: l.tax - used.reduce((s, x) => s + x.tax, 0) };
  });
  if (amount < 0 || amount > sum(left) || left.some(l => l.amount < 0)) fail(409, 'FISCAL_TOTAL', tmsg('Ödeme kalan fiş tutarına uymuyor.'));
  const parts = allocate(amount, left.map(l => l.amount));
  return left.map((l, i) => ({ ...l, amount: parts[i],
    tax: Math.max(l.tax - (l.amount - parts[i]), Math.min(l.tax, vatOf(parts[i], l.rateBp))) }));
}

export function reconcile(docs: { amount: number; kind: string }[], expected: number) {
  const amount = docs.reduce((s, d) => s + (d.kind === 'REFUND' ? -d.amount : d.amount), 0);
  return { amount, expected, difference: amount - expected };
}

export interface FiscalDevice {
  capabilities: readonly Command[];
  openReceipt(): void;
  addLine(line: FiscalLine): void;
  pay(payment: Tender): void;
  close(): string;
  cancel(number: string): boolean;
  zReport(total: number): { number: string; total: number };
}

export function fiscalEnabled() {
  return process.env.NODE_ENV !== 'production' && (process.env.FISCAL_DRIVER ?? 'fake') === 'fake';
}

export function fiscalDriver(): FiscalDevice {
  if (!fiscalEnabled()) return unavailable('DRIVER');
  return new MemoryFiscal();
}

/** Bellek oturumu tek komut içindir. Kalıcı sonuç ve tekillik işlemdeki belge satırında. */
export class MemoryFiscal implements FiscalDevice {
  readonly capabilities = commands;
  readonly lines: FiscalLine[] = [];
  readonly payments: Tender[] = [];
  openReceipt() { this.lines.length = this.payments.length = 0; }
  addLine(l: FiscalLine) { this.lines.push(l); }
  pay(p: Tender) { this.payments.push(p); }
  close() {
    if (!this.lines.length || sum(this.lines) !== sum(this.payments)) fail(409, 'FISCAL_TOTAL', tmsg('Fiş ve ödeme toplamları eşleşmiyor.'));
    return 'F-' + randomUUID().slice(0, 13);
  }
  cancel(number: string) { return !!number; }
  zReport(total: number) { return { number: 'Z-' + randomUUID().slice(0, 13), total }; }
}

export type Buyer = { taxId: string; name: string; city?: string; office?: string };
export type Outgoing = { key: string; kind: string; amount: number; buyer?: Buyer; provider: string; detail: unknown };
export interface OutgoingEDocument {
  taxpayer(taxId: string): boolean;
  issue(input: Outgoing): { number: string; ettn: string | null } | null;
  transfer(input: Outgoing): boolean;
}

@Injectable()
export class MemoryOutgoing implements OutgoingEDocument {
  // Yalnız deneme verisi. Gerçek mükellefiyet sorgusu yapılmaz.
  taxpayer(taxId: string) { return taxId.length === 10; }
  private enabled() {
    return process.env.NODE_ENV !== 'production' && (process.env.EINVOICE_DRIVER ?? 'fake').split(',').some(x => x.trim() === 'fake');
  }
  issue(input: Outgoing) {
    if (!this.enabled() || !['NONE', 'FAKE'].includes(input.provider)) return null;
    return { number: 'D-' + randomUUID().slice(0, 13), ettn: randomUUID() };
  }
  transfer(input: Outgoing) { return this.enabled() && ['PARASUT', 'WEFACT', 'WEGS'].includes(input.provider); }
}

export function health(d: Pick<PosFiscalDevice, 'lastSeenAt' | 'error'> & { protocol?: string }, now = Date.now()) {
  // Bulut bağlantılı cihaz bizi yoklar; yoklama aralığı doğrulanmadı, iki dakika pay bırakılır.
  // Yerel GMP3 cihazının durumunu kasa en geç 15 sn'de bir bildirir; bir dakika pay bırakılır.
  const window = d.protocol === 'CLOUD_LINK' ? 120_000 : d.protocol === 'GMP3_LOCAL' ? 60_000 : 6000;
  return !d.error && !!d.lastSeenAt && now - d.lastSeenAt.getTime() < window;
}
