/** Harcamaya göre üyelik kademeleri: işletme adını, sınırını ve oranını kendisi yazar. */
import AddIcon from '@mui/icons-material/Add';
import { Alert, Box, Button, FormControlLabel, Stack, Switch, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert, Loading } from '../../../components/common';
import { SectionCard } from '../../../components/ui';
import { t } from '../../../i18n';
import { kurusOf, tlInput } from '../../../lib/finance';
import { fmtDateTime } from '../../../lib/format';
import { bpOf, LOYALTY_INVALIDATE } from '../../../lib/loyalty';
import { type LoyaltyTiers, MAX_TIERS, useLoyaltyTiers } from '../../../lib/loyaltyPrograms';
import { useAccountMutation } from '../../../lib/queries';
import { unitLabel, useLoyaltyCurrency } from '../../../lib/loyaltyCurrency';
import { TierMoves } from './TierMoves';

interface Row {
  key: number;
  name: string;
  threshold: string;
  rate: string;
  minSpend: string;
  cap: string;
  members: number | null;
}

const rowsOf = (d: LoyaltyTiers): Row[] =>
  d.items.map((x, key) => ({ key, name: x.name, threshold: tlInput(x.threshold), rate: String(x.rateBp / 100).replace('.', ','), minSpend: tlInput(x.minSpend), cap: tlInput(x.cap), members: x.members }));

/** Kademede oran 0 olabilir (yalnız ad); program oranında olamaz. */
const rateOf = (text: string) => (/^\s*%?0+([.,]0+)?\s*$/.test(text) ? 0 : bpOf(text));

function TiersForm({ data, branchId }: { data: LoyaltyTiers; branchId?: string }) {
  const currency = useLoyaltyCurrency();
  const [rows, setRows] = useState(() => rowsOf(data));
  const [enabled, setEnabled] = useState(data.enabled);
  const [months, setMonths] = useState(data.resetMonths ? String(data.resetMonths) : '');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const save = useAccountMutation((api, body: object) => api.put<LoyaltyTiers>('/loyalty/tiers', body), LOYALTY_INVALIDATE);
  const points = data.programType === 'POINTS';
  const ro = !data.canEdit || save.isPending;
  const touch = () => {
    setSaved(false);
    setError(null);
  };
  const set = (key: number, patch: Partial<Row>) => {
    touch();
    setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };
  const add = () => {
    touch();
    if (!rows.length) setEnabled(true);
    setRows((all) => [...all, { key: Math.max(-1, ...all.map((r) => r.key)) + 1, name: '', threshold: all.length ? '' : '0', rate: '', minSpend: '', cap: '', members: null }]);
  };
  const submit = () => {
    const fail = (name: string, text: string) => setError(`${name}: ${text}`);
    const items = [];
    for (const [i, r] of rows.entries()) {
      const label = r.name.trim() || t('{n}. kademe', { n: i + 1 });
      const threshold = i === 0 ? 0 : kurusOf(r.threshold);
      const rateBp = rateOf(r.rate);
      const minSpend = r.minSpend.trim() ? kurusOf(r.minSpend) : null;
      const cap = r.cap.trim() ? kurusOf(r.cap) : null;
      if (!r.name.trim()) return fail(label, t('Kademenin adını yazın.'));
      if (!threshold && i > 0) return fail(label, t('Harcama sınırını yazın.'));
      if (rateBp === null || rateBp > (points ? 5_000 : 10_000)) return fail(label, points ? t('Oran %0 ile %50 arasında olmalı.') : t('Oran %0 ile %100 arasında olmalı.'));
      if (r.minSpend.trim() && minSpend === null) return fail(label, t('En az harcama tutarı geçersiz.'));
      if (r.cap.trim() && !cap) return fail(label, t('En çok tutar geçersiz.'));
      items.push({ name: r.name.trim(), threshold: threshold ?? 0, rateBp, minSpend, cap });
    }
    const resetMonths = months.trim() ? Number(months) : null;
    if (resetMonths !== null && (resetMonths < 1 || resetMonths > 36)) return setError(t('Süre 1 ile 36 ay arasında olmalı.'));
    setError(null);
    save.mutate({ businessId: data.businessId, ...(branchId ? { branchId } : {}), enabled, resetMonths, items }, { onSuccess: () => setSaved(true) });
  };
  return (
    <Stack spacing={2}>
      <Typography variant="body2" color="text.secondary">
        {t('Üye, puan yazılan alışverişlerinin net toplamına göre kademe atlar. Yeni oran bir sonraki alışverişte geçerli olur; yazılmış puan değişmez.')}
      </Typography>
      {rows.map((r, i) => (
        <Box key={r.key} role="group" aria-label={r.name.trim() || t('{n}. kademe', { n: i + 1 })} sx={{ borderTop: 1, borderColor: 'divider', pt: 2 }}>
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: '1fr 1fr 1fr' } }}>
            <TextField label={t('Kademe adı')} value={r.name} onChange={(e) => set(r.key, { name: e.target.value })} disabled={ro} required slotProps={{ htmlInput: { maxLength: 40 } }} />
            <TextField
              label={unitLabel(t('Harcama sınırı (TL)'), currency)}
              value={i === 0 ? '0' : r.threshold}
              onChange={(e) => set(r.key, { threshold: e.target.value })}
              disabled={ro || i === 0}
              required={i > 0}
              helperText={i === 0 ? t('Yeni üye buradan başlar.') : undefined}
              slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 14 } }}
            />
            <TextField label={points ? t('Puan oranı (%)') : t('İndirim oranı (%)')} value={r.rate} onChange={(e) => set(r.key, { rate: e.target.value })} disabled={ro} required slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 6 } }} />
            <TextField label={unitLabel(t('En az harcama (TL)'), currency)} value={r.minSpend} onChange={(e) => set(r.key, { minSpend: e.target.value })} disabled={ro} helperText={t('Boş: programınki.')} slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 14 } }} />
            <TextField
              label={points ? unitLabel(t('En çok puan (TL)'), currency) : unitLabel(t('En çok indirim (TL)'), currency)}
              value={r.cap}
              onChange={(e) => set(r.key, { cap: e.target.value })}
              disabled={ro}
              helperText={points ? t('Boş: sınırsız.') : t('Boş: programınki.')}
              slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 14 } }}
            />
          </Box>
          <Stack direction="row" spacing={2} alignItems="center" justifyContent="space-between" sx={{ mt: 0.5 }}>
            <Typography variant="body2" color="text.secondary">
              {r.members !== null && t('Bu kademedeki üye: {n}', { n: r.members })}
            </Typography>
            {data.canEdit && (
              <Button
                color="error"
                sx={{ minHeight: 44 }}
                disabled={save.isPending || rows.length === 1}
                aria-label={t('{ad}: kademeyi kaldır', { ad: r.name.trim() || t('{n}. kademe', { n: i + 1 }) })}
                onClick={() => {
                  touch();
                  setRows((all) => all.filter((x) => x.key !== r.key));
                }}
              >
                {t('Kaldır')}
              </Button>
            )}
          </Stack>
        </Box>
      ))}
      {data.canEdit && rows.length < MAX_TIERS && (
        <Button startIcon={<AddIcon />} variant="outlined" onClick={add} disabled={save.isPending} sx={{ alignSelf: 'flex-start', minHeight: 44 }}>
          {rows.length ? t('Kademe ekle') : t('Kademeleri kur')}
        </Button>
      )}
      {rows.length > 0 && (
        <>
          <TextField
            label={t('Son kaç ayın harcaması sayılsın')}
            value={months}
            onChange={(e) => {
              touch();
              setMonths(e.target.value.replace(/\D/g, ''));
            }}
            disabled={ro}
            helperText={months.trim() ? t('Harcaması azalan üye alt kademeye düşebilir.') : t('Boş: bütün harcama sayılır, üye kademeden düşmez.')}
            sx={{ maxWidth: { sm: 360 } }}
            slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 2 } }}
          />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} justifyContent="space-between" alignItems={{ sm: 'center' }}>
            <FormControlLabel
              control={
                <Switch
                  checked={enabled}
                  onChange={(e) => {
                    touch();
                    setEnabled(e.target.checked);
                  }}
                  disabled={ro}
                />
              }
              label={enabled ? t('Kademeler etkin: oran kademeden gelir') : t('Kademeler kapalı: programın kendi oranı geçerli')}
            />
            {data.canEdit && (
              <Button variant="contained" onClick={submit} disabled={save.isPending}>
                {t('Kademeleri kaydet')}
              </Button>
            )}
          </Stack>
        </>
      )}
      {!data.canEdit && <Alert severity="info">{t('Kademeleri bu programı yöneten kişi değiştirir.')}</Alert>}
      {error && <Alert severity="error">{error}</Alert>}
      {saved && <Alert severity="success">{t('Kademeler kaydedildi.')}</Alert>}
      <ErrorAlert error={save.error} />
      {data.updatedByName && data.updatedAt && (
        <Typography variant="caption" color="text.secondary">
          {t('Son değiştiren {kisi}, {tarih}', { kisi: data.updatedByName, tarih: fmtDateTime(data.updatedAt) })}
        </Typography>
      )}
    </Stack>
  );
}

/** `branchId`: kendi programı olan şubenin kademeleri. */
export function TiersCard({ businessId, branchId }: { businessId: string; branchId?: string }) {
  const q = useLoyaltyTiers(businessId, branchId);
  return (
    <SectionCard title={t('Kademeler')}>
      {q.isPending ? (
        <Loading rows={2} />
      ) : q.isError ? (
        <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
      ) : !q.data.supported ? (
        <Typography variant="body2" color="text.secondary">
          {t('Kademe, para puan ve yüzde indirim programında kurulur; damga kartında oran yoktur.')}
        </Typography>
      ) : (
        // Program türü değişince eski türün taslağı kalmasın.
        <>
          <TiersForm key={q.data.programType} data={q.data} branchId={branchId} />
          {q.data.moves && <TierMoves businessId={businessId} branchId={branchId} />}
        </>
      )}
    </SectionCard>
  );
}
