/**
 * Personel kartı ve özlük dosyası (39. aşama): etiketler, seçenek listeleri
 * ve sorgular. Sunucudaki alan kataloğuyla (`profile-fields.ts`) aynı adlar.
 * Sağlık verisi (kan grubu, engel durumu vb.) bilerek yoktur.
 */
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { ApiError } from '../api/client';
import type {
  DepartureReason,
  DocumentStatus,
  DocumentShiftGaps,
  DocumentTracking,
  MemberDocumentList,
  MemberRecordKind,
  MemberRecordList,
  MyPersonnelFile,
  OwnershipOptions,
  PeopleList,
  PersonCard,
  PersonnelDocumentType,
  PersonnelProfile,
  PersonOverview,
  PersonState,
  ProfileChangeRow,
  ProfileChangeStatus,
} from '../api/types';
import type { Status } from '../components/ui';
import { useSession } from './session';
import { numberFormat, t, tx } from '../i18n';

export const DEPARTURE_REASON_LABEL: Record<DepartureReason, string> = {
  RESIGNED: tx('İstifa'),
  DISMISSED: tx('İşten çıkarma'),
  CONTRACT_END: tx('Sözleşme bitimi'),
  MUTUAL: tx('Karşılıklı anlaşma'),
  RETIRED: tx('Emeklilik'),
  OTHER: tx('Diğer'),
};
export const DEPARTURE_REASONS = Object.keys(DEPARTURE_REASON_LABEL) as DepartureReason[];

export const PERSON_STATE: Record<PersonState, { label: string; status: Status }> = {
  ACTIVE: { label: tx('Çalışıyor'), status: 'ontrack' },
  PASSIVE: { label: tx('Pasif'), status: 'locked' },
  DEPARTED: { label: tx('Ayrıldı'), status: 'locked' },
};

export const RECORD_KIND: Record<MemberRecordKind, { label: string; status: Status; hint: string }> = {
  NOTE: { label: tx('Not'), status: 'info', hint: tx('Görüşme, gözlem ya da hatırlatma.') },
  WARNING: { label: tx('Uyarı'), status: 'behind', hint: tx('Sözlü ya da yazılı uyarı.') },
  REPRIMAND: { label: tx('İkaz'), status: 'critical', hint: tx('Tekrarlayan ya da ciddi durumlar için resmi ikaz.') },
  COMMENDATION: { label: tx('Teşekkür'), status: 'ahead', hint: tx('Takdir ve teşekkür.') },
};
export const RECORD_KINDS = Object.keys(RECORD_KIND) as MemberRecordKind[];

export const DOCUMENT_STATUS: Record<DocumentStatus | 'MISSING', { label: string; status: Status }> = {
  VALID: { label: tx('Geçerli'), status: 'ontrack' },
  EXPIRING: { label: tx('Süresi yaklaşıyor'), status: 'behind' },
  EXPIRED: { label: tx('Süresi doldu'), status: 'critical' },
  NO_EXPIRY: { label: tx('Süresiz'), status: 'info' },
  MISSING: { label: tx('Eksik'), status: 'critical' },
};

export const CHANGE_STATUS: Record<ProfileChangeStatus, { label: string; status: Status }> = {
  PENDING: { label: tx('Onay bekliyor'), status: 'behind' },
  APPROVED: { label: tx('Onaylandı'), status: 'ontrack' },
  REJECTED: { label: tx('Reddedildi'), status: 'critical' },
  CANCELLED: { label: tx('Geri çekildi'), status: 'locked' },
};

/** Belgenin kalan gününü anlatır: "12 gün kaldı", "bugün doluyor", "5 gün önce doldu". */
export function daysLeftText(daysLeft: number | null): string {
  if (daysLeft === null) return '';
  if (daysLeft === 0) return t('Bugün doluyor');
  if (daysLeft > 0) return t('{daysLeft} gün kaldı', { daysLeft });
  return t('{deger} gün önce doldu', { deger: -daysLeft });
}

export const GENDER_LABEL: Record<string, string> = { FEMALE: tx('Kadın'), MALE: tx('Erkek'), UNDISCLOSED: tx('Belirtmek istemiyor') };
export const MARITAL_LABEL: Record<string, string> = { SINGLE: tx('Bekar'), MARRIED: tx('Evli'), DIVORCED: tx('Boşanmış'), WIDOWED: tx('Eşi vefat etmiş') };
export const EDUCATION_STATUS_LABEL: Record<string, string> = { GRADUATE: tx('Mezun'), STUDENT: tx('Öğrenci') };
export const EDUCATION_LEVEL_LABEL: Record<string, string> = {
  PRIMARY: tx('İlkokul'),
  MIDDLE: tx('Ortaokul'),
  HIGH: tx('Lise'),
  ASSOCIATE: tx('Ön lisans'),
  BACHELOR: tx('Lisans'),
  MASTER: tx('Yüksek lisans'),
  DOCTORATE: tx('Doktora'),
};
export const BANK_ACCOUNT_TYPE_LABEL: Record<string, string> = { DEMAND: tx('Vadesiz'), TIME: tx('Vadeli'), OTHER: tx('Diğer') };

/** Sık kullanılan ülkeler; listede olmayan için iki harfli kod yazılabilir. */
export const COUNTRIES: { code: string; name: string }[] = [
  { code: 'TR', name: tx('Türkiye') },
  { code: 'AZ', name: tx('Azerbaycan') },
  { code: 'DE', name: tx('Almanya') },
  { code: 'AF', name: tx('Afganistan') },
  { code: 'BG', name: tx('Bulgaristan') },
  { code: 'GE', name: tx('Gürcistan') },
  { code: 'IQ', name: tx('Irak') },
  { code: 'IR', name: tx('İran') },
  { code: 'KZ', name: tx('Kazakistan') },
  { code: 'KG', name: tx('Kırgızistan') },
  { code: 'CY', name: tx('Kıbrıs') },
  { code: 'MD', name: tx('Moldova') },
  { code: 'UZ', name: tx('Özbekistan') },
  { code: 'RU', name: tx('Rusya') },
  { code: 'SY', name: tx('Suriye') },
  { code: 'TM', name: tx('Türkmenistan') },
  { code: 'UA', name: tx('Ukrayna') },
  { code: 'GB', name: tx('Birleşik Krallık') },
  { code: 'US', name: tx('Amerika Birleşik Devletleri') },
];
export const countryName = (code: string | null | undefined) => (code ? (COUNTRIES.find((c) => c.code === code)?.name ?? code) : '');

export type ProfileFieldKind = 'text' | 'date' | 'number' | 'select' | 'country' | 'phone' | 'multiline';

export interface ProfileFieldDef {
  field: string;
  label: string;
  kind: ProfileFieldKind;
  options?: Record<string, string>;
  sensitive?: boolean;
  helper?: string;
  min?: number;
  max?: number;
}

/** Özlük formunun bölümleri: kişisel bilgiler, adres, banka, acil durum. */
export const PROFILE_SECTIONS: { key: string; title: string; hint?: string; fields: ProfileFieldDef[] }[] = [
  {
    key: 'personal',
    title: tx('Kişisel bilgiler'),
    fields: [
      { field: 'birthDate', label: tx('Doğum tarihi'), kind: 'date' },
      { field: 'nationality', label: tx('Uyruk'), kind: 'country' },
      { field: 'nationalId', label: tx('Kimlik numarası'), kind: 'text', sensitive: true, helper: tx('T.C. kimlik numarası 11 hanedir. Şifreli saklanır.') },
      { field: 'gender', label: tx('Cinsiyet'), kind: 'select', options: GENDER_LABEL },
      { field: 'maritalStatus', label: tx('Medeni durum'), kind: 'select', options: MARITAL_LABEL },
      { field: 'childCount', label: tx('Çocuk sayısı'), kind: 'number', min: 0, max: 20 },
      { field: 'educationStatus', label: tx('Eğitim durumu'), kind: 'select', options: EDUCATION_STATUS_LABEL },
      { field: 'educationLevel', label: tx('Tamamlanan en yüksek eğitim'), kind: 'select', options: EDUCATION_LEVEL_LABEL },
      { field: 'lastSchool', label: tx('Son tamamlanan eğitim kurumu'), kind: 'text' },
    ],
  },
  {
    key: 'address',
    title: tx('Adres ve iletişim'),
    fields: [
      { field: 'addressLine', label: tx('Adres'), kind: 'multiline' },
      { field: 'district', label: tx('İlçe'), kind: 'text' },
      { field: 'city', label: tx('Şehir'), kind: 'text' },
      { field: 'postalCode', label: tx('Posta kodu'), kind: 'text' },
      { field: 'country', label: tx('Ülke'), kind: 'country' },
      { field: 'mobilePhone', label: tx('Cep telefonu'), kind: 'phone' },
      { field: 'homePhone', label: tx('Ev telefonu'), kind: 'phone' },
    ],
  },
  {
    key: 'bank',
    title: tx('Banka bilgileri'),
    hint: tx('Maaş tutarı burada tutulmaz; ücret bilgisi Ücret bölümündedir.'),
    fields: [
      { field: 'salaryDay', label: tx('Maaş ödeme günü'), kind: 'number', min: 1, max: 31, helper: tx('Ayın kaçıncı günü (1 ile 31 arası).') },
      { field: 'bankName', label: tx('Banka adı'), kind: 'text' },
      { field: 'bankAccountType', label: tx('Hesap türü'), kind: 'select', options: BANK_ACCOUNT_TYPE_LABEL },
      { field: 'iban', label: 'IBAN', kind: 'text', sensitive: true, helper: tx('Şifreli saklanır.') },
      { field: 'accountNumber', label: tx('Hesap numarası'), kind: 'text', sensitive: true, helper: tx('Şifreli saklanır.') },
    ],
  },
  {
    key: 'emergency',
    title: tx('Acil durumda aranacak kişi'),
    fields: [
      { field: 'emergencyName', label: tx('Ad soyad'), kind: 'text' },
      { field: 'emergencyRelation', label: tx('Yakınlık derecesi'), kind: 'text' },
      { field: 'emergencyPhone', label: tx('Telefon'), kind: 'phone' },
    ],
  },
];

export const PROFILE_FIELDS: ProfileFieldDef[] = PROFILE_SECTIONS.flatMap((s) => s.fields);
const FIELD_BY_NAME = new Map(PROFILE_FIELDS.map((f) => [f.field, f]));

/** Bir alanın değerini okunur metne çevirir (seçenek etiketi, ülke adı, tarih). */
export function profileValueText(field: string, value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  const def = FIELD_BY_NAME.get(field);
  if (!def) return String(value);
  if (def.kind === 'select') return t(def.options?.[String(value)] ?? String(value));
  if (def.kind === 'country') return countryName(String(value));
  if (def.kind === 'date') {
    const [y, m, d] = String(value).split('-');
    return y && m && d ? `${d}.${m}.${y}` : String(value);
  }
  return String(value);
}

export type ProfileForm = Record<string, string>;

/** Karttaki bilgilerden form: düz alanlar dolu, hassas alanlar boş (yalnızca değiştirilecekse yazılır). */
export function formFromProfile(profile: PersonnelProfile | undefined | null): ProfileForm {
  const form: ProfileForm = {};
  for (const f of PROFILE_FIELDS) {
    if (f.sensitive) {
      form[f.field] = '';
      continue;
    }
    const v = profile ? (profile as unknown as Record<string, unknown>)[f.field] : null;
    form[f.field] = v === null || v === undefined ? '' : String(v);
  }
  return form;
}

/**
 * Yalnızca değişen alanları gönderir. Boşaltılan düz alan `null` (temizle)
 * olur; hassas alan yalnızca yeni değer yazıldıysa ya da `clear` listesinde
 * varsa gönderilir.
 */
export function profilePatch(form: ProfileForm, initial: ProfileForm, clear: string[] = []): Record<string, string | number | null> {
  const body: Record<string, string | number | null> = {};
  for (const f of PROFILE_FIELDS) {
    const next = (form[f.field] ?? '').trim();
    if (f.sensitive) {
      if (clear.includes(f.field)) body[f.field] = null;
      else if (next) body[f.field] = next;
      continue;
    }
    if (next === (initial[f.field] ?? '').trim()) continue;
    if (next === '') body[f.field] = null;
    else body[f.field] = f.kind === 'number' ? Number(next) : next;
  }
  return body;
}

/** Sayı alanında tam sayı dışı girdiyi yakalar (sunucu da denetler). */
export function profileFormError(form: ProfileForm): string | null {
  for (const f of PROFILE_FIELDS) {
    const v = (form[f.field] ?? '').trim();
    if (!v || f.kind !== 'number') continue;
    const n = Number(v);
    if (!Number.isInteger(n) || (f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max)) {
      return t('{label} {min} ile {max} arasında bir tam sayı olmalı.', { label: t(f.label), min: f.min ?? '', max: f.max ?? '' });
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Sorgular
// ---------------------------------------------------------------------------

function qs(params: Record<string, string | undefined>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
}

function usePersonnelQuery<T>(name: string, path: string, enabled = true, extraKey: unknown[] = [], retry: boolean | number = 1) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: [name, accountId, ...extraKey],
    queryFn: () => api.get<T>(path),
    enabled: !!accountId && enabled,
    // Süresi dolan okuma yinelenmez: ikinci bekleme de iki dakika sürer.
    retry: (count, err) => !(err instanceof ApiError && err.code === 'TIMEOUT') && (retry === true || count < Number(retry)),
  });
}

/** Sayfalarda değişiklikten sonra yenilenecek listeler. */
export const PERSON_INVALIDATE = ['members', 'personnel-people', 'personnel-card', 'personnel-overview'];
export const PROFILE_INVALIDATE = ['personnel-profile', 'personnel-card', 'personnel-people', 'personnel-changes', 'personnel-my-file'];
export const DOCUMENT_INVALIDATE = ['personnel-documents', 'personnel-tracking', 'personnel-card', 'personnel-people', 'personnel-types', 'personnel-my-file'];
export const RECORD_INVALIDATE = ['personnel-records'];

/**
 * Kişi listesinin zenginleştirilmiş hali (belge özeti, bekleyen düzeltme,
 * kıdem). Liste `GET /members` ile de çalışır; bu yanıt gelmezse (eski
 * sunucu) sayfa sade halde kalır, bu yüzden yeniden denenmez.
 */
export const usePeople = (enabled = true) => usePersonnelQuery<PeopleList>('personnel-people', '/personnel/people?state=ALL', enabled, [], false);
export const usePersonCard = (id: string | undefined) => usePersonnelQuery<PersonCard>('personnel-card', `/personnel/people/${id}`, !!id, [id], false);
export const usePersonOverview = (id: string, enabled = true) => usePersonnelQuery<PersonOverview>('personnel-overview', `/personnel/people/${id}/overview`, enabled, [id]);
export const usePersonProfile = (id: string, reveal: boolean, enabled = true) =>
  usePersonnelQuery<PersonnelProfile>('personnel-profile', `/personnel/people/${id}/profile${reveal ? '?reveal=true' : ''}`, enabled, [id, reveal]);
export const usePersonRecords = (id: string, kind: MemberRecordKind | '', enabled = true) =>
  usePersonnelQuery<MemberRecordList>('personnel-records', `/personnel/people/${id}/records${qs({ kind })}`, enabled, [id, kind]);
export const usePersonDocuments = (id: string, enabled = true) =>
  usePersonnelQuery<MemberDocumentList>('personnel-documents', `/personnel/people/${id}/documents`, enabled, [id]);
export const useDocumentTypes = (includeArchived = false, enabled = true) =>
  usePersonnelQuery<PersonnelDocumentType[]>('personnel-types', `/personnel/document-types${includeArchived ? '?includeArchived=true' : ''}`, enabled, [includeArchived]);
export const useDocumentTracking = (params: { status?: string; branchId?: string; typeId?: string; q?: string }, enabled = true) =>
  usePersonnelQuery<DocumentTracking>('personnel-tracking', `/personnel/documents/tracking${qs(params)}`, enabled, [params]);
export const useDocumentShiftGaps = (branchId: string, weekStart: string, enabled = true) =>
  usePersonnelQuery<DocumentShiftGaps>('personnel-tracking', `/personnel/documents/shift-gaps${qs({ branchId, weekStart })}`, enabled, ['vardiya', branchId, weekStart]);
export const useProfileChanges = (params: { status?: string; membershipId?: string }, enabled = true) =>
  usePersonnelQuery<{ changes: ProfileChangeRow[] }>('personnel-changes', `/personnel/change-requests${qs(params)}`, enabled, [params], false);
export const useMyFile = (enabled = true) => usePersonnelQuery<MyPersonnelFile>('personnel-my-file', '/personnel/my-file', enabled);
export const useOwnershipOptions = (enabled = true) => usePersonnelQuery<OwnershipOptions>('ownership-options', '/account/ownership-transfer/options', enabled);

/**
 * Kişinin fotoğrafı yetkiyle (oturum başlığıyla) indirilir ve sayfada
 * geçici adresle gösterilir. Fotoğraf yoksa ya da açılamazsa `null`.
 */
export function usePersonPhoto(path: string | null, version: unknown = '') {
  const { api, accountId } = useSession();
  const blob = useQuery({
    queryKey: ['personnel-photo', accountId, path, version],
    queryFn: async () => (await api.download(path!, 'foto.jpg')).blob,
    enabled: !!accountId && !!path,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob.data || typeof URL.createObjectURL !== 'function') {
      setUrl(null);
      return;
    }
    const u = URL.createObjectURL(blob.data);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob.data]);
  return path ? url : null;
}

export function initialsOf(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toLocaleUpperCase('tr'))
    .join('');
}

export function fileSizeText(bytes: number | null | undefined): string {
  if (!bytes) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${numberFormat({ maximumFractionDigits: 1 }).format(bytes / (1024 * 1024))} MB`;
}

/** "YYYY-AA-GG" bugünün tarihi (tarayıcının saatine göre). */
export function todayKey(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}
