import SaveIcon from '@mui/icons-material/Save';
import { Alert, Box, Button, Card, Stack, TextField, Typography } from '@mui/material';
import { useMemo, useState } from 'react';

import { ErrorAlert, Loading } from '../../../components/common';
import { ACCOUNTING_INVALIDATE, type MapItem, mapKey, useAccountMaps, validAccountCode } from '../../../lib/accounting';
import { useAccountMutation } from '../../../lib/queries';
import { t } from '../../../i18n';

type Draft = Record<string, { accountCode: string; accountName: string }>;

/** Değişen eşlemeler (kaydedilecek olanlar). */
export function changedMaps(items: MapItem[], draft: Draft) {
  return items
    .filter((i) => {
      const d = draft[mapKey(i)];
      return d && (d.accountCode.trim() !== i.accountCode || d.accountName.trim() !== i.accountName);
    })
    .map((i) => ({ sourceType: i.sourceType, sourceKey: i.sourceKey, accountCode: draft[mapKey(i)].accountCode.trim(), accountName: draft[mapKey(i)].accountName.trim() || null }));
}

export function MapsTab({ businessId }: { businessId: string }) {
  const maps = useAccountMaps(businessId);
  const [draft, setDraft] = useState<Draft>({});
  const save = useAccountMutation((api, body: object) => api.put<{ saved: number; removed: number }>('/accounting/maps', body), ACCOUNTING_INVALIDATE);
  const items = useMemo(() => maps.data?.items ?? [], [maps.data]);
  const groups = useMemo(() => {
    const g = new Map<string, MapItem[]>();
    for (const i of items) g.set(i.group, [...(g.get(i.group) ?? []), i]);
    return [...g.entries()];
  }, [items]);
  const changes = changedMaps(items, draft);
  const invalid = changes.some((c) => !validAccountCode(c.accountCode));
  const canManage = !!maps.data?.canManage;
  const value = (i: MapItem) => draft[mapKey(i)] ?? { accountCode: i.accountCode, accountName: i.accountName };
  const set = (i: MapItem, patch: Partial<{ accountCode: string; accountName: string }>) => setDraft((d) => ({ ...d, [mapKey(i)]: { ...value(i), ...patch } }));

  return (
    <Stack spacing={2}>
      <Typography variant="body2" color="text.secondary">
        {t('Muhasebecinizin hesap planındaki kodları yazın. Boş bırakılan satırda gri görünen önerilen kod (Tek Düzen Hesap Planı) kullanılır. Kalemin hesabı şu sırayla bulunur: kalem etiketi, belge etiketi, stok ürünü (stok hesabı), gider kategorisi, varsayılan hesap.')}
      </Typography>
      {!canManage && maps.data && <Alert severity="info">{t('Eşlemeleri yalnız işletmenin tamamını kapsayan gider ve kasa yönetim yetkisi değiştirebilir.')}</Alert>}
      {maps.isPending && <Loading />}
      <ErrorAlert error={maps.error} />
      {groups.map(([group, rows]) => (
        <Box key={group} component="section" aria-label={group}>
          <Typography variant="subtitle2" sx={{ mb: 1 }}>
            {group}
          </Typography>
          <Card variant="outlined">
            {rows.map((i, idx) => {
              const v = value(i);
              const bad = !validAccountCode(v.accountCode);
              return (
                <Stack key={mapKey(i)} direction={{ xs: 'column', sm: 'row' }} gap={1.5} alignItems={{ sm: 'center' }} sx={{ p: 1.5, borderTop: idx ? 1 : 0, borderColor: 'divider' }}>
                  <Typography variant="body2" sx={{ flex: { sm: '1 1 35%' }, minWidth: 0 }}>
                    {i.label}
                  </Typography>
                  <TextField
                    size="small"
                    label={t('Hesap kodu')}
                    value={v.accountCode}
                    placeholder={i.suggestedCode || t('Varsayılan')}
                    onChange={(e) => set(i, { accountCode: e.target.value })}
                    disabled={!canManage}
                    error={bad}
                    helperText={bad ? t('Rakam, harf, nokta ve tire') : undefined}
                    inputProps={{ maxLength: 40, 'aria-label': t('{label} hesap kodu', { label: i.label }) }}
                    sx={{ flex: { sm: '0 0 160px' } }}
                  />
                  <TextField
                    size="small"
                    label={t('Hesap adı')}
                    value={v.accountName}
                    placeholder={i.suggestedName || i.label}
                    onChange={(e) => set(i, { accountName: e.target.value })}
                    disabled={!canManage}
                    inputProps={{ maxLength: 120, 'aria-label': t('{label} hesap adı', { label: i.label }) }}
                    sx={{ flex: { sm: '1 1 30%' } }}
                  />
                </Stack>
              );
            })}
          </Card>
        </Box>
      ))}
      {maps.data && items.length > 0 && canManage && (
        <Box sx={{ position: 'sticky', bottom: 0, py: 1.5, bgcolor: 'background.default', zIndex: 1 }}>
          <ErrorAlert error={save.error} />
          {save.isSuccess && !changes.length && <Alert severity="success" sx={{ mb: 1 }}>{t('Eşlemeler kaydedildi.')}</Alert>}
          <Button variant="contained" startIcon={<SaveIcon />} disabled={!changes.length || invalid || save.isPending} onClick={() => save.mutate({ businessId, items: changes }, { onSuccess: () => setDraft({}) })}>
            {changes.length ? t('{length} değişikliği kaydet', { length: changes.length }) : t('Değişiklik yok')}
          </Button>
        </Box>
      )}
    </Stack>
  );
}
