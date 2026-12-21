/**
 * Ürün kartı penceresinde "Şubeye özel seviyeler": her şube için kritik ve
 * azami seviyeyi kart değerinden farklı yazmak. Boş bırakılan alan kart
 * değerine düşer; 0 o şubede kritik izlemeyi kapatır.
 */
import { Alert, Box, Button, Card, Chip, Divider, Stack, Typography } from '@mui/material';
import { useMemo, useState } from 'react';

import { ErrorAlert, Loading } from '../../../components/common';
import { hasBranches } from '../../../lib/businessModel';
import { useAccountMutation } from '../../../lib/queries';
import { useAccess } from '../../../lib/session';
import { fmtQty, parseQty, showQty, STOCK_INVALIDATE } from '../../../lib/stock';
import { QtyField } from './common';
import { type BranchLevelRow, qtyText, useBranchLevels } from './levels2';

type Draft = Record<string, { critical: string; max: string }>;

const initial = (rows: BranchLevelRow[]): Draft => Object.fromEntries(rows.map((r) => [r.branchId, { critical: qtyText(r.criticalLevel), max: qtyText(r.maxLevel) }]));

/** Tek işletmede (tek şube) şubeye özel seviye anlamsızdır; bölüm gösterilmez. */
export function BranchLevelsEditor({ productId }: { productId: string }) {
  const access = useAccess();
  if (!access.data || !hasBranches(access.data)) return null;
  return <BranchLevelsForm productId={productId} />;
}

function BranchLevelsForm({ productId }: { productId: string }) {
  const q = useBranchLevels(productId);
  const data = q.data;
  const base = useMemo(() => (data ? initial(data.branches) : {}), [data]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const save = useAccountMutation((api, body: { levels: { branchId: string; criticalLevel: number | null; maxLevel: number | null }[] }) => api.put(`/stock/products/${productId}/branch-levels`, body), [...STOCK_INVALIDATE, 'stock-levels']);
  const current = draft ?? base;

  if (q.isPending) return <Loading />;
  if (q.error) return <ErrorAlert error={q.error} />;
  if (!data) return null;
  const unit = data.product.unit;
  const changed = data.branches.filter((r) => r.canEdit && (current[r.branchId]?.critical !== base[r.branchId]?.critical || current[r.branchId]?.max !== base[r.branchId]?.max));

  const set = (branchId: string, patch: Partial<{ critical: string; max: string }>) => {
    setSaved(false);
    setDraft({ ...current, [branchId]: { ...current[branchId], ...patch } });
  };

  const submit = () => {
    const levels = [];
    for (const r of changed) {
      const d = current[r.branchId];
      const critical = d.critical.trim() ? parseQty(d.critical) : null;
      const max = d.max.trim() ? parseQty(d.max) : null;
      if (d.critical.trim() && critical === null) return setError(`${r.branchName}: kritik seviye geçerli bir sayı olmalı.`);
      if (d.max.trim() && max === null) return setError(`${r.branchName}: azami seviye geçerli bir sayı olmalı.`);
      const effCritical = critical ?? data.product.criticalLevel;
      const effMax = max ?? data.product.maxLevel;
      if (effCritical && effMax && effMax < effCritical) return setError(`${r.branchName}: azami seviye kritik seviyeden küçük olamaz.`);
      levels.push({ branchId: r.branchId, criticalLevel: critical, maxLevel: max });
    }
    setError(null);
    save.mutate(
      { levels },
      {
        onSuccess: () => {
          setDraft(null);
          setSaved(true);
        },
      },
    );
  };

  const cardText = (n: number | null) => (n === null || n === 0 ? 'kartta yok' : `kartta ${fmtQty(n)} ${unit.abbreviation}`);

  return (
    <Card variant="outlined" component="section" aria-labelledby={`sube-seviye-${productId}`} sx={{ p: 2 }}>
      <Typography id={`sube-seviye-${productId}`} variant="subtitle2" component="h3">
        Şubeye özel seviyeler
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        Boş bırakılan alan kart değerini kullanır ({cardText(data.product.criticalLevel)} kritik, {cardText(data.product.maxLevel)} azami). 0 yazarsanız o şubede kritik izleme kapanır.
      </Typography>
      {data.branches.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          Görebildiğiniz şube yok.
        </Typography>
      ) : (
        <Stack divider={<Divider flexItem />} spacing={1.5}>
          {data.branches.map((r) => {
            const d = current[r.branchId] ?? { critical: '', max: '' };
            return (
              <Box key={r.branchId} sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', sm: '1.4fr 1fr 1fr' }, alignItems: 'start' }}>
                <Box sx={{ gridColumn: { xs: '1 / -1', sm: 'auto' } }}>
                  <Typography variant="body2" sx={{ fontWeight: 500 }}>
                    {r.branchName}
                  </Typography>
                  <Typography variant="caption" color="text.secondary" component="div">
                    Şimdi {showQty(r.quantity, unit, data.product.displayUnit)}
                    {r.monitoringOff ? ' · izleme kapalı' : r.effectiveCritical !== null ? ` · etkin kritik ${fmtQty(r.effectiveCritical)} ${unit.abbreviation}` : ' · kritik seviye yok'}
                  </Typography>
                  <Stack direction="row" spacing={0.5} sx={{ mt: 0.5 }}>
                    {r.status === 'CRITICAL' && <Chip size="small" color="error" label="Kritik" />}
                    {(r.criticalSource === 'BRANCH' || r.maxSource === 'BRANCH') && <Chip size="small" variant="outlined" label="Şubeye özel" />}
                  </Stack>
                </Box>
                <QtyField
                  label="Kritik seviye"
                  value={d.critical}
                  onChange={(critical) => set(r.branchId, { critical })}
                  unit={unit.abbreviation}
                  disabled={!r.canEdit || !data.canEdit}
                  placeholder={qtyText(data.product.criticalLevel) || 'Kart'}
                  slotProps={{ htmlInput: { 'aria-label': `${r.branchName} kritik seviye` } }}
                  fullWidth
                />
                <QtyField
                  label="Azami seviye"
                  value={d.max}
                  onChange={(max) => set(r.branchId, { max })}
                  unit={unit.abbreviation}
                  disabled={!r.canEdit || !data.canEdit}
                  placeholder={qtyText(data.product.maxLevel) || 'Kart'}
                  slotProps={{ htmlInput: { 'aria-label': `${r.branchName} azami seviye` } }}
                  fullWidth
                />
              </Box>
            );
          })}
        </Stack>
      )}
      {!data.canEdit && data.branches.length > 0 && (
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
          {data.product.archived ? 'Arşivdeki ürünün seviyeleri değiştirilemez.' : 'Şube seviyelerini değiştirmek için o şubede stok tanımlarını yönetme yetkisi gerekir.'}
        </Typography>
      )}
      {error && (
        <Alert severity="error" sx={{ mt: 1.5 }}>
          {error}
        </Alert>
      )}
      <ErrorAlert error={save.error} />
      {saved && !changed.length && (
        <Alert severity="success" sx={{ mt: 1.5 }}>
          Şube seviyeleri kaydedildi.
        </Alert>
      )}
      {data.canEdit && (
        <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ mt: 1.5 }}>
          <Button size="small" disabled={!changed.length || save.isPending} onClick={() => setDraft(null)}>
            Geri al
          </Button>
          <Button size="small" variant="outlined" disabled={!changed.length || save.isPending} onClick={submit}>
            Şube seviyelerini kaydet
          </Button>
        </Stack>
      )}
    </Card>
  );
}
