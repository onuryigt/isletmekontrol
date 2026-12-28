/**
 * Satış kataloğu, "Şube sırası" sekmesi: şube bir kategorinin ürünlerini kendi
 * sırasına dizer (docs/sozlesme/sube-urun-sirasi.md). Öteki şubeler değişmez.
 */
import { Alert, Button, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useMemo, useState } from 'react';

import { ErrorAlert, Loading } from '../../../components/common';
import { SectionCard } from '../../../components/ui';
import { categoryPath } from '../../../lib/menuTree';
import type { MenuAdmin, MenuItem as PosMenuItem } from '../../../lib/pos';
import { categoryTree } from '../../../lib/posCatalog';
import { useAccountMutation, useAccountQuery } from '../../../lib/queries';
import { t } from '../../../i18n';
import { ColorDot } from './common';
import { draggingSx, useSortable } from './Sortable';

/** `GET|PUT /pos-admin/branch-item-order`: yalnız şubenin kendi sırası olan kategoriler. */
interface BranchOrders { categories: { categoryId: string | null; itemIds: string[] }[] }
const NONE = 'kategorisiz';

export function BranchItemOrderTab({ menu, initialBranch }: { menu: MenuAdmin; initialBranch?: string }) {
  const branches = menu.branches.filter((b) => b.editable);
  const [branchId, setBranchId] = useState(branches.find((b) => b.id === initialBranch)?.id ?? branches[0]?.id ?? '');
  const byCategory = useMemo(() => {
    const m = new Map<string, PosMenuItem[]>();
    for (const i of menu.items) if (!i.archived) m.set(i.menuCategoryId ?? NONE, [...(m.get(i.menuCategoryId ?? NONE) ?? []), i]);
    return m;
  }, [menu]);
  const choices = [
    ...categoryTree(menu.categories.filter((c) => !c.archived)).map(({ category: c }) => ({ id: c.id, label: categoryPath(menu.categories, c.id) })),
    { id: NONE, label: t('Kategorisiz') },
  ].filter((c) => byCategory.has(c.id));
  const [picked, setPicked] = useState('');
  const key = choices.some((c) => c.id === picked) ? picked : (choices[0]?.id ?? '');
  const categoryId = key === NONE ? null : key;
  const q = useAccountQuery<BranchOrders>('pos-branch-item-order', `/pos-admin/branch-item-order?branchId=${branchId}`, !!branchId, [branchId]);
  const save = useAccountMutation((api, itemIds: string[]) => api.put<BranchOrders>('/pos-admin/branch-item-order', { branchId, categoryId, itemIds }), ['pos-branch-item-order', 'pos-menu']);
  const ownOf = (id: string) => q.data?.categories.find((c) => (c.categoryId ?? NONE) === id);
  const own = ownOf(key);
  const items = useMemo(() => {
    const all = byCategory.get(key) ?? [];
    if (!own) return all;
    const rank = new Map(own.itemIds.map((id, i) => [id, i]));
    return [...all].sort((a, b) => (rank.get(a.id) ?? all.length) - (rank.get(b.id) ?? all.length));
  }, [byCategory, key, own]);
  const sort = useSortable<PosMenuItem>({ items, getId: (i) => i.id, getLabel: (i) => i.name, onReorder: (ids) => save.mutateAsync(ids), disabled: save.isPending || !q.data });

  return (
    <SectionCard title={t('Şube sırası')} subtitle={t('Şubenin satış ekranında, QR menüsünde ve kioskunda ürünler bu sırayla görünür. Öteki şubeler ve raporlar değişmez.')}>
      {!branches.length ? (
        <Alert severity="info">{t('Sıralayabileceğiniz şube yok.')}</Alert>
      ) : !choices.length ? (
        <Alert severity="info">{t('Katalogda ürün yok.')}</Alert>
      ) : (
        <>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 2 }}>
            <TextField select size="small" label={t('Şube')} value={branchId} disabled={save.isPending} onChange={(e) => { save.reset(); setBranchId(e.target.value); }} sx={{ minWidth: { sm: 200 } }}>
              {branches.map((b) => <MenuItem key={b.id} value={b.id}>{b.name}</MenuItem>)}
            </TextField>
            <TextField select size="small" label={t('Kategori')} value={key} disabled={save.isPending} onChange={(e) => { save.reset(); setPicked(e.target.value); }} sx={{ minWidth: { sm: 260 } }}>
              {choices.map((c) => <MenuItem key={c.id} value={c.id} sx={{ whiteSpace: 'normal' }}>{c.label}{ownOf(c.id) ? t(' · şubeye özel') : ''}</MenuItem>)}
            </TextField>
          </Stack>
          <ErrorAlert error={q.error ?? save.error} />
          {q.isPending ? (
            <Loading />
          ) : q.data ? (
            <>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
                <Typography variant="body2" color="text.secondary" role="status" sx={{ flex: '1 1 240px' }}>
                  {own ? t('Bu kategoride şubenin kendi sırası geçerli.') : t('Bu kategoride işletmenin sırası geçerli. Sürükleyince yalnız bu şubede değişir.')}
                </Typography>
                {own && <Button variant="outlined" disabled={save.isPending} onClick={() => save.mutate([])} sx={{ minHeight: 40 }}>{t('İşletmenin sırasına dön')}</Button>}
              </Stack>
              {sort.live}
              <Stack component="ul" spacing={0.5} aria-label={t('Ürün sırası')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
                {sort.ordered.map((i) => (
                  <Stack key={i.id} component="li" direction="row" spacing={1} alignItems="center" aria-label={i.name} {...sort.rowProps(i)} sx={{ px: 1, border: 1, borderColor: 'divider', borderRadius: 2, ...draggingSx }}>
                    {sort.handle(i)}
                    <ColorDot color={i.color} />
                    <Typography sx={{ overflowWrap: 'anywhere' }}>{i.name}</Typography>
                  </Stack>
                ))}
              </Stack>
            </>
          ) : null}
        </>
      )}
    </SectionCard>
  );
}
