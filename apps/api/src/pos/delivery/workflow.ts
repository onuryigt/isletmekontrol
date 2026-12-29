import { BadRequestException } from '@nestjs/common';
import { formatHm, localClock, parseHm, zonedInstant } from '../../common/clock';
import { lastCourierReceipt } from './courier';
import type { PosDelivery } from '@prisma/client';
import { CARRIERS } from './delivery.dto';

export const LABELS: Record<string, string> = {
  GETIR: 'Getir', YEMEKSEPETI: 'Yemeksepeti', DELIVERY_HERO: 'Delivery Hero', TRENDYOL: 'Trendyol Yemek',
  MIGROS: 'Migros Yemek', FUUDY: 'Fuudy', MOBILE: 'Mobil uygulama', DELIVERY: 'Paket', TAKEAWAY: 'Gel-al',
  DINE_IN: 'Salon', QR_ORDER: 'QR_ORDER', HESAP_KURYE: 'Hesap Kurye', MAXIJETT: 'MaxiJett',
};
export const GROUPS: Record<string, string> = {
  PENDING: 'PENDING', ACCEPTED: 'PREPARING', READY: 'PREPARING', CALLED: 'PREPARING',
  HANDOVER: 'ROAD', ARRIVED: 'ROAD', DELIVERED: 'DONE', FAILED: 'CANCELLED', REJECTED: 'CANCELLED', CANCELLED: 'CANCELLED',
};
export const transitions: Record<string, string> = {
  approve: 'ACCEPTED', prepared: 'READY', call: 'CALLED', handover: 'HANDOVER', arrive: 'ARRIVED',
  deliver: 'DELIVERED', fail: 'FAILED', reject: 'REJECTED', cancel: 'CANCELLED',
};
type State = { timeline?: PosDelivery['timeline']; status: string; channel: string; courier: string; kitchenAt: Date | null; shiftId: string | null };
export function nextActions(d: State, assign = true): string[] {
  if (d.status === 'PENDING') return ['approve', 'reject'];
  if (['DONE', 'CANCELLED'].includes(GROUPS[d.status])) return [];
  const actions: string[] = [];
  if (d.status === 'ACCEPTED' && d.kitchenAt) actions.push('prepared');
  if (d.status === 'READY') {
    if (carrier(d.courier) && d.timeline && lastCourierReceipt(d.timeline)?.status === 'PENDING') return ['call'];
    if (d.courier === 'PICKUP') actions.push('deliver');
    else if (d.courier === 'PLATFORM' || (!assign && d.courier === 'OWN')) actions.push('handover');
    else actions.push('call');
  }
  if (d.status === 'CALLED') actions.push('handover');
  if (d.status === 'HANDOVER') actions.push('arrive', 'deliver', 'fail');
  if (d.status === 'ARRIVED') actions.push('deliver', 'fail');
  if (d.channel !== 'MOBILE' && GROUPS[d.status] === 'PREPARING') actions.push('cancel');
  return actions;
}

export function preparation(minutes: number | undefined, courier: string, required: boolean, fallback: number) {
  const m = minutes ?? (required ? 0 : fallback);
  if (courier === 'MAXIJETT' ? m < 5 || m > 60 : ![10, 15, 20, 30].includes(m)) throw new BadRequestException('Hazırlama süresini seçin.');
  return m;
}
export function promisedAt(value: string | undefined, tz: string, now: Date) {
  if (!value) return null;
  const [day, hm] = value.split('T');
  const m = parseHm(hm);
  if (m === null || !Number.isFinite(Date.parse(day + 'T00:00:00Z'))) throw new BadRequestException('Teslim saati geçersiz.');
  const at = zonedInstant(day, m, tz);
  const clock = localClock(at, tz);
  if (at <= now || clock.day !== day || formatHm(clock.minute) !== hm) throw new BadRequestException('Şube saatine göre ileri bir tarih seçin.');
  return at;
}
/** Older approved orders have no provenance. Do not infer a promise from the time alone. */
export function deliveryTimeSource(d: Pick<PosDelivery, 'promisedAt' | 'acceptedAt' | 'timeline'>) {
  if (!d.promisedAt) return null;
  if (!d.acceptedAt) return 'CHOSEN';
  if (Array.isArray(d.timeline)) {
    for (const step of d.timeline) {
      if (step && typeof step === 'object' && !Array.isArray(step) && step.action === 'approve') {
        if (step.timeSource === 'CHOSEN' || step.timeSource === 'ESTIMATED') return step.timeSource;
      }
    }
  }
  return 'UNKNOWN';
}

export function timing(d: { createdAt: Date; promisedAt: Date | null; status: string; acceptedAt: Date | null; kitchenDue: Date | null }, now: Date, threshold: number) {
  const group = GROUPS[d.status];
  const scheduled = !!d.promisedAt && (d.kitchenDue ?? d.promisedAt) > now && !['DONE', 'CANCELLED'].includes(group);
  const age = Math.max(0, Math.floor((+now - Number(d.createdAt)) / 60000));
  const late = !!d.promisedAt && now > d.promisedAt && !['DONE', 'CANCELLED'].includes(group);
  return { group, scheduled, age, late, urgent: group === 'PENDING' && !scheduled && age >= threshold };
}
/** Hazır paketin işletmenin kendi kuryesini beklediği dakika. Kurye beklemiyorsa `null`. */
export function courierWait(d: Pick<State, 'status' | 'courier' | 'shiftId' | 'timeline'>, now: Date): number | null {
  if (d.status !== 'READY' || d.courier !== 'OWN' || d.shiftId || !Array.isArray(d.timeline)) return null;
  const ready = [...d.timeline].reverse().find(step => !!step && typeof step === 'object' && !Array.isArray(step) && step.action === 'prepared') as { at?: string } | undefined;
  return ready?.at ? Math.max(0, Math.floor((+now - Date.parse(ready.at)) / 60000)) : null;
}
export function kitchenTime(promised: Date | null, minutes: number, now: Date) {
  return new Date(Math.max(+now, Number(promised) - minutes * 60000));
}
export const carrier = (courier: string) => CARRIERS.includes(courier);
