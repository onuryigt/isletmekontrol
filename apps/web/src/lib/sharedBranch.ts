/**
 * Panelde seçilen şube ekranlar arasında korunur: yönetici Bornova'yı bir
 * kez seçer, vardiya, giriş-çıkış, satış ve sayım ekranları Bornova ile
 * açılır. Seçim hesaba özgüdür ve tarayıcıda saklanır. "" = bütün şubeler.
 *
 * Saklanan şube artık listede yoksa (silinmiş, yetki daralmış, başka hesap)
 * yok sayılır: ekran hiçbir zaman göremediği bir şubeyle açılmaz.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { useSession } from './session';

const UUID = /^[0-9a-f-]{36}$/i;
const keyFor = (accountId: string | null | undefined) => `secili-sube:${accountId ?? '-'}`;

export function readSharedBranch(accountId: string | null | undefined): string {
  try {
    const v = localStorage.getItem(keyFor(accountId)) ?? '';
    return UUID.test(v) ? v : '';
  } catch {
    return '';
  }
}

export function writeSharedBranch(accountId: string | null | undefined, id: string) {
  try {
    if (id) localStorage.setItem(keyFor(accountId), id);
    else localStorage.removeItem(keyFor(accountId));
  } catch {
    // Saklanamazsa seçim yalnızca bu ekranda kalır.
  }
}

/** `?sube=hepsi`: bütün şubelerin sayısından gelen bağlantı son seçilen şubeye takılmaz. */
export const ALL_BRANCHES = 'hepsi';

/**
 * Ekranın şube seçimi. Öncelik: adresteki ?sube=, sonra son seçim.
 * `available` şube listesi yüklenince geçersiz seçim temizlenir.
 * `set(id, { remember: false })` ekranın kendi varsayılanı içindir
 * (ör. vardiya planı ilk şubeyi açar ama bunu "seçim" saymaz).
 */
export function useSharedBranch(available: { id: string }[] | undefined): [string, (id: string, opts?: { remember?: boolean }) => void] {
  const { accountId } = useSession();
  const [params] = useSearchParams();
  const fromUrl = params.get('sube') ?? '';
  const [value, setValue] = useState(() => (UUID.test(fromUrl) ? fromUrl : fromUrl === ALL_BRANCHES ? '' : readSharedBranch(accountId)));
  const ids = useMemo(() => (available ? new Set(available.map((b) => b.id)) : undefined), [available]);

  useEffect(() => {
    if (ids && value && !ids.has(value)) setValue('');
  }, [ids, value]);

  const set = useCallback(
    (id: string, opts?: { remember?: boolean }) => {
      setValue(id);
      if (opts?.remember !== false) writeSharedBranch(accountId, id);
    },
    [accountId],
  );
  return [ids && value && !ids.has(value) ? '' : value, set];
}

/**
 * Kendi süzgeç nesnesini tutan ekranlar için (satışlar, raporlar…): şube
 * listesi gelince boş seçimi son seçimle doldurur, değişen seçimi saklar.
 */
export function useSyncSharedBranch(value: string, setValue: (id: string) => void, available: { id: string }[] | undefined) {
  const { accountId } = useSession();
  const seeded = useRef(false);
  const skipWrite = useRef(false);
  useEffect(() => {
    if (seeded.current || !available) return;
    seeded.current = true;
    const stored = readSharedBranch(accountId);
    if (!value && stored && available.some((b) => b.id === stored)) {
      skipWrite.current = true;
      setValue(stored);
    }
  }, [available, accountId, value, setValue]);
  useEffect(() => {
    if (!seeded.current) return;
    if (skipWrite.current) {
      skipWrite.current = false;
      return;
    }
    writeSharedBranch(accountId, value);
  }, [accountId, value]);
}
