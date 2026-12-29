import { Box, Grid, Link, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ErrorAlert, Loading } from '../../../components/common';
import { SectionCard } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { t, tx } from '../../../i18n';
import { fmtChange, fmtDate, fmtMoneyWhole, fmtNumber } from '../../../lib/format';
import { type BranchMover, type BranchMovers, type PanoFilter, usePanoMovers } from '../../../lib/pano';

/** Sunucu 0–50 arası tam sayı alır; seçim bu tarayıcıda kalır. */
const FLAT_KEY = 'ik.panel.sube-sabit';
const FLAT_CHOICES = [0, 1, 2, 5, 10, 20];
function storedFlat(): number | null {
  try {
    const text = localStorage.getItem(FLAT_KEY);
    return text !== null && FLAT_CHOICES.includes(Number(text)) ? Number(text) : null;
  } catch {
    return null;
  }
}

const REASON: Record<BranchMovers['notCompared'][number]['reason'], string> = {
  NO_SALES_LAST_WEEK: tx('Geçen hafta satış yok'),
  NO_POSITIVE_BASE: tx('Önceki haftanın net satışı sıfır ya da eksi'),
  NO_SALES_PREVIOUS_WEEK: tx('Önceki hafta satış yok'),
  NO_SALES: tx('İki haftada da satış yok'),
};

function Movers({ title, rows, total, up, currency }: { title: string; rows: BranchMover[]; total: number; up: boolean; currency?: string | null }) {
  const ds = useDs();
  return (
    <Grid size={{ xs: 12, md: 6 }}>
      <Typography component="h3" variant="subtitle2" fontWeight={700}>{title}: {fmtNumber(total)}</Typography>
      <Box component="ul" aria-label={title} sx={{ listStyle: 'none', p: 0, m: 0 }}>
        {rows.map((r) => (
          <Stack component="li" key={r.id} direction="row" justifyContent="space-between" spacing={2} sx={{ py: 0.75 }}>
            <Box sx={{ minWidth: 0 }}>
              <Link component={RouterLink} to={`/panel?donem=lastWeek&sube=${r.id}`} underline="hover" color="text.primary" sx={{ fontSize: 14 }}>{r.name}</Link>
              <Typography variant="caption" component="p" color="text.secondary">
                {t('{tutar}, önceki hafta {onceki}', { tutar: fmtMoneyWhole(r.net, currency), onceki: fmtMoneyWhole(r.previousNet, currency) })}
              </Typography>
            </Box>
            <Typography sx={{ fontSize: 14, fontWeight: 600, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', color: up ? ds.good : ds.crit }}>{fmtChange(r.changePct)}</Typography>
          </Stack>
        ))}
      </Box>
      {total > rows.length && <Typography variant="caption" color="text.secondary">{t('Listede olmayan şube: {n}', { n: fmtNumber(total - rows.length) })}</Typography>}
    </Grid>
  );
}

/** Son biten haftada satışı artan ve düşen şubeler. Satışı olmayan şube düşmüş sayılmaz, nedeniyle yazılır. */
export function BranchMoversCard({ movers, filter, currency }: { movers: BranchMovers; filter: PanoFilter; currency?: string | null }) {
  const [picked, setPicked] = useState(storedFlat);
  const base = movers.flatPct;
  const flat = picked ?? base ?? 0;
  const other = base !== undefined && flat !== base;
  const q = usePanoMovers(filter, flat, other);
  const m = other ? q.data?.trend?.movers : movers;
  const choose = (value: number) => {
    setPicked(value);
    try {
      localStorage.setItem(FLAT_KEY, String(value));
    } catch {
      // Tarayıcı kaydetmezse seçim sayfa açıkken geçerlidir.
    }
  };
  const c = movers.comparison;
  const rest = m ? [
    m.unchangedCount > 0 && t('Aynı kalan şube: {n}', { n: fmtNumber(m.unchangedCount) }),
    m.notComparedCount > 0 && t('Karşılaştırılamayan şube: {n}', { n: fmtNumber(m.notComparedCount) }),
  ].filter(Boolean) : [];
  return (
    <SectionCard
      title={t('Satışı artan ve düşen şubeler')}
      subtitle={t('{hafta}, önceki haftaya göre', { hafta: `${fmtDate(c.from)} – ${fmtDate(c.to)}` })}
      action={<Link component={RouterLink} to={`/panel/satis-raporlari/branches?from=${c.from}&to=${c.to}`} variant="body2" sx={{ fontWeight: 500 }}>{t('Şube raporu')}</Link>}
      padding={2}
    >
      {base !== undefined && (
        <TextField select size="small" label={t('Aynı kaldı sayılan değişim')} value={flat} onChange={(e) => choose(Number(e.target.value))} sx={{ mb: 1.5, width: { xs: '100%', sm: 260 }, '& .MuiInputBase-root': { minHeight: 44 } }}>
          {[...new Set([...FLAT_CHOICES, base])].sort((a, b) => a - b).map((n) => (
            <MenuItem key={n} value={n}>{n ? t('%{n} ve altı', { n: fmtNumber(n) }) : t('Yalnız hiç değişmeyen')}</MenuItem>
          ))}
        </TextField>
      )}
      {!m && (q.error ? <ErrorAlert error={q.error} onRetry={() => void q.refetch()} /> : <Loading rows={2} />)}
      {m && (
        <Grid container spacing={2}>
          <Movers title={t('Satışı artan')} rows={m.rising} total={m.risingCount} up currency={currency} />
          <Movers title={t('Satışı düşen')} rows={m.falling} total={m.fallingCount} up={false} currency={currency} />
        </Grid>
      )}
      {rest.length > 0 && <Typography variant="body2" sx={{ mt: 1.5 }}>{rest.join(' · ')}</Typography>}
      {m?.notCompared.map((r) => (
        <Typography key={r.id} variant="body2" color="text.secondary">{r.name}: {t(REASON[r.reason])}</Typography>
      ))}
    </SectionCard>
  );
}
