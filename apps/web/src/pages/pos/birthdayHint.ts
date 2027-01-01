import { useEffect, useState } from 'react';

import type { PosApi } from './posApi';

/** Adisyondaki üyenin doğum günü bugün mü. Yardımcı bilgidir: okunamazsa (eski sunucu, kopuk ağ) sessizce çıkmaz. */
export function useBirthday(api: Pick<PosApi, 'occasion'>, ticket: { id: string; customerLabel: string | null } | null,
  /** Bu kasada müşteri her yazıldığında artar: iki numaranın maskeli yazısı aynı olabilir. */ saved = 0): boolean {
  const id = ticket?.id;
  const key = ticket ? `${ticket.id}|${ticket.customerLabel}|${saved}` : null;
  const [found, setFound] = useState<string | null>(null);
  useEffect(() => {
    if (!key || !id) return;
    let live = true;
    api.occasion(id).then((r) => { if (live) setFound(r.birthday ? key : null); }, () => undefined);
    return () => { live = false; };
  }, [api, key, id]);
  return !!key && found === key;
}
