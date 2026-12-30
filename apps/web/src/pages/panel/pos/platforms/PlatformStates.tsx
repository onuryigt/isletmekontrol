/** Bağlı platformların satır listesi; seçilen satırlarda toplu işlem. */
import { Alert, Box, Button, Checkbox, Chip, Grid, Link, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, type Theme, Typography, useMediaQuery } from '@mui/material';
import { useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { EmptyState } from '../../../../components/common';
import { ResponsiveTable } from '../../../../components/ResponsiveTable';
import { FilterRow, KEEP_VISIBLE, SectionCard, StatTile } from '../../../../components/ui';
import { t } from '../../../../i18n';
import { connectedRows, platformLabel, type PlatformOverview, type PlatformRow, STATE_LABEL, totalsByCurrency } from '../../../../lib/deliveryPlatforms';
import { fmtMoney, fmtNumber } from '../../../../lib/format';
import { POS_PATHS } from '../../../../lib/posPanel';
import { type PlatformAction, PlatformChangeDialog } from './PlatformChangeDialog';

const SETTINGS = '/panel/satis-ekrani/paket/ayarlar';
const settingsLink = (branchId: string) => `${SETTINGS}?sube=${branchId}`;
const logLink = (r: PlatformRow) => `${POS_PATHS.deliveryPlatforms}?sekme=istekler&sube=${r.branchId}&platform=${r.platform}`;
const minutesText = (m: number | null) => (m == null ? '–' : t('{n} dk', { n: m }));

const StateChip = ({ r }: { r: PlatformRow }) => <Chip size="small" variant="outlined" color={r.state === 'OPEN' ? 'success' : 'default'} label={t(STATE_LABEL[r.state === 'OPEN' ? 'OPEN' : 'CLOSED'])} />;

export function PlatformStates({ data }: { data: PlatformOverview }) {
  const rows = useMemo(() => connectedRows(data.branches), [data.branches]);
  const [search, setSearch] = useState('');
  const [platform, setPlatform] = useState('');
  const [state, setState] = useState('');
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [action, setAction] = useState<{ kind: PlatformAction; targets: PlatformRow[] } | null>(null);
  const narrow = useMediaQuery((th: Theme) => th.breakpoints.down('md'));

  const multi = new Set(data.branches.map((b) => b.businessId)).size > 1;
  const branchText = (b: { branchName: string; businessName: string }) => (multi ? `${b.businessName} · ${b.branchName}` : b.branchName);
  const needle = search.trim().toLocaleLowerCase('tr');
  const shown = rows.filter((r) => (!platform || r.platform === platform) && (!state || r.state === state) && (!needle || branchText(r).toLocaleLowerCase('tr').includes(needle)));
  // Süzgeçle gizlenen satır seçili kalsa da işleme girmez.
  const targets = shown.filter((r) => picked.has(r.key));
  const all = shown.length > 0 && targets.length === shown.length;
  const toggle = (keys: string[], on: boolean) =>
    setPicked((old) => {
      const next = new Set(old);
      for (const k of keys) {
        if (on) next.add(k);
        else next.delete(k);
      }
      return next;
    });
  const toggleAll = () => toggle(shown.map((r) => r.key), !all);

  if (!rows.length) {
    return (
      <EmptyState
        title={t('Bağlı yemek platformu yok')}
        text={t('Bir şubede platformu bağlayınca burada görünür.')}
        action={
          <Button component={RouterLink} to={SETTINGS} variant="contained">
            {t('Teslimat ayarlarını aç')}
          </Button>
        }
      />
    );
  }
  const none = data.branches.filter((b) => b.platforms.every((p) => p.state === 'NONE'));
  const sum = (k: 'orders' | 'waiting' | 'cancelled') => fmtNumber(shown.reduce((n, r) => n + r[k], 0));
  const label = t('Şubelerin yemek platformları');
  const rowName = (r: PlatformRow) => t('{sube}, {platform}', { sube: branchText(r), platform: platformLabel(r.platform) });
  const links = (r: PlatformRow) => (
    <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: { xs: 'wrap', lg: 'nowrap' }, justifyContent: { md: 'flex-end' } }}>
      {data.requestLog && (
        <Button size="small" sx={{ minHeight: 44, whiteSpace: 'nowrap' }} component={RouterLink} to={logLink(r)} aria-label={t('{ad}: istek kaydı', { ad: rowName(r) })}>
          {t('İstek kaydı')}
        </Button>
      )}
      <Button size="small" sx={{ minHeight: 44 }} component={RouterLink} to={`${POS_PATHS.deliveryPlatforms}?sekme=eslemeler&sube=${r.branchId}&platform=${r.platform}`} aria-label={t('{ad}: eşlemeler', { ad: rowName(r) })}>
        {t('Eşlemeler')}
      </Button>
      <Button size="small" sx={{ minHeight: 44 }} component={RouterLink} to={settingsLink(r.branchId)} aria-label={t('{ad}: şube ayarları', { ad: rowName(r) })}>
        {t('Ayarlar')}
      </Button>
    </Stack>
  );
  return (
    <>
      <Grid container spacing={2} sx={{ mb: 2 }} data-tour="g-platform-ozet">
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={t('Açık|platform')} value={`${fmtNumber(shown.filter((r) => r.state === 'OPEN').length)} / ${fmtNumber(shown.length)}`} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={t('Onay bekleyen')} value={sum('waiting')} note={t('Önceki günler dahil')} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={t('Bugünkü sipariş')} value={sum('orders')} note={t('İptal ve ret: {n}', { n: sum('cancelled') })} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile
            label={t('Bugünkü tutar')}
            value={totalsByCurrency(shown).map((x) => (
              <Box component="span" key={x.currency} sx={{ display: 'block' }}>
                {fmtMoney(x.total, x.currency)}
              </Box>
            ))}
          />
        </Grid>
      </Grid>
      <SectionCard title={label} subtitle={t('Sayılar her şubenin kendi iş günündendir. Liste dakikada bir yenilenir.')}>
        <FilterRow direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }}>
          <TextField {...KEEP_VISIBLE} size="small" label={t('Şube ara')} value={search} onChange={(e) => setSearch(e.target.value)} />
          <TextField select size="small" label={t('Platform')} value={platform} onChange={(e) => setPlatform(e.target.value)} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
            <MenuItem value="">{t('Hepsi')}</MenuItem>
            {[...new Set(rows.map((r) => r.platform))].map((p) => (
              <MenuItem key={p} value={p}>
                {platformLabel(p)}
              </MenuItem>
            ))}
          </TextField>
          <TextField select size="small" label={t('Durum')} value={state} onChange={(e) => setState(e.target.value)} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
            <MenuItem value="">{t('Hepsi')}</MenuItem>
            <MenuItem value="OPEN">{t(STATE_LABEL.OPEN)}</MenuItem>
            <MenuItem value="CLOSED">{t(STATE_LABEL.CLOSED)}</MenuItem>
          </TextField>
        </FilterRow>
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mb: 1.5 }} role="group" aria-label={t('Seçilenlere uygula')} data-tour="g-platform-toplu">
          {narrow && shown.length > 0 && (
            <Button sx={{ minHeight: 44 }} onClick={toggleAll}>
              {all ? t('Seçimi kaldır') : t('Görünenlerin hepsini seç')}
            </Button>
          )}
          <Typography variant="body2" color="text.secondary" aria-live="polite" sx={{ marginInlineEnd: 1 }}>
            {targets.length ? t('Seçili satır: {n}', { n: targets.length }) : t('Değiştirmek için satır seçin.')}
          </Typography>
          <Button variant="outlined" sx={{ minHeight: 44 }} disabled={!targets.length} onClick={() => setAction({ kind: 'open', targets })}>
            {t('Aç|platform')}
          </Button>
          <Button variant="outlined" sx={{ minHeight: 44 }} disabled={!targets.length} onClick={() => setAction({ kind: 'close', targets })}>
            {t('Kapat|platform')}
          </Button>
          <Button variant="outlined" sx={{ minHeight: 44 }} disabled={!targets.length} onClick={() => setAction({ kind: 'minutes', targets })}>
            {t('Hazırlama süresi')}
          </Button>
        </Stack>
        <ResponsiveTable
          label={label}
          narrow={narrow}
          rows={shown}
          rowKey={(r) => r.key}
          empty={t('Bu süzgece uyan platform yok')}
          card={(r) => ({
            label: rowName(r),
            title: platformLabel(r.platform),
            subtitle: branchText(r),
            amount: fmtMoney(r.total, r.currency),
            amountLabel: t('Bugünkü tutar'),
            badge: <StateChip r={r} />,
            select: { checked: picked.has(r.key), onChange: (on) => toggle([r.key], on), label: t('{ad} seç', { ad: rowName(r) }) },
            fields: [
              { label: t('Hazırlama süresi'), value: minutesText(r.minutes) },
              { label: t('Bugünkü sipariş'), value: fmtNumber(r.orders) },
              { label: t('İptal ve ret'), value: fmtNumber(r.cancelled) },
              { label: t('Onay bekleyen'), value: fmtNumber(r.waiting) },
            ],
            actions: links(r),
          })}
        >
          <TableContainer>
            <Table size="small" aria-label={label}>
              <TableHead>
                <TableRow>
                  <TableCell padding="checkbox">
                    <Checkbox checked={all} indeterminate={!all && targets.length > 0} disabled={!shown.length} onChange={toggleAll} slotProps={{ input: { 'aria-label': t('Görünenlerin hepsini seç') } }} />
                  </TableCell>
                  <TableCell>{t('Şube')}</TableCell>
                  <TableCell>{t('Platform')}</TableCell>
                  <TableCell>{t('Durum')}</TableCell>
                  <TableCell align="right">{t('Hazırlama süresi')}</TableCell>
                  <TableCell align="right">{t('Bugünkü sipariş')}</TableCell>
                  <TableCell align="right">{t('Bugünkü tutar')}</TableCell>
                  <TableCell align="right">{t('Onay bekleyen')}</TableCell>
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {shown.map((r) => (
                  <TableRow key={r.key} selected={picked.has(r.key)}>
                    <TableCell padding="checkbox">
                      <Checkbox checked={picked.has(r.key)} onChange={(_, on) => toggle([r.key], on)} slotProps={{ input: { 'aria-label': t('{ad} seç', { ad: rowName(r) }) } }} />
                    </TableCell>
                    <TableCell sx={{ overflowWrap: 'anywhere' }}>{branchText(r)}</TableCell>
                    <TableCell>{platformLabel(r.platform)}</TableCell>
                    <TableCell>
                      <StateChip r={r} />
                    </TableCell>
                    <TableCell align="right">{minutesText(r.minutes)}</TableCell>
                    <TableCell align="right">
                      {fmtNumber(r.orders)}
                      {r.cancelled > 0 && (
                        <Typography variant="body2" color="text.secondary">
                          {t('İptal ve ret: {n}', { n: r.cancelled })}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      {fmtMoney(r.total, r.currency)}
                    </TableCell>
                    <TableCell align="right">{fmtNumber(r.waiting)}</TableCell>
                    <TableCell align="right">{links(r)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </ResponsiveTable>
        {none.length > 0 && (
          <Alert severity="info" sx={{ mt: 2 }}>
            {t('Platform bağlı olmayan şubeler:')}{' '}
            {none.map((b, i) => (
              <Box component="span" key={b.branchId}>
                {i > 0 && ', '}
                <Link component={RouterLink} to={settingsLink(b.branchId)}>
                  {branchText(b)}
                </Link>
              </Box>
            ))}
          </Alert>
        )}
      </SectionCard>
      {action && (
        <PlatformChangeDialog
          kind={action.kind}
          targets={action.targets}
          prepMinutes={data.prepMinutes}
          maxRows={data.maxRows}
          branchText={(id) => branchText(data.branches.find((b) => b.branchId === id) ?? { branchName: '', businessName: '' })}
          onDone={(left) => {
            setAction(null);
            // Yapılamayan satırlar seçili kalır; yeniden denemek için aranmaz.
            if (left) setPicked(new Set(left));
          }}
        />
      )}
    </>
  );
}
