/** Platforma giden isteklerin kaydı: sipariş neden gelmedi, onay neden gitmedi. */
import { Alert, Box, Button, Chip, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TablePagination, TableRow, TextField, type Theme, Typography, useMediaQuery } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert } from '../../../../components/common';
import { ResponsiveTable } from '../../../../components/ResponsiveTable';
import { DateRangeField } from '../../../../components/table/DateRangeField';
import { useUrlFilters } from '../../../../components/table/useUrlFilters';
import { filterRowSx, SectionCard } from '../../../../components/ui';
import { t } from '../../../../i18n';
import { COURIERS, platformLabel, type PlatformBranch, type PlatformRequest, usePlatformRequests } from '../../../../lib/deliveryPlatforms';
import { shiftDay } from '../../../../lib/finance';
import { dayKey, fmtDateTime, fmtNumber, timeOf } from '../../../../lib/format';
import { todayKey } from '../../../../lib/personnel';

const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

/** "14 kez, 12.00 - 12.07"; gün değiştiyse iki uç da günüyle yazılır. */
function whenText(r: PlatformRequest) {
  if (r.repeats < 2) return fmtDateTime(r.lastAt);
  const end = dayKey(new Date(r.firstAt)) === dayKey(new Date(r.lastAt)) ? timeOf(r.lastAt) : fmtDateTime(r.lastAt);
  return `${fmtDateTime(r.firstAt)} - ${end}`;
}
const duration = (ms: number) => (ms < 1000 ? t('{n} ms', { n: ms }) : t('{n} sn', { n: fmtNumber(ms / 1000, 1) }));

function Result({ r }: { r: PlatformRequest }) {
  return (
    <Stack spacing={0.5} alignItems="flex-start">
      <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap">
        <Chip size="small" variant="outlined" color={r.ok ? 'success' : 'error'} label={r.ok ? t('Başarılı') : t('Hata')} />
        {r.repeats > 1 && <Chip size="small" variant="outlined" label={t('{n} kez', { n: r.repeats })} />}
      </Stack>
      {r.reason && (
        <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
          {r.reason}
        </Typography>
      )}
    </Stack>
  );
}

export function PlatformRequestLog({ branches }: { branches: PlatformBranch[] }) {
  const today = todayKey();
  const { values: f, set, active } = useUrlFilters({
    from: { default: shiftDay(today, -29), valid: isDay },
    to: { default: today, valid: isDay },
    sube: { default: '', valid: (v) => branches.some((b) => b.branchId === v) },
    platform: { default: '' },
    tur: { default: '' },
    sonuc: { default: '', valid: (v) => ['ok', 'error'].includes(v) },
    siparis: { default: '' },
    sayfa: { default: '1', valid: (v) => /^[1-9]\d{0,4}$/.test(v) },
  });
  const [order, setOrder] = useState(f.siparis);
  const page = Number(f.sayfa);
  const q = usePlatformRequests({ from: f.from, to: f.to, branchId: f.sube, platform: f.platform, kind: f.tur, result: f.sonuc, order: f.siparis, page });
  const narrow = useMediaQuery((th: Theme) => th.breakpoints.down('md'));
  const change = (patch: Partial<typeof f>) => set({ sayfa: null, ...patch });
  const multi = new Set(branches.map((b) => b.businessId)).size > 1;
  const platforms = [...new Set(branches.flatMap((b) => b.platforms.map((p) => p.platform))), ...COURIERS];
  const kinds = q.data?.kinds ?? [];
  const stale = q.isPlaceholderData;
  const label = t('İstek kaydı');
  const selectSlots = { select: { displayEmpty: true }, inputLabel: { shrink: true } };
  const searchOrder = () => change({ siparis: order.trim() });
  return (
    <SectionCard title={label} subtitle={t('Sipariş neden gelmedi, onay neden gitmedi: platforma giden her isteğin saati ve sonucu. En yenisi üstte.')}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2, ...filterRowSx }}>
        <DateRangeField value={{ from: f.from, to: f.to }} onChange={(r) => change(r)} maxDays={q.data?.retentionDays ?? 30} />
        {branches.length > 1 && (
          <TextField select size="small" label={t('Şube')} value={f.sube} onChange={(e) => change({ sube: e.target.value })} slotProps={selectSlots}>
            <MenuItem value="">{t('Bütün şubeler')}</MenuItem>
            {branches.map((b) => (
              <MenuItem key={b.branchId} value={b.branchId}>
                {multi ? `${b.businessName} · ${b.branchName}` : b.branchName}
              </MenuItem>
            ))}
          </TextField>
        )}
        <TextField select size="small" label={t('Platform')} value={platforms.includes(f.platform) ? f.platform : ''} onChange={(e) => change({ platform: e.target.value })} slotProps={selectSlots}>
          <MenuItem value="">{t('Hepsi')}</MenuItem>
          {platforms.map((p) => (
            <MenuItem key={p} value={p}>
              {platformLabel(p)}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label={t('İstek türü')} value={kinds.some((k) => k.kind === f.tur) ? f.tur : ''} onChange={(e) => change({ tur: e.target.value })} slotProps={selectSlots}>
          <MenuItem value="">{t('Hepsi')}</MenuItem>
          {kinds.map((k) => (
            <MenuItem key={k.kind} value={k.kind}>
              {k.label}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label={t('Sonuç')} value={f.sonuc} onChange={(e) => change({ sonuc: e.target.value })} slotProps={selectSlots}>
          <MenuItem value="">{t('Hepsi')}</MenuItem>
          <MenuItem value="error">{t('Hata')}</MenuItem>
          <MenuItem value="ok">{t('Başarılı')}</MenuItem>
        </TextField>
        <Stack
          component="form"
          direction="row"
          spacing={1}
          onSubmit={(e) => {
            e.preventDefault();
            searchOrder();
          }}
        >
          <TextField size="small" label={t('Platform sipariş no')} value={order} onChange={(e) => setOrder(e.target.value)} slotProps={{ htmlInput: { maxLength: 100 } }} sx={{ flex: 1 }} />
          <Button type="submit" variant="outlined">
            {t('Ara')}
          </Button>
        </Stack>
        {active > 0 && (
          <Button
            onClick={() => {
              setOrder('');
              set({ from: null, to: null, sube: null, platform: null, tur: null, sonuc: null, siparis: null, sayfa: null });
            }}
          >
            {t('Süzgeçleri temizle')}
          </Button>
        )}
      </Stack>
      {q.data && !stale && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          {t('Kayıt: {n}', { n: fmtNumber(q.data.total) })} · {t('Hatalı: {n}', { n: fmtNumber(q.data.errors) })}
        </Typography>
      )}
      {q.isError && q.data && <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />}
      <Box sx={{ opacity: stale ? 0.6 : 1 }} aria-busy={q.isFetching}>
        <ResponsiveTable
          label={label}
          narrow={narrow}
          rows={q.data?.items ?? []}
          rowKey={(r) => r.id}
          loading={q.isPending}
          error={q.data ? null : q.error}
          onRetry={() => void q.refetch()}
          empty={t('Bu süzgece uyan istek yok')}
          card={(r) => ({
            title: r.kindLabel,
            subtitle: `${platformLabel(r.platform)} · ${r.branchName}`,
            badge: <Result r={r} />,
            tone: r.ok ? undefined : 'error',
            fields: [
              { label: t('Zaman'), value: whenText(r) },
              r.orders.length > 0 && { label: t('Platform sipariş no'), value: r.orders.join(', ') },
              { label: t('Yanıt süresi'), value: duration(r.durationMs) },
            ],
          })}
        >
          <TableContainer>
            <Table size="small" aria-label={label}>
              <TableHead>
                <TableRow>
                  <TableCell>{t('Zaman')}</TableCell>
                  <TableCell>{t('Şube')}</TableCell>
                  <TableCell>{t('Platform')}</TableCell>
                  <TableCell>{t('İstek türü')}</TableCell>
                  <TableCell>{t('Sonuç')}</TableCell>
                  <TableCell>{t('Platform sipariş no')}</TableCell>
                  <TableCell align="right">{t('Yanıt süresi')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {(q.data?.items ?? []).map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>{whenText(r)}</TableCell>
                    <TableCell sx={{ overflowWrap: 'anywhere' }}>{r.branchName}</TableCell>
                    <TableCell>{platformLabel(r.platform)}</TableCell>
                    <TableCell>{r.kindLabel}</TableCell>
                    <TableCell>
                      <Result r={r} />
                    </TableCell>
                    <TableCell sx={{ overflowWrap: 'anywhere' }}>{r.orders.join(', ') || '–'}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      {duration(r.durationMs)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </ResponsiveTable>
      </Box>
      {q.data && q.data.total > q.data.pageSize && (
        <TablePagination
          component="div"
          count={q.data.total}
          page={Math.min(page, Math.ceil(q.data.total / q.data.pageSize)) - 1}
          rowsPerPage={q.data.pageSize}
          rowsPerPageOptions={[q.data.pageSize]}
          onPageChange={(_, p) => set({ sayfa: String(p + 1) })}
          labelDisplayedRows={({ from, to, count: n }) => `${from}–${to} / ${n}`}
          slotProps={{ actions: { previousButton: { 'aria-label': t('Önceki sayfa') }, nextButton: { 'aria-label': t('Sonraki sayfa') } } }}
        />
      )}
      {q.data && (
        <Alert severity="info" sx={{ mt: 2 }}>
          {t('Kayıtlar {n} gün saklanır. Hatasız ve siparişsiz sorgular yazılmaz.', { n: q.data.retentionDays })}
        </Alert>
      )}
    </SectionCard>
  );
}
