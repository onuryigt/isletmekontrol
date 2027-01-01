/**
 * Yapay zekâ kredisi: bakiye (kalan, aylık, ek), kullanım geçmişi, süzgeçler
 * adreste, CSV/Excel indirme. Yalnızca AI_MANAGE.
 */
import DownloadIcon from '@mui/icons-material/Download';
import {
  Box,
  Button,
  Grid,
  Link,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TableSortLabel,
  TextField,
  Typography,
} from '@mui/material';
import { useMemo, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { FilterRow, Meter, SectionCard, StatTile } from '../../../components/ui';
import {
  AI_PATH,
  type AiCreditKind,
  type AiFeature,
  FEATURE_LABEL,
  fmtCredits,
  fmtSignedCredits,
  KIND_LABEL,
  type UsageFilter,
  type UsageItem,
  useAiOverview,
  usageQuery,
  useUsage,
} from '../../../lib/ai';
import { saveBlob } from '../../../lib/download';
import { addDays, dayKey, fmtDateTime, fmtNumber } from '../../../lib/format';
import { useSession } from '../../../lib/session';
import { AiCreditPurchase } from './AiCreditPurchase';
import { AiPackage } from './AiPackage';
import { creditState, CreditStateNote } from './CreditState';
import { t, tx } from '../../../i18n';

type Preset = 'bu-ay' | 'gecen-ay' | 'son-30' | 'son-90' | 'ozel';
const PRESETS: { key: Preset; label: string }[] = [
  { key: 'bu-ay', label: tx('Bu ay') },
  { key: 'gecen-ay', label: tx('Geçen ay') },
  { key: 'son-30', label: tx('Son 30 gün') },
  { key: 'son-90', label: tx('Son 90 gün') },
  { key: 'ozel', label: tx('Tarih seç') },
];

/** Hazır dönemin başlangıç ve bitiş günü. */
export function presetRange(p: Preset, now = new Date()): { from?: string; to?: string } {
  const first = new Date(now.getFullYear(), now.getMonth(), 1);
  if (p === 'bu-ay') return { from: dayKey(first), to: dayKey(now) };
  if (p === 'gecen-ay') {
    const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    return { from: dayKey(prev), to: dayKey(addDays(first, -1)) };
  }
  if (p === 'son-30') return { from: dayKey(addDays(now, -29)), to: dayKey(now) };
  if (p === 'son-90') return { from: dayKey(addDays(now, -89)), to: dayKey(now) };
  return {};
}

type SortKey = 'createdAt' | 'amount';

export function AiCreditsTab() {
  const overview = useAiOverview();
  const { api } = useSession();
  const [params, setParams] = useSearchParams();
  const preset = (PRESETS.find((p) => p.key === params.get('donem'))?.key ?? 'bu-ay') as Preset;
  const range = preset === 'ozel' ? { from: params.get('baslangic') ?? undefined, to: params.get('bitis') ?? undefined } : presetRange(preset);
  const filter: UsageFilter = {
    ...range,
    kind: params.get('hareket') ?? undefined,
    feature: params.get('ozellik') ?? undefined,
    membershipId: params.get('kisi') ?? undefined,
  };
  const usage = useUsage(filter);
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>({ key: 'createdAt', dir: 'desc' });
  const [exportError, setExportError] = useState<unknown>(null);
  const [exporting, setExporting] = useState(false);

  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };

  const rows = useMemo(() => {
    const items = [...(usage.data?.items ?? [])];
    items.sort((a, b) => {
      const d = sort.key === 'amount' ? a.amount - b.amount : a.createdAt.localeCompare(b.createdAt);
      return sort.dir === 'asc' ? d : -d;
    });
    return items;
  }, [usage.data, sort]);

  const download = async (format: 'csv' | 'xlsx') => {
    setExporting(true);
    setExportError(null);
    try {
      const q = usageQuery(filter);
      const out = await api.download(`/ai/usage/export${q ? `${q}&` : '?'}format=${format}`, `yapay-zeka-kredi.${format}`);
      saveBlob(out.blob, out.filename);
    } catch (err) {
      setExportError(err);
    } finally {
      setExporting(false);
    }
  };

  if (overview.isPending) return <Loading rows={4} />;
  if (overview.error) return <ErrorAlert error={overview.error} onRetry={() => overview.refetch()} />;
  const b = overview.data!.balance;
  const metered = creditState(overview.data!) === 'metered';
  const sortBy = (key: SortKey) => setSort((s) => ({ key, dir: s.key === key && s.dir === 'desc' ? 'asc' : 'desc' }));
  const u = usage.data;

  return (
    <Stack spacing={3}>
      <CreditStateNote overview={overview.data!} />
      <Grid container spacing={2}>
        <Grid size={{ xs: 12, sm: 4 }}>
          <StatTile label={t('Kalan kredi')} value={fmtCredits(b.balance)} trend={b.exhausted && metered ? 'bad' : 'neutral'} note={b.exhausted ? t('Bu ayın kredisi bitti') : !metered ? t('Yalnız menü ve şube kurulumunda düşer') : b.low ? t('Azaldı') : t('Dönem {donem}', { donem: b.period })} />
        </Grid>
        <Grid size={{ xs: 12, sm: 4 }}>
          <StatTile label={t('Aylık ücretsiz kredi')} value={`${b.monthly.used} / ${b.monthly.granted}`} note={t('{kredi} kaldı', { kredi: fmtCredits(b.monthly.remaining) })} />
          <Box sx={{ mt: 1 }}>
            <Meter value={b.monthly.used} max={Math.max(1, b.monthly.granted)} label={t('Aylık ücretsiz kredi kullanımı')} />
          </Box>
        </Grid>
        <Grid size={{ xs: 12, sm: 4 }}>
          <StatTile label={t('Ek kredi')} value={fmtCredits(b.extra)} note={t('Aydan aya devreder')} />
        </Grid>
      </Grid>

      <AiPackage usage />
      <AiCreditPurchase />
      {!!b.reserved && <Typography role="status" variant="body2">
        {t('Devam eden işlemler için {kredi} ayrıldı. Kalan kredi bu tutar düşüldükten sonraki bakiyedir.', { kredi: fmtCredits(b.reserved) })}
      </Typography>}
      <SectionCard
        title={t('Kullanım geçmişi')}
        subtitle={t('Her kredi hareketi: aylık yükleme, kullanım, düzeltme ve ay sonunda düşen kredi.')}
        action={
          <Stack direction="row" spacing={1}>
            <Button size="small" startIcon={<DownloadIcon />} disabled={exporting} onClick={() => download('csv')}>
              {t('CSV indir')}
            </Button>
            <Button size="small" startIcon={<DownloadIcon />} disabled={exporting} onClick={() => download('xlsx')}>
              {t('Excel indir')}
            </Button>
          </Stack>
        }
      >
        <ErrorAlert error={exportError} />
        <FilterRow direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ mb: 2 }} useFlexGap flexWrap="wrap">
          <TextField select size="small" label={t('Dönem')} value={preset} onChange={(e) => set({ donem: e.target.value === 'bu-ay' ? null : e.target.value })} sx={{ minWidth: 150 }}>
            {PRESETS.map((p) => (
              <MenuItem key={p.key} value={p.key}>
                {t(p.label)}
              </MenuItem>
            ))}
          </TextField>
          {preset === 'ozel' && (
            <>
              <TextField size="small" type="date" label={t('Başlangıç')} value={params.get('baslangic') ?? ''} onChange={(e) => set({ baslangic: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
              <TextField size="small" type="date" label={t('Bitiş')} value={params.get('bitis') ?? ''} onChange={(e) => set({ bitis: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
            </>
          )}
          <TextField select size="small" label={t('Hareket')} value={params.get('hareket') ?? ''} onChange={(e) => set({ hareket: e.target.value })} sx={{ minWidth: 150 }}>
            <MenuItem value="">{t('Hepsi')}</MenuItem>
            {(Object.keys(KIND_LABEL) as AiCreditKind[]).map((k) => (
              <MenuItem key={k} value={k}>
                {t(KIND_LABEL[k])}
              </MenuItem>
            ))}
          </TextField>
          <TextField select size="small" label={t('Özellik')} value={params.get('ozellik') ?? ''} onChange={(e) => set({ ozellik: e.target.value })} sx={{ minWidth: 170 }}>
            <MenuItem value="">{t('Hepsi')}</MenuItem>
            {(Object.keys(FEATURE_LABEL) as AiFeature[]).map((k) => (
              <MenuItem key={k} value={k}>
                {t(FEATURE_LABEL[k])}
              </MenuItem>
            ))}
          </TextField>
          <TextField select size="small" label={t('Kullanan')} value={params.get('kisi') ?? ''} onChange={(e) => set({ kisi: e.target.value })} sx={{ minWidth: 170 }}>
            <MenuItem value="">{t('Herkes')}</MenuItem>
            {filter.membershipId && !u?.people.some(p => p.id === filter.membershipId) &&
              <MenuItem value={filter.membershipId}>{t('Seçili kişi')}</MenuItem>}
            {(u?.people ?? []).map((p) => (
              <MenuItem key={p.id} value={p.id}>
                {p.name}
              </MenuItem>
            ))}
          </TextField>
        </FilterRow>
        <ErrorAlert error={usage.error} onRetry={() => usage.refetch()} />
        {usage.isPending ? (
          <Loading rows={3} />
        ) : rows.length === 0 ? (
          <EmptyState title={t('Bu süzgeçte kredi hareketi yok')} text={t('Hazır sorular kredi harcamadığı için burada görünmez.')} />
        ) : (
          <>
            <Stack direction="row" spacing={3} sx={{ mb: 1.5 }} useFlexGap flexWrap="wrap">
              <Typography variant="body2">
                {t('Harcanan:')}{' '}<b>{fmtCredits(u!.totals.used)}</b>
              </Typography>
              <Typography variant="body2">
                {t('Yüklenen:')}{' '}<b>{fmtCredits(u!.totals.granted)}</b>
              </Typography>
              <Typography variant="body2">
                {t('Düşen:')}{' '}<b>{fmtCredits(u!.totals.expired)}</b>
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {t('{n} hareket', { n: fmtNumber(u!.totals.count) })}
              </Typography>
            </Stack>
            <TableContainer>
              <Table size="small" aria-label={t('Kredi hareketleri')}>
                <TableHead>
                  <TableRow>
                    <TableCell sortDirection={sort.key === 'createdAt' ? sort.dir : false}>
                      <TableSortLabel active={sort.key === 'createdAt'} direction={sort.key === 'createdAt' ? sort.dir : 'desc'} onClick={() => sortBy('createdAt')}>
                        {t('Tarih')}
                      </TableSortLabel>
                    </TableCell>
                    <TableCell>{t('Hareket')}</TableCell>
                    <TableCell>{t('Kullanan')}</TableCell>
                    <TableCell align="right" sortDirection={sort.key === 'amount' ? sort.dir : false}>
                      <TableSortLabel active={sort.key === 'amount'} direction={sort.key === 'amount' ? sort.dir : 'desc'} onClick={() => sortBy('amount')}>
                        {t('Kredi')}
                      </TableSortLabel>
                    </TableCell>
                    <TableCell align="right">{t('Kalan')}</TableCell>
                    <TableCell>{t('Ayrıntı')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {rows.map((r: UsageItem) => (
                    <TableRow key={r.id} hover>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(r.createdAt)}</TableCell>
                      <TableCell>{r.kindLabel}</TableCell>
                      <TableCell>
                        {r.membershipId ? (
                          <Button size="small" sx={{ p: 0, minWidth: 0 }} onClick={() => set({ kisi: r.membershipId })}>
                            {r.personName ?? t('Kişi')}
                          </Button>
                        ) : (
                          (r.personName ?? '-')
                        )}
                      </TableCell>
                      <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                        {fmtSignedCredits(r.amount)}
                      </TableCell>
                      <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                        {r.balanceAfter}
                      </TableCell>
                      <TableCell>
                        {[r.featureLabel, r.model, r.note].filter(Boolean).join(' · ') || '-'}
                        {r.conversationId && (
                          <Link component={RouterLink} to={`${AI_PATH}?sekme=asistan&sohbet=${r.conversationId}`} sx={{ display: 'block' }}>{r.conversationTitle || t('Konuşmayı aç')}</Link>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
            {u!.truncated && (
              <Typography variant="caption" color="text.secondary">
                {t('İlk hareketler gösteriliyor; hepsi için dosyayı indirin.')}
              </Typography>
            )}
          </>
        )}
      </SectionCard>

      {u && (u.byPerson.length > 0 || u.byFeature.length > 0) && (
        <Grid container spacing={2}>
          <Grid size={{ xs: 12, md: 6 }}>
            <SectionCard title={t('Kişiye göre')}>
              <Table size="small" aria-label={t('Kişiye göre kredi')}>
                <TableBody>
                  {u.byPerson.map((p) => (
                    <TableRow key={p.membershipId}>
                      <TableCell>{p.personName}</TableCell>
                      <TableCell align="right">{t('{n} işlem', { n: fmtNumber(p.count) })}</TableCell>
                      <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                        {fmtCredits(p.credits)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </SectionCard>
          </Grid>
          <Grid size={{ xs: 12, md: 6 }}>
            <SectionCard title={t('Özelliğe göre')}>
              <Table size="small" aria-label={t('Özelliğe göre kredi')}>
                <TableBody>
                  {u.byFeature.map((f) => (
                    <TableRow key={f.feature}>
                      <TableCell>{f.label}</TableCell>
                      <TableCell align="right">{t('{n} kez', { n: fmtNumber(f.count) })}</TableCell>
                      <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                        {fmtCredits(f.credits)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </SectionCard>
          </Grid>
        </Grid>
      )}
    </Stack>
  );
}
