/**
 * Personel ekranı ve yazdırma sayfaları panel kabuğunun dışındadır; kişinin
 * dilini ve yazı yönünü burada alırlar. Sayfa doğrudan açılınca da (bildirim,
 * yeni sekme, telefon kısayolu) seçili dilde görünür.
 */
import { type ReactNode, useEffect, useState } from 'react';

import { currentLanguage, LanguageDirection, setLanguage } from '../../i18n';
import { isOwner } from '../../lib/permissions';
import { useAccess } from '../../lib/session';
import { Loading } from '../common';
import { enabledLanguages, LanguageMenu, targetLanguage, usePanelLanguageSync } from './LanguageMenu';

export function StaffLanguage({ children }: { children: ReactNode }) {
  const access = useAccess().data;
  const target = targetLanguage(access);
  // İlk açılışta sözlük beklenir: sayfa önce Türkçe görünmesin, sunucunun iletileri de seçili dilde istensin.
  // Sözlük yüklenemezse Türkçe açılır.
  const [ready, setReady] = useState(!target || target === currentLanguage());
  useEffect(() => {
    if (!ready && target) void setLanguage(target).then(() => setReady(true));
  }, [ready, target]);
  usePanelLanguageSync(access);
  if (!ready) return <Loading />;
  return <LanguageDirection>{children}</LanguageDirection>;
}

/** Dil seçici; işletmede tek dil açıksa çizilmez. */
export function StaffLanguageMenu() {
  const access = useAccess().data;
  if (!access || (enabledLanguages(access).length < 2 && !isOwner(access))) return null;
  return <LanguageMenu access={access} />;
}
