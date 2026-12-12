/**
 * SMS ile telefon doğrulaması (19. aşamadaki API'nin mobil tarafı).
 *
 * Sunucuda SMS sağlayıcısı açıksa (`GET /auth/phone/config` → `required`)
 * telefon değişikliği yeni numaraya giden 6 haneli kodu ister ve numara
 * "doğrulandı" olur. Kapalıysa kod istenmez; telefon eskisi gibi kodsuz
 * kaydedilir.
 */
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import type { PhoneConfig } from '../api/types';
import { useSession } from './session';
import { phonePromptKey, readKey } from './storage';

export const PHONE_CODE_LENGTH = 6;

/** Sunucunun kabul ettiği biçim (rakam, boşluk, baştaki +). */
const PHONE_SHAPE = /^\+?[0-9 ]{10,20}$/;

/** Gönderilecek numara: tire, parantez gibi işaretler atılır. */
export function cleanPhone(raw: string): string {
  return raw.replace(/[^\d+ ]/g, '').replace(/\s+/g, ' ').trim();
}

/** 905xxxxxxxxx biçimine çevirir (sunucudaki `normalizePhone` ile aynı). */
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let d = raw.replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = `90${d.slice(1)}`;
  else if (d.length === 10 && d.startsWith('5')) d = `90${d}`;
  return d.length >= 10 ? d : null;
}

/** Türkiye cep telefonu mu: SMS kodu yalnızca bunlara gider. */
export function isTurkishMobile(raw: string): boolean {
  return /^905\d{9}$/.test(normalizePhone(raw) ?? '');
}

/**
 * Numara için kullanıcıya gösterilecek hata; geçerliyse null.
 * Doğrulama açıkken yalnızca Türkiye cep numarası kabul edilir.
 */
export function phoneError(raw: string, required: boolean): string | null {
  const phone = cleanPhone(raw);
  if (!phone) return 'Cep telefonunuzu yazın.';
  if (!PHONE_SHAPE.test(phone)) return 'Telefonu 05xx xxx xx xx biçiminde yazın.';
  if (required && !isTurkishMobile(phone)) return 'Yalnızca Türkiye cep telefonu numarası kabul ediliyor (05xx xxx xx xx).';
  return null;
}

/** Kod alanına yalnızca rakam girilir, en fazla 6 hane. */
export function cleanCode(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, PHONE_CODE_LENGTH);
}

export function validPhoneCode(code: string): boolean {
  return new RegExp(`^\\d{${PHONE_CODE_LENGTH}}$`).test(code);
}

/** Aynı numara mı (yazım farkı önemsiz: 0532… = +90 532…). */
export function samePhone(a: string | null | undefined, b: string | null | undefined): boolean {
  const na = normalizePhone(a);
  return !!na && na === normalizePhone(b);
}

/** "0532 123 45 67" gibi okunur biçim; Türkiye cep numarası değilse olduğu gibi. */
export function formatPhone(raw: string | null | undefined): string {
  if (!raw) return '';
  const n = normalizePhone(raw);
  if (!n || !/^905\d{9}$/.test(n)) return raw;
  const d = n.slice(2);
  return `0${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6, 8)} ${d.slice(8)}`;
}

/** Ayar okunamazsa kullanılan değer: doğrulama kapalı (eski davranış). */
const CONFIG_UNKNOWN: PhoneConfig = { required: false, codeLength: PHONE_CODE_LENGTH, ttlMinutes: 5, resendSeconds: 60 };

/**
 * Doğrulama ayarı. Okunamazsa (eski sunucu, ağ hatası) kapalı sayılır; sorgu
 * hata durumunda kalmaz, böylece ekranlar açılıp kapandıkça yeniden denemez.
 * Kapalı sanılırken sunucu kod isterse kaydetme sunucunun mesajını gösterir.
 */
export function usePhoneConfig() {
  const { api } = useSession();
  return useQuery({
    queryKey: ['phone-config'],
    queryFn: async () => {
      try {
        return await api.get<PhoneConfig>('/auth/phone/config', { account: false });
      } catch {
        return CONFIG_UNKNOWN;
      }
    },
    staleTime: 5 * 60_000,
  });
}

/**
 * İlk girişte "telefonunu doğrula" ekranı gösterilmeli mi: doğrulama açık,
 * kişinin telefonu doğrulanmamış ve bu telefonda daha önce gösterilmemiş.
 * `pending` true iken karar verilmedi (ayar ya da depo okunuyor).
 */
export function usePhonePrompt(): { pending: boolean; show: boolean } {
  const { user, loading } = useSession();
  const config = usePhoneConfig();
  const required = config.data?.required === true;
  const needs = !!user && required && user.phoneVerified === false;
  const seen = useQuery({
    queryKey: ['phone-prompt', user?.id],
    queryFn: async () => (await readKey(phonePromptKey(user!.id))) === '1',
    enabled: needs,
    staleTime: Infinity,
  });
  if (loading) return { pending: true, show: false };
  // Doğrulanmış (ya da eski sunucudan alan gelmeyen) kişi için ayarı beklemeye gerek yok.
  if (!user || user.phoneVerified !== false) return { pending: false, show: false };
  if (config.isPending) return { pending: true, show: false };
  if (!needs) return { pending: false, show: false };
  if (seen.isPending) return { pending: true, show: false };
  return { pending: false, show: seen.data !== true };
}

/** Geri sayım: `seconds` saniyeden sıfıra; `stamp` değişince yeniden başlar. */
export function useCountdown(seconds: number | undefined, stamp: unknown): number {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    const until = Date.now() + (seconds ?? 0) * 1000;
    const tick = () => setLeft(Math.max(0, Math.ceil((until - Date.now()) / 1000)));
    tick();
    if (!seconds) return;
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [seconds, stamp]);
  return left;
}
