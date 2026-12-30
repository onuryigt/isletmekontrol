/**
 * Üye kartında hediye kartı ve bonus bakiye. Ayrı bir bonus cüzdanı yoktur: bonus, üyenin
 * telefonuna kayıtlı hediye kartına bedelsiz bakiye olarak yazılır. Kartı olmayan üyeye üye
 * kart koduyla kart açılır; kasada ödeme alırken üyenin kart kodunu yazmak yeter.
 */
import { Alert, Box, Button, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { StatusBadge } from '../../../components/ui';
import { t } from '../../../i18n';
import { LEDGER_READERS } from '../../../lib/ledger';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { cardNo, GIFT_INVALIDATE, GIFT_ROOT, GIFT_STATE, type GiftBatch, type GiftCard, useGiftCards, useGiftGroups } from '../../../lib/giftCards';
import type { MemberDetail } from '../../../lib/loyalty';
import { moduleOn } from '../../../lib/modules';
import { canAny } from '../../../lib/permissions';
import { useAccountMutation, useOnce } from '../../../lib/queries';
import { useRequestId } from '../../../lib/requestId';
import { useAccess } from '../../../lib/session';
import { GrantDialog } from '../finance/gift/GroupDialogs';

const digits = (v: string | null) => (v ?? '').replace(/\D/g, '').slice(-10);

export function MemberGiftCards({ member: m, currency }: { member: MemberDetail; currency?: string }) {
  const { data: access } = useAccess();
  const on = moduleOn(access, 'FINANCE') && canAny(access, LEDGER_READERS);
  const phone = digits(m.phone);
  const groups = useGiftGroups(on ? m.businessId : undefined, false);
  const cards = useGiftCards({ businessId: on && phone.length === 10 ? m.businessId : undefined, q: `0${phone}` });
  const [grant, setGrant] = useState<GiftCard | null>(null);
  const [picked, setPicked] = useState('');
  const requestId = useRequestId();
  const open = useAccountMutation((api, body: object) => api.post<GiftBatch>(`${GIFT_ROOT}/cards/import`, { requestId: requestId(body), ...body }), GIFT_INVALIDATE);
  const once = useOnce(open);
  // Günlük kartın bakiyesi her gün yenilenir; bonus orada ertesi güne kalmaz.
  const usable = (groups.data?.items ?? []).filter((g) => g.dailyAmount === null);
  if (!on || !usable.length) return null;
  const mine = (cards.data?.items ?? []).filter((c) => digits(c.phone) === phone);
  const groupId = picked || usable[0].id;
  const canManage = !!groups.data?.canManage;
  return (
    <Box component="section" aria-labelledby="member-gift">
      <Typography variant="subtitle2" component="h3" id="member-gift">{t('Hediye kartı ve bonus bakiye')}</Typography>
      {!phone && <Alert severity="info" sx={{ mt: 1 }}>{t('Kart üyeye telefonuyla bağlanır. Önce üyenin cep telefonunu yazın.')}</Alert>}
      <ErrorAlert error={groups.error ?? cards.error ?? open.error} />
      <Stack component="ul" spacing={1} sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }}>
        {mine.map((c) => (
          <Stack key={c.id} component="li" direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Typography variant="body2" fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{c.groupName} · {cardNo(c.number)}</Typography>
              {c.expiresOn && <Typography variant="caption" color="text.secondary">{t('Son gün')}: {fmtDate(c.expiresOn)}</Typography>}
            </Box>
            {c.state !== 'ACTIVE' && <StatusBadge status={GIFT_STATE[c.state].status} label={t(GIFT_STATE[c.state].label)} />}
            <Typography variant="body2" sx={{ whiteSpace: 'nowrap' }}>{fmtMoney(c.balance, currency)}</Typography>
            {canManage && c.state === 'ACTIVE' && c.dailyAmount === null && <Button size="small" onClick={() => setGrant(c)}>{t('Bakiye ver')}</Button>}
          </Stack>
        ))}
      </Stack>
      {!!phone && cards.data && !mine.length && (
        <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap" sx={{ mt: 1 }}>
          <Typography variant="body2" color="text.secondary">{t('Üyenin kartı yok.')}</Typography>
          {canManage && usable.length > 1 && (
            <TextField select size="small" label={t('Kart grubu')} value={groupId} onChange={(e) => setPicked(e.target.value)} sx={{ minWidth: 160 }}>
              {usable.map((g) => <MenuItem key={g.id} value={g.id}>{g.name}</MenuItem>)}
            </TextField>
          )}
          {canManage && <Button size="small" disabled={open.isPending} onClick={() => once({ groupId, cards: [{ number: m.code, holderName: m.name, phone: m.phone }] })}>{t('Üyeye kart aç')}</Button>}
        </Stack>
      )}
      {grant && <GrantDialog group={{ id: grant.groupId, name: grant.groupName }} card={{ id: grant.id, label: cardNo(grant.number) }} onClose={() => setGrant(null)} />}
    </Box>
  );
}
