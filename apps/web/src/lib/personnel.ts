/**
 * Personel kartı ve özlük dosyası (39. aşama): etiketler, seçenek listeleri
 * ve sorgular. Sunucudaki alan kataloğuyla (`profile-fields.ts`) aynı adlar.
 * Sağlık verisi (kan grubu, engel durumu vb.) bilerek yoktur.
 */
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import type {
  DepartureReason,
  DocumentStatus,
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

export const DEPARTURE_REASON_LABEL: Record<DepartureReason, string> = {
  RESIGNED: 'İstifa',
  DISMISSED: 'İşten çıkarma',
  CONTRACT_END: 'Sözleşme bitimi',
  MUTUAL: 'Karşılıklı anlaşma',
  RETIRED: 'Emeklilik',
  OTHER: 'Diğer',
};
export const DEPARTURE_REASONS = Object.keys(DEPARTURE_REASON_LABEL) as DepartureReason[];

export const PERSON_STATE: Record<PersonState, { label: string; status: Status }> = {
  ACTIVE: { label: 'Çalışıyor', status: 'ontrack' },
  PASSIVE: { label: 'Pasif', status: 'locked' },
  DEPARTED: { label: 'Ayrıldı', status: 'locked' },
};

export const RECORD_KIND: Record<MemberRecordKind, { label: string; status: Status; hint: string }> = {
  NOTE: { label: 'Not', status: 'info', hint: 'Görüşme, gözlem ya da hatırlatma.' },
  WARNING: { label: 'Uyarı', status: 'behind', hint: 'Sözlü ya da yazılı uyarı.' },
  REPRIMAND: { label: 'İkaz', status: 'critical', hint: 'Tekrarlayan ya da ciddi durumlar için resmi ikaz.' },
  COMMENDATION: { label: 'Teşekkür', status: 'ahead', hint: 'Takdir ve teşekkür.' },
};
export const RECORD_KINDS = Object.keys(RECORD_KIND) as MemberRecordKind[];

export const DOCUMENT_STATUS: Record<DocumentStatus | 'MISSING', { label: string; status: Status }> = {
  VALID: { label: 'Geçerli', status: 'ontrack' },
  EXPIRING: { label: 'Süresi yaklaşıyor', status: 'behind' },
  EXPIRED: { label: 'Süresi doldu', status: 'critical' },
  NO_EXPIRY: { label: 'Süresiz', status: 'info' },
  MISSING: { label: 'Eksik', status: 'critical' },
};

export const CHANGE_STATUS: Record<ProfileChangeStatus, { label: string; status: Status }> = {
  PENDING: { label: 'Onay bekliyor', status: 'behind' },
  APPROVED: { label: 'Onaylandı', status: 'ontrack' },
  REJECTED: { label: 'Reddedildi', status: 'critical' },
  CANCELLED: { label: 'Geri çekildi', status: 'locked' },
};

/** Belgenin kalan gününü anlatır: "12 gün kaldı", "bugün doluyor", "5 gün önce doldu". */
export function daysLeftText(daysLeft: number | null): string {
  if (daysLeft === null) return '';
  if (daysLeft === 0) return 'Bugün doluyor';
  if (daysLeft > 0) return `${daysLeft} gün kaldı`;
  return `${-daysLeft} gün önce doldu`;
}

export const GENDER_LABEL: Record<string, string> = { FEMALE: 'Kadın', MALE: 'Erkek', UNDISCLOSED: 'Belirtmek istemiyor' };
export const MARITAL_LABEL: Record<string, string> = { SINGLE: 'Bekar', MARRIED: 'Evli', DIVORCED: 'Boşanmış', WIDOWED: 'Eşi vefat etmiş' };
export const EDUCATION_STATUS_LABEL: Record<string, string> = { GRADUATE: 'Mezun', STUDENT: 'Öğrenci' };
export const EDUCATION_LEVEL_LABEL: Record<string, string> = {
  PRIMARY: 'İlkokul',
  MIDDLE: 'Ortaokul',
  HIGH: 'Lise',
  ASSOCIATE: 'Ön lisans',
  BACHELOR: 'Lisans',
  MASTER: 'Yüksek lisans',
  DOCTORATE: 'Doktora',
};
export const BANK_ACCOUNT_TYPE_LABEL: Record<string, string> = { DEMAND: 'Vadesiz', TIME: 'Vadeli', OTHER: 'Diğer' };

/** Sık kullanılan ülkeler; listede olmayan için iki harfli kod yazılabilir. */
export const COUNTRIES: { code: string; name: string }[] = [
  { code: 'TR', name: 'Türkiye' },
  { code: 'AZ', name: 'Azerbaycan' },
  { code: 'DE', name: 'Almanya' },
  { code: 'AF', name: 'Afganistan' },
  { code: 'BG', name: 'Bulgaristan' },
  { code: 'GE', name: 'Gürcistan' },
  { code: 'IQ', name: 'Irak' },
  { code: 'IR', name: 'İran' },
  { code: 'KZ', name: 'Kazakistan' },
  { code: 'KG', name: 'Kırgızistan' },
  { code: 'CY', name: 'Kıbrıs' },
  { code: 'MD', name: 'Moldova' },
  { code: 'UZ', name: 'Özbekistan' },
  { code: 'RU', name: 'Rusya' },
  { code: 'SY', name: 'Suriye' },
  { code: 'TM', name: 'Türkmenistan' },
  { code: 'UA', name: 'Ukrayna' },
  { code: 'GB', name: 'Birleşik Krallık' },
  { code: 'US', name: 'Amerika Birleşik Devletleri' },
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
    title: 'Kişisel bilgiler',
    fields: [
      { field: 'birthDate', label: 'Doğum tarihi', kind: 'date' },
      { field: 'nationality', label: 'Uyruk', kind: 'country' },
      { field: 'nationalId', label: 'Kimlik numarası', kind: 'text', sensitive: true, helper: 'T.C. kimlik numarası 11 hanedir. Şifreli saklanır.' },
      { field: 'gender', label: 'Cinsiyet', kind: 'select', options: GENDER_LABEL },
      { field: 'maritalStatus', label: 'Medeni durum', kind: 'select', options: MARITAL_LABEL },
      { field: 'childCount', label: 'Çocuk sayısı', kind: 'number', min: 0, max: 20 },
      { field: 'educationStatus', label: 'Eğitim durumu', kind: 'select', options: EDUCATION_STATUS_LABEL },
      { field: 'educationLevel', label: 'Tamamlanan en yüksek eğitim', kind: 'select', options: EDUCATION_LEVEL_LABEL },
      { field: 'lastSchool', label: 'Son tamamlanan eğitim kurumu', kind: 'text' },
    ],
  },
  {
    key: 'address',
    title: 'Adres ve iletişim',
    fields: [
      { field: 'addressLine', label: 'Adres', kind: 'multiline' },
      { field: 'district', label: 'İlçe', kind: 'text' },
      { field: 'city', label: 'Şehir', kind: 'text' },
      { field: 'postalCode', label: 'Posta kodu', kind: 'text' },
      { field: 'country', label: 'Ülke', kind: 'country' },
      { field: 'homePhone', label: 'Ev telefonu', kind: 'phone' },
    ],
  },
  {
    key: 'bank',
    title: 'Banka bilgileri',
    hint: 'Maaş tutarı burada tutulmaz; ücret bilgisi Ücret bölümündedir.',
    fields: [
      { field: 'salaryDay', label: 'Maaş ödeme günü', kind: 'number', min: 1, max: 31, helper: 'Ayın kaçıncı günü (1 ile 31 arası).' },
      { field: 'bankName', label: 'Banka adı', kind: 'text' },
      { field: 'bankAccountType', label: 'Hesap türü', kind: 'select', options: BANK_ACCOUNT_TYPE_LABEL },
      { field: 'iban', label: 'IBAN', kind: 'text', sensitive: true, helper: 'Şifreli saklanır.' },
      { field: 'accountNumber', label: 'Hesap numarası', kind: 'text', sensitive: true, helper: 'Şifreli saklanır.' },
    ],
  },
  {
    key: 'emergency',
    title: 'Acil durumda aranacak kişi',
    fields: [
      { field: 'emergencyName', label: 'Ad soyad', kind: 'text' },
      { field: 'emergencyRelation', label: 'Yakınlık derecesi', kind: 'text' },
      { field: 'emergencyPhone', label: 'Telefon', kind: 'phone' },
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
  if (def.kind === 'select') return def.options?.[String(value)] ?? String(value);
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
      return `${f.label} ${f.min} ile ${f.max} arasında bir tam sayı olmalı.`;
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
    retry,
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
  return `${(bytes / (1024 * 1024)).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} MB`;
}

/** "YYYY-AA-GG" bugünün tarihi (tarayıcının saatine göre). */
export function todayKey(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}
