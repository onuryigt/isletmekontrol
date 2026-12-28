/**
 * Seçeneğin şubeye özgü ek fiyatı. Boş kutu merkez fiyatıdır; yalnız değişen
 * seçenek gönderilir. Şube müdürü yalnız yetkili olduğu şubeleri görür.
 */
import { Alert, Box, Button, InputAdornment, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert, Loading } from '../../../components/common';
import { SectionCard } from '../../../components/ui';
import { t } from '../../../i18n';
import { fmtMoney } from '../../../lib/format';
import type { OptionBranchPrices as Prices } from '../../../lib/pos';
import { POS_GROUPS_INVALIDATE, signedKurusOf, signedTlInput, usePosOptionBranchPrices } from '../../../lib/posPanel';
import { useAccountMutation } from '../../../lib/queries';

/** Kayıtlı fiyatın giriş metni; 0 ücretsizdir, boş merkez fiyatıdır. */
const textOf = (kurus: number | undefined) => (kurus === undefined ? '' : kurus === 0 ? '0' : signedTlInput(kurus));

export function OptionBranchPrices({ groupId, name }: { groupId: string; /** Yüklenene kadar gösterilecek ad. */ name?: string }) {
  const q = usePosOptionBranchPrices(groupId);
  const title = q.data?.name ?? name;
  return (
    <SectionCard title={title ? t('{grup}: şube fiyatları', { grup: title }) : undefined} subtitle={t('Seçeneğin ek fiyatı şubeye göre değişebilir. Boş bıraktığınız seçenekte merkez fiyatı geçer; paket ya da QR fiyatı varsa orada o geçer.')}>
      <ErrorAlert error={q.error} onRetry={q.isError ? () => q.refetch() : undefined} />
      {q.isPending ? <Loading rows={2} /> : q.data ? <PriceForm key={groupId} data={q.data} /> : null}
    </SectionCard>
  );
}

function PriceForm({ data }: { data: Prices }) {
  const [branchId, setBranchId] = useState(data.branches[0]?.id ?? '');
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState('');
  const [gone, setGone] = useState(false);
  const save = useAccountMutation((api, v: { branchId: string; prices: { optionId: string; priceDelta: number | null }[] }) => api.put(`/pos/option-groups/${data.groupId}/branches/${v.branchId}/prices`, { prices: v.prices }), POS_GROUPS_INVALIDATE);
  // Yetki değişip seçili şube listeden çıkınca yazılan fiyatlar silinir; başka şubeye geçmez.
  if (branchId && !data.branches.some((b) => b.id === branchId)) {
    setGone(Object.keys(draft).length > 0);
    setBranchId('');
    setDraft({});
    setNotice('');
  }
  if (!branchId && data.branches.length) setBranchId(data.branches[0].id);
  const branch = data.branches.find((b) => b.id === branchId);
  if (!branch) return <Typography color="text.secondary">{t('Fiyatını değiştirebileceğiniz şube yok.')}</Typography>;
  const own = (o: Prices['options'][number], id: string) => o.branchPrices.find((p) => p.branchId === id);
  const rows = data.options.map((o) => {
    const saved = own(o, branch.id)?.priceDelta;
    const text = draft[o.id] ?? textOf(saved);
    const value = text.trim() ? signedKurusOf(text) : null;
    const problem = text.trim() && value === null ? t('Fiyatı TL olarak yazın (ör. 85 ya da 85,50).') : value !== null && value < 0 && data.kind !== 'PORTION' ? t('Eksi fiyat yalnız porsiyonda girilir (ör. küçük boy).') : null;
    return { o, text, value, problem, by: own(o, branch.id)?.updatedByName, changed: value !== (saved ?? null) };
  });
  const changed = rows.filter((r) => r.changed);
  const pick = (id: string) => {
    setBranchId(id);
    setDraft({});
    setNotice('');
    setGone(false);
    save.reset();
  };
  if (!data.options.length) return <Typography color="text.secondary">{t('Grupta seçenek yok')}</Typography>;
  return (
    <Stack spacing={1.5} inert={save.isPending}>
      {data.branches.length > 1 && (
        <TextField select size="small" label={t('Şube')} value={branch.id} onChange={(e) => pick(e.target.value)} helperText={changed.length ? t('Şube değişince kaydedilmemiş fiyatlar silinir.') : undefined} sx={{ maxWidth: 360 }}>
          {data.branches.map((b) => {
            const n = data.options.filter((o) => own(o, b.id)).length;
            return (
              <MenuItem key={b.id} value={b.id}>
                {n ? t('{sube} ({adet} ayrı fiyat)', { sube: b.name, adet: n }) : b.name}
              </MenuItem>
            );
          })}
        </TextField>
      )}
      <Stack component="ul" spacing={1.25} sx={{ listStyle: 'none', p: 0, m: 0 }}>
        {rows.map((r) => (
          <Stack key={r.o.id} component="li" direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'flex-start' }}>
            <Box sx={{ flex: 1, minWidth: 0, pt: { sm: 0.5 } }}>
              <Typography variant="body2" fontWeight={600}>
                {r.o.name}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {t('Merkez: {fiyat}', { fiyat: fmtMoney(r.o.priceDelta) })}
                {r.by ? ` · ${t('Son değiştiren: {ad}', { ad: r.by })}` : ''}
              </Typography>
            </Box>
            <TextField
              size="small"
              value={r.text}
              onChange={(e) => {
                setNotice('');
                setDraft((d) => ({ ...d, [r.o.id]: e.target.value }));
              }}
              placeholder={t('Merkez fiyatı')}
              error={!!r.problem}
              helperText={r.problem ?? undefined}
              slotProps={{ htmlInput: { inputMode: data.kind === 'PORTION' ? 'text' : 'decimal', maxLength: 14, 'aria-label': t('{ad}: {sube} fiyatı', { ad: r.o.name, sube: branch.name }) }, input: { endAdornment: <InputAdornment position="end">{t('TL')}</InputAdornment> } }}
              sx={{ width: { xs: '100%', sm: 240 } }}
            />
          </Stack>
        ))}
      </Stack>
      {gone && (
        <Alert severity="warning" role="status" onClose={() => setGone(false)}>
          {t('Seçtiğiniz şube artık listede yok. Kaydedilmemiş fiyatlar silindi.')}
        </Alert>
      )}
      <ErrorAlert error={save.error} />
      {notice && (
        <Alert severity="success" role="status" onClose={() => setNotice('')}>
          {notice}
        </Alert>
      )}
      <Box>
        <Button
          variant="contained"
          disabled={!changed.length || rows.some((r) => r.problem) || save.isPending}
          onClick={() =>
            save.mutate(
              { branchId: branch.id, prices: changed.map((r) => ({ optionId: r.o.id, priceDelta: r.value })) },
              {
                onSuccess: () => {
                  setDraft({});
                  setNotice(t('{sube} şubesinin fiyatları kaydedildi.', { sube: branch.name }));
                },
              },
            )
          }
          sx={{ minHeight: 44 }}
        >
          {t('Şube fiyatlarını kaydet')}
        </Button>
      </Box>
    </Stack>
  );
}
