/**
 * Anlaşmalı şirket / kurumsal yemek: yanıt tipleri, sorgular ve formun saf
 * yardımcıları. Tutarlar kuruştur; sübvansiyon oranı on bindedir.
 */
import { readKurus } from './numberInput';
import { useAccountQuery } from './queries';
import { numberFormat, t as translate, tx } from '../i18n';

export type SubsidyType = 'NONE' | 'PERCENT' | 'FIXED';
export type OverLimit = 'REJECT' | 'APPROVAL';
export type EmployeeRole = 'EMPLOYEE' | 'MANAGER';
export type ContractState = 'ACTIVE' | 'NOT_STARTED' | 'EXPIRED' | 'PASSIVE';

export interface CorporateCompany {
  id: string;
  businessId: string;
  partyId: string;
  partyName: string | null;
  title: string;
  taxId: string | null;
  taxOffice: string | null;
  contactName: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  contractStart: string | null;
  contractEnd: string | null;
  contractState: ContractState;
  monthlyLimit: number | null;
  employeeMonthlyLimit: number | null;
  dailyMealLimit: number | null;
  subsidyType: SubsidyType;
  subsidyValue: number;
  overLimit: OverLimit;
  active: boolean;
  note: string | null;
  balance: number;
  used: number;
  remaining: number | null;
  fill: number | null;
  meals: number;
  employees: number;
  activeEmployees: number;
  /** Aşağıdaki üç alan eski sunucuda hiç gelmez. */
  maxEmployees?: number | null;
  /** Bir adisyonda çalışan başına şirkete yazılabilecek en çok tutar. */
  maxPerMeal?: number | null;
  /** Kapalıysa şirketin ödediği pay puan kazandırmaz. */
  earnPoints?: boolean;
}

export interface CorporateList {
  month: string | null;
  businessId?: string;
  items: CorporateCompany[];
  totals?: { used: number; companies: number; active: number };
  canManage: boolean;
  accountsEnabled: boolean;
  /** Son dört hafta özeti sorulabilir (eski sunucuda ve bütün şubeleri görmeyende yok). */
  trend?: boolean;
}

interface CorporatePeriod { meals: number; amount: number; employees: number }
export interface CorporateTrendRow {
  companyId: string; title: string; contactName: string | null; contactPhone: string | null;
  last: CorporatePeriod; before: CorporatePeriod; falling: boolean;
  /** Önceki dört haftada düzenli gelip son dört haftada hiç gelmeyenler (en çok 10 ad) ve hepsinin sayısı. */
  stopped: { name: string; lastDay: string }[]; stoppedCount: number;
  /** En az dört haftadır duran, hiç kullanılmamış kart. */
  unused: number;
}
/** `days`: dönemlerin tatil düşülmüş hafta içi gün sayısı. */
export interface CorporateTrendView { from: string; to: string; days: { last: number; before: number }; items: CorporateTrendRow[] }

export interface CorporateEmployee {
  id: string;
  fullName: string;
  code: string;
  monthlyLimit: number | null;
  effectiveLimit: number | null;
  usesCompanyLimit: boolean;
  active: boolean;
  used: number;
  remaining: number | null;
  fill: number | null;
  meals: number;
  /** Aşağıdaki üç alan eski sunucuda hiç gelmez. */
  email?: string | null;
  role?: EmployeeRole;
  /** E-posta müşteri uygulamasında doğrulanmış mı; kayıt yoksa null. */
  app?: 'VERIFIED' | 'UNVERIFIED' | null;
}

export interface CorporateMonth {
  month: string;
  used: number;
  limit: number | null;
  fill: number | null;
  meals: number;
  employees: number;
}

export interface CorporateDetail {
  month: string;
  company: CorporateCompany;
  employees: CorporateEmployee[];
  months: CorporateMonth[];
  canManage: boolean;
}

export interface CorporateUsage {
  months: string[];
  items: (CorporateMonth & { companyId: string; title: string })[];
}

export const CORPORATE_INVALIDATE = ['corporate-list', 'corporate-detail', 'corporate-usage', 'corporate-trend', 'ledger-parties', 'ledger-party'];

export const CONTRACT_STATE: Record<ContractState, { label: string; color: 'success' | 'default' | 'warning' | 'error' }> = {
  ACTIVE: { label: tx('Geçerli'), color: 'success' },
  NOT_STARTED: { label: tx('Başlamadı'), color: 'warning' },
  EXPIRED: { label: tx('Süresi doldu'), color: 'error' },
  PASSIVE: { label: tx('Pasif'), color: 'default' },
};

const qs = (p: Record<string, string | undefined>) => {
  const s = new URLSearchParams(Object.entries(p).filter((e): e is [string, string] => !!e[1])).toString();
  return s ? `?${s}` : '';
};

export const useCorporateList = (f: { businessId?: string; month?: string; q?: string; status?: string }, enabled = true) => {
  const path = `/finance/corporate/companies${qs(f)}`;
  return useAccountQuery<CorporateList>('corporate-list', path, enabled && !!f.businessId, [path]);
};
export const useCorporateTrend = (businessId: string | undefined, enabled: boolean) => {
  const path = `/finance/corporate/trend${qs({ businessId })}`;
  return useAccountQuery<CorporateTrendView>('corporate-trend', path, enabled && !!businessId, [path]);
};
export const useCorporateDetail = (id: string | null, month?: string) => {
  const path = `/finance/corporate/companies/${id}${qs({ month })}`;
  return useAccountQuery<CorporateDetail>('corporate-detail', path, !!id, [path]);
};
export const useCorporateUsage = (businessId: string | undefined, from: string, to: string) => {
  const path = `/finance/corporate/usage${qs({ businessId, from, to })}`;
  return useAccountQuery<CorporateUsage>('corporate-usage', path, !!businessId, [path]);
};

// ---------------------------------------------------------------------------
// Saf yardımcılar
// ---------------------------------------------------------------------------

/** "1.250,50" ya da "1250.5" → kuruş; boş → null; geçersiz → NaN. */
export function parseTl(text: string): number | null {
  if (!text.trim()) return null;
  const kurus = readKurus(text);
  return kurus === null || kurus < 0 ? Number.NaN : kurus;
}

/** Kuruş → form metni ("1250,5" değil "1250,50"); null → boş. */
export const tlText = (k: number | null | undefined) => (k === null || k === undefined ? '' : (k / 100).toFixed(2).replace('.', ','));

/** Yüzde metni → on binde ("12,5" → 1250). */
export function parsePercent(text: string): number | null {
  const t = text.trim().replace('%', '').replace(',', '.');
  if (!t) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return Number.NaN;
  const v = Math.round(Number(t) * 100);
  return v >= 1 && v <= 10_000 ? v : Number.NaN;
}

export const percentText = (bp: number) => numberFormat({ maximumFractionDigits: 2 }).format(bp / 100);

/** Doluluğa göre renk: %80'e kadar iyi, %100'e kadar uyarı, üstü aşım. */
export function fillTone(fill: number | null): 'success' | 'warning' | 'error' | 'inherit' {
  if (fill === null) return 'inherit';
  if (fill > 100) return 'error';
  if (fill >= 80) return 'warning';
  return 'success';
}

/** Aya `n` ay ekler (YYYY-MM). */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

const MONTHS = [tx('Ocak'), tx('Şubat'), tx('Mart'), tx('Nisan'), tx('Mayıs'), tx('Haziran'), tx('Temmuz'), tx('Ağustos'), tx('Eylül'), tx('Ekim'), tx('Kasım'), tx('Aralık')];
export const monthLabel = (month: string) => `${translate(MONTHS[Number(month.slice(5, 7)) - 1] ?? '')} ${month.slice(0, 4)}`;

export function subsidyLabel(c: { subsidyType: SubsidyType; subsidyValue: number }, money: (k: number) => string): string {
  if (c.subsidyType === 'PERCENT') return translate('Şirket %{percentText} karşılar', { percentText: percentText(c.subsidyValue) });
  if (c.subsidyType === 'FIXED') return translate('Şirket öğün başı {tutar} karşılar', { tutar: money(c.subsidyValue) });
  return translate('Tamamı şirkete');
}
