/**
 * Personel ekranı ve yazdırma sayfaları panel kabuğunun dışındadır; kişinin
 * dilini ve yazı yönünü burada alırlar. Sayfa doğrudan açılınca da (bildirim,
 * yeni sekme, telefon kısayolu) seçili dilde görünür.
 */
import type { ReactNode } from 'react';

import { LanguageDirection } from '../../i18n';
import { isOwner } from '../../lib/permissions';
import { useAccess } from '../../lib/session';
import { Loading } from '../common';
import { enabledLanguages, LanguageMenu, usePanelLanguageReady, usePanelLanguageSync } from './LanguageMenu';

export function StaffLanguage({ children }: { children: ReactNode }) {
  const access = useAccess().data;
  const ready = usePanelLanguageReady(access);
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
