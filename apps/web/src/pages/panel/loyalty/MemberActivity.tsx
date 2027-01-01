/** Üyenin paket ve hediye kartı hareketleri (docs/sozlesme/uye-raporlari.md, son bölüm). */
import { Box, Button, Card, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { filterRowSx, StatusBadge } from '../../../components/ui';
import { t, signMark } from '../../../i18n';
import { fmtDate, fmtDateTime, fmtMoney, fmtNumber } from '../../../lib/format';
import { ACTIVITY_LABEL, type ActivityType, type MemberActivity, useMemberActivity } from '../../../lib/loyalty';
import { NUM } from '../finance/ledgerCommon';

const PAGE = 50;
const signed = (n: number, text: (n: number) => string) => `${n < 0 ? signMark('−') : signMark('+')}${text(Math.abs(n))}`;
const rights = (n: number) => signed(n, (x) => t('{n} hak', { n: fmtNumber(x) }));

/** Paket satışında alınan para, kartta bakiyenin değişimi. */
const money = (r: MemberActivity, currency?: string) => (r.amount === null ? '–' : r.type === 'PACKAGE_SALE' ? fmtMoney(r.amount, currency) : signed(r.amount, (x) => fmtMoney(x, currency)));
const subject = (r: MemberActivity) => [r.name, r.product, r.ticketNumber ? `#${r.ticketNumber}` : null].filter(Boolean).join(' · ');

export function MemberActivitySection({ period, memberId, q, onAllMembers, currency, enabled }: { period: { businessId?: string; branchId?: string; from: string; to: string }; memberId?: string; q?: string; onAllMembers: () => void; currency?: string; enabled: boolean }) {
  const [type, setType] = useState('');
  const [offset, setOffset] = useState(0);
  const filter = { ...period, memberId, q, type };
  // Süzgeç değişince ilk sayfaya dönülür.
  const scope = JSON.stringify(filter);
  const [seen, setSeen] = useState(scope);
  if (seen !== scope) {
    setSeen(scope);
    setOffset(0);
  }
  const list = useMemberActivity({ ...filter, limit: PAGE, offset: seen === scope ? offset : 0 }, enabled);
  const d = enabled ? list.data : undefined;
  const types = (Object.keys(ACTIVITY_LABEL) as ActivityType[]).filter((k) => d?.cards !== false || !k.startsWith('CARD_'));
  const back = <StatusBadge status="info" label={t('Geri alındı')} />;
  return (
    <>
      <Stack direction="row" spacing={1.5} alignItems="center" useFlexGap flexWrap="wrap" sx={{ mb: 2, ...filterRowSx }}>
        <TextField select size="small" label={t('İşlem')} value={type} onChange={(e) => setType(e.target.value)} sx={{ minWidth: 180 }}>
          <MenuItem value="">{t('Hepsi')}</MenuItem>
          {types.map((k) => <MenuItem key={k} value={k}>{t(ACTIVITY_LABEL[k])}</MenuItem>)}
        </TextField>
        {memberId && <Button onClick={onAllMembers}>{t('Bütün üyeleri göster')}</Button>}
      </Stack>
      {enabled && list.isPending && <Loading />}
      <ErrorAlert error={list.error} />
      {d && (
        <>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            {fmtDate(d.from)} – {fmtDate(d.to)} · {t('{n} hareket', { n: fmtNumber(d.total) })}
          </Typography>
          {d.items.length === 0 ? (
            <EmptyState title={t('Bu aralıkta hareket yok')} />
          ) : (
            <ResponsiveTable
              label={t('Paket ve hediye kartı hareketleri')}
              rows={d.items}
              rowKey={(r) => r.id}
              card={(r) => ({
                title: r.memberName,
                subtitle: fmtDateTime(r.at),
                amount: r.amount === null && r.quantity !== null ? rights(r.quantity) : money(r, currency),
                badge: r.reversed ? back : undefined,
                fields: [
                  { label: t('İşlem'), value: t(ACTIVITY_LABEL[r.type]) },
                  { label: t('Paket ya da kart'), value: subject(r) },
                  r.quantity !== null && r.amount !== null && { label: t('Hak'), value: rights(r.quantity) },
                  r.balanceAfter !== null && { label: t('Kalan bakiye'), value: fmtMoney(r.balanceAfter, currency) },
                  !!r.branchName && { label: t('Şube'), value: r.branchName },
                  !!r.note && { label: t('Not'), value: r.note },
                ],
              })}
            >
              <TableContainer component={Card}>
                <Table size="small" aria-label={t('Paket ve hediye kartı hareketleri')}>
                  <TableHead>
                    <TableRow>
                      <TableCell>{t('Zaman')}</TableCell>
                      <TableCell>{t('Üye')}</TableCell>
                      <TableCell>{t('İşlem')}</TableCell>
                      <TableCell align="right">{t('Hak')}</TableCell>
                      <TableCell align="right">{t('Tutar')}</TableCell>
                      <TableCell align="right" sx={{ display: { xs: 'none', md: 'table-cell' } }}>{t('Kalan bakiye')}</TableCell>
                      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{t('Şube')}</TableCell>
                      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{t('Giren|kişi')}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {d.items.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(r.at)}</TableCell>
                        <TableCell>{r.memberName}</TableCell>
                        <TableCell>
                          {t(ACTIVITY_LABEL[r.type])}
                          {r.reversed && <Box component="span" sx={{ ml: 1 }}>{back}</Box>}
                          <Typography variant="caption" color="text.secondary" component="div" sx={{ overflowWrap: 'anywhere' }}>{subject(r)}</Typography>
                          {r.note && <Typography variant="caption" color="text.secondary" component="div">{r.note}</Typography>}
                        </TableCell>
                        <TableCell align="right" sx={NUM}>{r.quantity === null ? '–' : rights(r.quantity)}</TableCell>
                        <TableCell align="right" sx={NUM}>{money(r, currency)}</TableCell>
                        <TableCell align="right" sx={{ ...NUM, display: { xs: 'none', md: 'table-cell' } }}>{r.balanceAfter === null ? '–' : fmtMoney(r.balanceAfter, currency)}</TableCell>
                        <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{r.branchName ?? '–'}</TableCell>
                        <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{r.byName ?? '–'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </ResponsiveTable>
          )}
          {d.total > PAGE && (
            <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap" sx={{ mt: 1 }}>
              <Button disabled={!offset} onClick={() => setOffset(Math.max(0, offset - PAGE))}>{t('Önceki')}</Button>
              <Typography variant="body2" color="text.secondary">{t('{ilk}–{son} / {toplam}', { ilk: fmtNumber(offset + 1), son: fmtNumber(Math.min(offset + PAGE, d.total)), toplam: fmtNumber(d.total) })}</Typography>
              <Button disabled={offset + PAGE >= d.total} onClick={() => setOffset(offset + PAGE)}>{t('Sonraki')}</Button>
            </Stack>
          )}
        </>
      )}
    </>
  );
}
