/** Bir üye listesini indirim ya da bildirim taslağına taşıyan düğmeler. */
import { Button, Stack, Typography } from '@mui/material';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { ErrorAlert } from '../../../components/common';
import { t } from '../../../i18n';
import { fmtNumber } from '../../../lib/format';
import { LOYALTY_PATHS } from '../../../lib/loyalty';
import { moduleOn } from '../../../lib/modules';
import { can, type PermissionKey, scopeOf } from '../../../lib/permissions';
import { useAccess } from '../../../lib/session';
import { chosenState, type ChosenReason } from './chosenMembers';
import type { PickedMember } from './MemberPicker';

/** Kampanya en çok 200, bildirim en çok 1000 üye alır (sunucunun sınırı). */
const PROMO_MAX = 200;
const NOTIFY_MAX = 1000;

/** Listedeki üyeleri seçili olarak indirim ya da bildirim taslağına taşır; burada hiçbir şey kaydedilmez, gönderilmez. */
export function ReachMembers({ businessId, reason, total, load }: { businessId: string; reason: ChosenReason; total: number; /** Listenin ilk `max` üyesi. */ load(max: number): Promise<PickedMember[]> }) {
  const { data: access } = useAccess();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  // İki sayfa da işletmenin bütününde yetki ister; yetkisi tek şubede olana açılmaz. Bildirimde üye seçmek ayrıca sadakat yönetimi ister.
  const whole = (key: PermissionKey) => can(access, key) && scopeOf(access, key) !== 'BRANCH';
  const discount = whole('POS_MANAGE') && moduleOn(access, 'POS');
  const notify = whole('MOBILE_NOTIFY') && whole('LOYALTY_MANAGE') && moduleOn(access, 'LOYALTY');
  // Liste okunurken başka sayfaya geçen kişi oradan alınmaz.
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  if (!total || (!discount && !notify)) return null;
  const go = async (to: string, max: number) => {
    setBusy(true);
    setError(null);
    try {
      const members = await load(max);
      if (here.current) void navigate(to, { state: chosenState({ businessId, reason, members: members.slice(0, max).map(({ id, name, code }) => ({ id, name, code })) }) });
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };
  return (
    <Stack spacing={1}>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
        {discount && <Button variant="outlined" disabled={busy} onClick={() => void go(`/panel/satis-ekrani/promosyonlar?isletme=${businessId}`, PROMO_MAX)}>{t('İndirim tanımla')}</Button>}
        {notify && <Button variant="outlined" disabled={busy} onClick={() => void go(`${LOYALTY_PATHS.app}?isletme=${businessId}&sekme=bildirimler`, NOTIFY_MAX)}>{t('Bildirim hazırla')}</Button>}
        <Typography variant="body2" color="text.secondary">{t('Bu üyeler seçili taslak açılır; siz kaydetmeden uygulanmaz, gönderilmez.')}</Typography>
      </Stack>
      {discount && total > PROMO_MAX && <Typography variant="body2" color="text.secondary">{t('İndirim bir seferde listenin ilk {n} üyesine tanımlanır.', { n: fmtNumber(PROMO_MAX) })}</Typography>}
      {notify && total > NOTIFY_MAX && <Typography variant="body2" color="text.secondary">{t('Bildirim bir seferde listenin ilk {n} üyesine hazırlanır.', { n: fmtNumber(NOTIFY_MAX) })}</Typography>}
      <ErrorAlert error={error} />
    </Stack>
  );
}
