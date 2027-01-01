/**
 * Üye raporundan ve kademelerden başka ekrana taşınan üyeler. Adrese yazılmaz (kişisel veri ve uzunluk),
 * yönlendirmenin kendi durumunda gider ve okununca silinir: sayfa yenilenince taslak yeniden açılmaz.
 */
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import { tx } from '../../../i18n';
import type { PickedMember } from './MemberPicker';

export type ChosenReason = 'lost' | 'once' | 'falling' | 'near';
export interface ChosenMembers { businessId: string; reason: ChosenReason; members: PickedMember[] }

/** Açılan taslağın adı; işletme değiştirebilir. */
export const CHOSEN_TITLE: Record<ChosenReason, string> = { lost: tx('Seni özledik'), once: tx('Yine bekleriz'), falling: tx('Kademeniz düşmeden bekleriz'), near: tx('Üst kademeye az kaldı') };

export const chosenState = (chosen: ChosenMembers) => ({ secilenUyeler: chosen });

export function useChosenMembers(businessId: string | undefined): ChosenMembers | null {
  const location = useLocation();
  const navigate = useNavigate();
  const [chosen] = useState(() => (location.state as { secilenUyeler?: ChosenMembers } | null)?.secilenUyeler ?? null);
  const carried = !!(location.state as { secilenUyeler?: ChosenMembers } | null)?.secilenUyeler;
  useEffect(() => {
    if (carried) void navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: null });
  }, [carried, location.pathname, location.search, navigate]);
  return chosen && chosen.businessId === businessId ? chosen : null;
}
