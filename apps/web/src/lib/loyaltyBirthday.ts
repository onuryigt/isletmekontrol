/**
 * k4-sadakat: sadakat üyesine doğum günü kutlaması (yanıt tipleri ve sorgular).
 * Uçlar LOYALTY_MANAGE ister; modül kapalıysa 403 MODULE_DISABLED.
 */
import { tx } from '../i18n';
import { financeQs } from './finance';
import { useAccountQuery } from './queries';

export type BirthdayBlock = 'NO_CONSENT' | 'NO_PHONE' | 'OPTED_OUT' | 'ARCHIVED' | 'FROZEN';
export type Gender = 'FEMALE' | 'MALE' | 'OTHER';
export type BirthdaySendStatus = 'PENDING' | 'SENT' | 'FAILED';

export interface BirthdaySend {
  id: string;
  memberId: string;
  year: number;
  trigger: 'AUTO' | 'MANUAL';
  channel: 'SMS';
  status: BirthdaySendStatus;
  error: string | null;
  bonusPoints: number;
  giftName: string | null;
  giftCode: string | null;
  attempts: number;
  sentByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface BirthdaySettings {
  businessId: string;
  programSaved: boolean;
  programActive: boolean;
  programType: 'STAMP' | 'POINTS' | 'DISCOUNT' | null;
  enabled: boolean;
  bonus: number;
  giftProductId: string | null;
  message: string | null;
  defaultMessage: string;
  smsEnabled: boolean;
  giftProducts: { id: string; name: string }[];
  recent: (BirthdaySend & { memberName: string })[];
}

export interface MemberBirthday {
  memberId: string;
  birthMonth: number | null;
  birthDay: number | null;
  /** İsteğe bağlı kişisel alanlar; eski sunucuda yok. */
  birthYear?: number | null;
  gender?: Gender | null;
  contactConsentAt: string | null;
  /** k5-kapanis: izni kim verdi (PANEL işletme, MEMBER üye kendi kart ekranından); eski sunucuda yok. */
  contactConsentSource?: 'PANEL' | 'MEMBER' | null;
  optedOut: boolean;
  hasPhone: boolean;
  sends: BirthdaySend[];
}

export interface BirthdayTodayItem {
  memberId: string;
  name: string;
  code: string;
  businessId: string;
  businessName: string;
  block: BirthdayBlock | null;
  send: BirthdaySend | null;
}

export interface BirthdayToday {
  smsEnabled: boolean;
  businesses: { businessId: string; businessName: string; enabled: boolean; programActive: boolean }[];
  items: BirthdayTodayItem[];
}

export const BIRTHDAY_INVALIDATE = ['loyalty-birthday-settings', 'loyalty-member-birthday', 'loyalty-birthdays-today', 'loyalty-member'];

export const BLOCK_LABEL: Record<BirthdayBlock, string> = {
  NO_CONSENT: tx('İletişim izni yok'),
  NO_PHONE: tx('Telefon yok'),
  OPTED_OUT: tx('Bildirimleri kapatmış'),
  ARCHIVED: tx('Arşivde'),
  FROZEN: tx('Donduruldu'),
};

export const SEND_STATUS_LABEL: Record<BirthdaySendStatus, string> = {
  PENDING: tx('Gönderiliyor'),
  SENT: tx('Gönderildi'),
  FAILED: tx('Gönderilemedi'),
};

export const GENDER_LABEL: Record<Gender, string> = { FEMALE: tx('Kadın|cinsiyet'), MALE: tx('Erkek|cinsiyet'), OTHER: tx('Diğer|cinsiyet') };

export const MONTHS = [tx('Ocak'), tx('Şubat'), tx('Mart'), tx('Nisan'), tx('Mayıs'), tx('Haziran'), tx('Temmuz'), tx('Ağustos'), tx('Eylül'), tx('Ekim'), tx('Kasım'), tx('Aralık')];

/** Ayın gün sayısı (Şubat 29: artık yıl doğumlular için). */
export const daysIn = (month: number) => new Date(Date.UTC(2000, month, 0)).getUTCDate();

/** Ekrandaki SMS ön izlemesi (sunucu Türkçe karakterleri sadeleştirir). */
export function previewMessage(template: string | null | undefined, fallback: string, name: string, business: string) {
  return (template?.trim() || fallback).replaceAll('{ad}', name).replaceAll('{isletme}', business);
}

export const useBirthdaySettings = (businessId: string | undefined) =>
  useAccountQuery<BirthdaySettings>('loyalty-birthday-settings', `/loyalty/birthday/settings${financeQs({ businessId })}`, !!businessId, [businessId]);
export const useMemberBirthday = (memberId: string | undefined, enabled = true) =>
  useAccountQuery<MemberBirthday>('loyalty-member-birthday', `/loyalty/members/${memberId}/birthday`, !!memberId && enabled, [memberId]);
export const useBirthdaysToday = (enabled = true) => useAccountQuery<BirthdayToday>('loyalty-birthdays-today', '/loyalty/birthdays/today', enabled);
