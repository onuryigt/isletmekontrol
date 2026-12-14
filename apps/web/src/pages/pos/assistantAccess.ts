import { createContext } from 'react';

import { AI_PATH } from '../../lib/ai';

// null oturum yok (panel giriş ister), undefined henüz doğrulanamadı.
export const PanelMember = createContext<string | null | undefined>(undefined);

export function assistantDestination(panelMember: string | null | undefined, terminalMember: string) {
  if (panelMember !== null && panelMember !== terminalMember) return null;
  return AI_PATH + '?sekme=asistan';
}
