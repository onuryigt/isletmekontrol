/** Stok tanımları › Hazır listeler: sayım, sipariş ve talep için sıralı ürün listeleri. */
import AddIcon from '@mui/icons-material/Add';
import { Alert, Button, Card, CardContent, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Stack, Switch, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { StatusBadge } from '../../../components/ui';
import { fmtDateTime } from '../../../lib/format';
import { can } from '../../../lib/permissions';
import { PRODUCT_LIST_INVALIDATE, type ProductListDetail, productListPath, type ProductListSummary, useProductLists } from '../../../lib/productLists';
import { useAccountListQuery, useAccountMutation } from '../../../lib/queries';
import { useAccess } from '../../../lib/session';
import { parseQty, qtyInput, useProductLookup } from '../../../lib/stock';
import { countPath, STOCK2_INVALIDATE } from '../../../lib/stock2';
import { type LineDraft, LinesEditor, newLine } from '../purchasing/parts';
import { BusinessSelect, initialWarehouse, type StockScope, WarehouseSelect } from './common';
import { t } from '../../../i18n';

function ListForm({ list, businessId, maxLines, onClose }: { list: ProductListDetail | null; businessId: string; maxLines: number; onClose(): void }) {
  const [name, setName] = useState(list?.name ?? '');
  const [note, setNote] = useState(list?.note ?? '');
  const [lines, setLines] = useState<LineDraft[]>(() => (list?.lines.length ? list.lines.map((l) => newLine({ productId: l.productId, unitId: l.unitId, qty: qtyInput(l.quantity) })) : [newLine()]));
  const [error, setError] = useState<string | null>(null);
  const lookup = useProductLookup(businessId);
  const save = useAccountMutation((api, body: Record<string, unknown>) => (list ? api.put(`/stock/product-lists/${list.id}`, body) : api.post('/stock/product-lists', { businessId, ...body })), PRODUCT_LIST_INVALIDATE);
  const submit = () => {
    if (!name.trim()) return setError(t('Listeye bir ad yazın.'));
    const filled = lines.filter((l) => l.productId || l.qty.trim());
    if (!filled.length) return setError(t('En az bir ürün ekleyin.'));
    if (filled.length > maxLines) return setError(t('Bir listede en çok {n} ürün olabilir.', { n: maxLines }));
    const seen = new Set<string>();
    const out = [];
    for (const l of filled) {
      const i = lines.indexOf(l);
      if (!l.productId) return setError(t('{sira}. satırda ürün seçin.', { sira: i + 1 }));
      if (seen.has(l.productId)) return setError(t('{sira}. satırdaki ürün listede zaten var.', { sira: i + 1 }));
      seen.add(l.productId);
      const quantity = l.qty.trim() ? parseQty(l.qty) : null;
      if (l.qty.trim() && !quantity) return setError(t('{sira}. satırda miktar geçersiz. Boş da bırakabilirsiniz.', { sira: i + 1 }));
      out.push({ productId: l.productId, unitId: l.unitId, ...(quantity ? { quantity } : {}) });
    }
    setError(null);
    save.mutate({ name: name.trim(), note: note.trim() || null, lines: out }, { onSuccess: onClose });
  };
  return (
    <>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField size="small" label={t('Liste adı')} value={name} onChange={(e) => setName(e.target.value)} required fullWidth autoFocus slotProps={{ htmlInput: { maxLength: 60 } }} />
          <TextField size="small" label={t('Not')} value={note} onChange={(e) => setNote(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 300 } }} />
          <Typography variant="body2" color="text.secondary">
            {t('Ürünler sayımda ve formlarda bu sırayla gelir; raf sırasına göre dizebilirsiniz. Miktar isteğe bağlıdır.')}
          </Typography>
          {!!list?.hiddenProducts.length && (
            <Alert severity="info">{t('Arşivde olduğu için görünmeyen ürünler: {adlar}. Arşivden çıkınca listedeki yerlerine dönerler.', { adlar: list.hiddenProducts.map((p) => p.productName).join(', ') })}</Alert>
          )}
          {lookup.isError ? <ErrorAlert error={lookup.error} /> : lookup.isPending ? <Loading rows={2} label={t('Ürünler yükleniyor')} /> : <LinesEditor products={lookup.data.items} units={lookup.data.units} lines={lines} onChange={setLines} sortable />}
          {error && <Alert severity="warning">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending || lookup.isPending}>
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </>
  );
}

function ListDialog({ id, businessId, maxLines, onClose }: { id: string | null; businessId: string; maxLines: number; onClose(): void }) {
  const detail = useAccountListQuery<ProductListDetail>('stock-product-list', id ? productListPath(id) : '', !!id);
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>{id ? t('Listeyi düzenle') : t('Yeni hazır liste')}</DialogTitle>
      {/* Form, önbellekteki eski sürümden değil taze okumadan açılır. */}
      {id && !(detail.data && detail.isFetchedAfterMount) ? (
        <DialogContent>{detail.error ? <ErrorAlert error={detail.error} onRetry={() => detail.refetch()} /> : <Loading rows={3} />}</DialogContent>
      ) : (
        <ListForm list={id ? detail.data! : null} businessId={businessId} maxLines={maxLines} onClose={onClose} />
      )}
    </Dialog>
  );
}

function CountDialog({ list, scope, onClose }: { list: ProductListSummary; scope: StockScope; onClose(): void }) {
  const navigate = useNavigate();
  const warehouses = scope.warehouses.filter((w) => w.businessId === scope.businessId && (!scope.branchId || w.branchId === scope.branchId));
  const [warehouseId, setWarehouseId] = useState(() => initialWarehouse({ warehouses, branchId: scope.branchId }, ''));
  const start = useAccountMutation((api, body: Record<string, unknown>) => api.post<{ results: { countId: string }[] }>('/stock/counts', body), STOCK2_INVALIDATE);
  return (
    <Dialog open onClose={start.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{t('Listeden sayım: {liste}', { liste: list.name })}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <WarehouseSelect warehouses={warehouses} value={warehouseId} onChange={setWarehouseId} required fullWidth />
          <Typography variant="body2" color="text.secondary">
            {t('Bugünün sayım kartı yalnız bu listedeki ürünlerle, listenin sırasıyla açılır. Açık kart varsa eksik ürünler ona eklenir.')}
          </Typography>
          <ErrorAlert error={start.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={start.isPending}>{t('Vazgeç')}</Button>
        <Button
          variant="contained"
          disabled={!warehouseId || start.isPending}
          onClick={() => start.mutate({ warehouseIds: [warehouseId], productListId: list.id }, { onSuccess: (r) => (r.results[0] ? navigate(countPath(r.results[0].countId)) : onClose()) })}
        >
          {t('Sayımı başlat')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function ListsTab({ scope }: { scope: StockScope }) {
  const { data: access } = useAccess();
  const [archived, setArchived] = useState(false);
  const lists = useProductLists(scope.businessId, archived);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [counting, setCounting] = useState<ProductListSummary | null>(null);
  const [archiving, setArchiving] = useState<ProductListSummary | null>(null);
  const act = useAccountMutation((api, v: { id: string; action: 'archive' | 'restore' }) => api.post(`/stock/product-lists/${v.id}/${v.action}`, {}), PRODUCT_LIST_INVALIDATE);
  const data = lists.data;
  const add = data?.canManage && (
    <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
      {t('Liste ekle')}
    </Button>
  );
  return (
    <>
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" alignItems="center" justifyContent="space-between" sx={{ mb: 2 }}>
        <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" alignItems="center">
          <BusinessSelect scope={scope} />
          <FormControlLabel control={<Switch size="small" checked={archived} onChange={(e) => setArchived(e.target.checked)} />} label={t('Arşivlenenleri göster')} />
        </Stack>
        {!!data?.items.length && add}
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        {t('Sık birlikte kullandığınız ürünleri bir kez dizin. Listeyi sayım açarken, sipariş ve talep yazarken tek dokunuşla kullanın.')}
      </Typography>
      {lists.isPending && scope.businessId && <Loading />}
      <ErrorAlert error={lists.error ?? (archiving ? null : act.error)} />
      {data && !data.items.length && <EmptyState title={t('Henüz hazır liste yok')} text={t('Örnek: haftalık bar sayımı, pazartesi sebze siparişi.')} action={add} />}
      <Stack spacing={1} component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }} aria-label={t('Hazır listeler')}>
        {(data?.items ?? []).map((l) => (
          <Card key={l.id} component="li">
            <CardContent sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, alignItems: 'center', justifyContent: 'space-between', '&:last-child': { pb: 2 } }}>
              <Stack spacing={0.25} sx={{ minWidth: 0, flex: '1 1 220px' }}>
                <Typography fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>
                  {l.name}
                </Typography>
                {l.note && (
                  <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
                    {l.note}
                  </Typography>
                )}
                <Typography variant="body2" color="text.secondary">
                  {[t('{n} ürün', { n: l.productCount }), l.updatedByName, fmtDateTime(l.updatedAt)].filter(Boolean).join(' · ')}
                </Typography>
                {l.archived && <StatusBadge status="locked" label={t('Arşivli')} />}
              </Stack>
              <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
                {!l.archived && can(access, 'STOCK_COUNT') && (
                  <Button size="small" variant="outlined" onClick={() => setCounting(l)} aria-label={t('{ad}: sayım başlat', { ad: l.name })}>
                    {t('Sayım başlat')}
                  </Button>
                )}
                {data!.canManage && !l.archived && (
                  <>
                    <Button size="small" onClick={() => setEditing(l.id)} aria-label={t('{name}: düzenle', { name: l.name })}>
                      {t('Düzenle')}
                    </Button>
                    <Button size="small" color="error" onClick={() => setArchiving(l)} aria-label={t('{name}: arşivle', { name: l.name })}>
                      {t('Arşivle')}
                    </Button>
                  </>
                )}
                {data!.canManage && l.archived && (
                  <Button size="small" disabled={act.isPending} onClick={() => act.mutate({ id: l.id, action: 'restore' })} aria-label={t('{name}: arşivden geri al', { name: l.name })}>
                    {t('Geri al|arşiv')}
                  </Button>
                )}
              </Stack>
            </CardContent>
          </Card>
        ))}
      </Stack>
      {editing && scope.businessId && <ListDialog id={editing === 'new' ? null : editing} businessId={scope.businessId} maxLines={data?.maxLines ?? 200} onClose={() => setEditing(null)} />}
      {counting && <CountDialog list={counting} scope={scope} onClose={() => setCounting(null)} />}
      {archiving && (
        <ConfirmDialog
          open
          title={t('Liste arşivlensin mi?')}
          text={t('"{ad}" seçeneklerden kalkar; bu listeyle açılmış sayımlar değişmez. İstediğinizde geri alabilirsiniz.', { ad: archiving.name })}
          confirmLabel={t('Arşivle')}
          danger
          busy={act.isPending}
          error={act.error}
          onConfirm={() => act.mutate({ id: archiving.id, action: 'archive' }, { onSuccess: () => setArchiving(null) })}
          onClose={() => {
            act.reset();
            setArchiving(null);
          }}
        />
      )}
    </>
  );
}
