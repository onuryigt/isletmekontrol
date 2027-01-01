/**
 * Uzun süredir kullanılmayan erişim (docs/sozlesme/kullanilmayan-erisim.md): aylardır hiç hareketi olmayan ama
 * girişi açık kişiler. Erişimi kişinin kendi sayfasından yönetici kapatır; burası yalnız hatırlatır.
 */
import { Box, Button, Card, Link, Stack, Typography } from '@mui/material';
import { useId, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ErrorAlert } from '../../../components/common';
import { t } from '../../../i18n';
import { isOldServer } from '../../../lib/accountCollection';
import { fmtDate } from '../../../lib/format';
import { useAccountMutation, useAccountQuery } from '../../../lib/queries';

/** Açılmadan gösterilen kişi sayısı. */
const FIRST = 2;
const touch = { minHeight: 44 };

export interface IdlePerson {
  membershipId: string;
  personName: string;
  roleName: string;
  unitNames: string[];
  till: boolean;
  lastAt: string | null;
  memberSince: string;
  wide: boolean;
}
export interface IdleList { days: number; items: IdlePerson[] }

export function IdleAccess() {
  const id = useId();
  const [all, setAll] = useState(false);
  const q = useAccountQuery<IdleList>('members', '/members/idle', true, ['idle']);
  const keep = useAccountMutation((api, membershipId: string) => api.post(`/members/${membershipId}/idle/keep`), ['members']);
  if (q.error) return isOldServer(q.error) ? null : <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />;
  const items = q.data?.items ?? [];
  if (!items.length) return null;
  return (
    <Card component="section" aria-labelledby={id} sx={{ p: 2, mb: 2 }}>
      <Typography id={id} variant="subtitle1" component="h2">{t('Uzun süredir kullanılmayan erişim: {n}', { n: items.length })}</Typography>
      <Typography variant="body2" color="text.secondary">{t('Bu kişilerin girişi açık ama en az {n} gündür girişi, mesaisi ya da vardiyası yok. Ayrıldıysa ayrılışını kaydedin; girişi kapanır, geçmişi kalır.', { n: q.data!.days })}</Typography>
      <ErrorAlert error={keep.error} />
      <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }}>
        {(all ? items : items.slice(0, FIRST)).map((p) => (
          <Box component="li" key={p.membershipId} sx={{ py: 1, borderTop: 1, borderColor: 'divider', overflowWrap: 'anywhere' }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" useFlexGap flexWrap="wrap" sx={{ columnGap: 2 }}>
              <Link component={RouterLink} to={`/panel/kisiler/${p.membershipId}?sekme=hesap`} sx={{ fontWeight: 600, display: 'inline-flex', alignItems: 'center', ...touch }}><bdi>{p.personName}</bdi></Link>
              <Button disabled={keep.isPending} onClick={() => keep.mutate(p.membershipId, { onError: () => void q.refetch() })} aria-label={t('{ad}: erişimi kalsın', { ad: p.personName })} sx={{ ...touch, mx: -1 }}>{t('Erişimi kalsın')}</Button>
            </Stack>
            <Typography variant="body2" color="text.secondary">{[p.roleName, ...p.unitNames].map((x, i) => <span key={i}>{i > 0 && ' · '}<bdi>{x}</bdi></span>)}</Typography>
            <Typography variant="body2">
              {p.lastAt ? t('Son hareketi: {tarih}.', { tarih: fmtDate(p.lastAt) }) : p.till ? t('Kasaya hiç girmemiş; {tarih} günü eklendi.', { tarih: fmtDate(p.memberSince) }) : t('Kayıtlı hareketi yok; {tarih} günü eklendi.', { tarih: fmtDate(p.memberSince) })}
              {p.wide && <Box component="span" sx={{ color: 'error.main', fontWeight: 600 }}>{' '}{t('Yönetici yetkileri var.')}</Box>}
            </Typography>
          </Box>
        ))}
      </Box>
      {items.length > FIRST && <Button onClick={() => setAll(!all)} aria-expanded={all} sx={{ ...touch, ml: -1 }}>{all ? t('Daha az göster') : t('Tümünü göster ({n})', { n: items.length })}</Button>}
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{t('“Erişimi kalsın” denen kişi altı ay sorulmaz.')}</Typography>
    </Card>
  );
}
