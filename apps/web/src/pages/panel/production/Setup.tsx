/**
 * Üretim tanımları: üretim hatları (şube, depo, günlük çalışma süresi) ve
 * reçete kategorileri; ekleme, düzenleme, arşive alma ve geri alma.
 */
import AddIcon from '@mui/icons-material/Add';
import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useState } from 'react';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { fmtMinutes, PRODUCTION_INVALIDATE, type ProductionCategory, type ProductionLine, useProductionCategories, useProductionLines } from '../../../lib/production';
import { useAccountMutation } from '../../../lib/queries';
import { BranchSelect, Filters, numCell, type StockScope, WarehouseSelect } from '../stock/common';
import { t } from '../../../i18n';

// ---------------------------------------------------------------------------
// Hatlar
// ---------------------------------------------------------------------------

export function LinesTab({ scope, canManage }: { scope: StockScope; canManage: boolean }) {
  const [archived, setArchived] = useState(false);
  const lines = useProductionLines({ branchId: scope.branchId || undefined, businessId: scope.branchId ? undefined : scope.businessId, archived });
  const [edit, setEdit] = useState<ProductionLine | 'new' | null>(null);
  const archive = useAccountMutation((api, v: { id: string; archived: boolean }) => api.post(`/production/lines/${v.id}/archive`, { archived: v.archived }), PRODUCTION_INVALIDATE);
  const items = lines.data?.items ?? [];
  return (
    <>
      <Filters>
        <FormControlLabel control={<Switch size="small" checked={archived} onChange={(e) => setArchived(e.target.checked)} />} label={t('Arşivdekiler')} />
        <Box sx={{ flex: 1 }} />
        {canManage && (
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEdit('new')}>
            {t('Hat ekle')}
          </Button>
        )}
      </Filters>
      <ErrorAlert error={archive.error} />
      {lines.isPending ? (
        <Loading rows={3} />
      ) : lines.isError ? (
        <ErrorAlert error={lines.error} onRetry={() => lines.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState title={archived ? t('Arşivde hat yok') : t('Üretim hattı yok')} text={t('Hat, merkez mutfaktaki bir üretim istasyonudur (ör. hamur, sos, tatlı). Günlük çalışma süresiyle plan kapasitesi hesaplanır.')} />
      ) : (
        <TableContainer component={Card} sx={{ overflowX: 'auto' }}>
          <Table size="small" aria-label={t('Üretim hatları')}>
            <TableHead>
              <TableRow>
                <TableCell>{t('Hat')}</TableCell>
                <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{t('Şube / depo')}</TableCell>
                <TableCell align="right">{t('Günlük süre')}</TableCell>
                <TableCell align="right">{t('İşlem|eylem')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {items.map((l) => (
                <TableRow key={l.id}>
                  <TableCell>
                    {l.name}
                    {l.archived && <Chip size="small" variant="outlined" label={t('Arşivde')} sx={{ ml: 1 }} />}
                    <Typography variant="caption" color="text.secondary" display="block">
                      <Box component="span" sx={{ display: { sm: 'none' } }}>
                        {l.branch.name} · {l.warehouse.name}
                        {l.note ? ' · ' : ''}
                      </Box>
                      {l.note}
                    </Typography>
                  </TableCell>
                  <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                    {l.branch.name}
                    <Typography variant="caption" color="text.secondary" display="block">
                      {l.warehouse.name}
                    </Typography>
                  </TableCell>
                  <TableCell align="right" sx={numCell}>
                    {fmtMinutes(l.dailyMinutes)}
                  </TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    {l.canManage && (
                      <>
                        {!l.archived && (
                          <Button size="small" onClick={() => setEdit(l)} aria-label={t('{name} hattını düzenle', { name: l.name })}>
                            {t('Düzenle')}
                          </Button>
                        )}
                        <Button size="small" color={l.archived ? 'primary' : 'inherit'} onClick={() => archive.mutate({ id: l.id, archived: !l.archived })} disabled={archive.isPending} aria-label={(l.archived ? t('{hat} hattını arşivden çıkar', { hat: l.name }) : t('{hat} hattını arşive al', { hat: l.name }))}>
                          {l.archived ? t('Geri al|arşiv') : t('Arşive al')}
                        </Button>
                      </>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {edit && <LineDialog scope={scope} line={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function LineDialog({ scope, line, onClose }: { scope: StockScope; line: ProductionLine | null; onClose(): void }) {
  const branches = scope.branches.filter((b) => !scope.businessId || b.businessId === scope.businessId);
  const [branchId, setBranchId] = useState(line?.branch.id ?? scope.branchId ?? (branches.length === 1 ? branches[0].id : ''));
  const warehouses = scope.warehouses.filter((w) => w.branchId === branchId);
  const [warehouseId, setWarehouseId] = useState(line?.warehouse.id ?? (warehouses.length === 1 ? warehouses[0].id : ''));
  const [name, setName] = useState(line?.name ?? '');
  const [minutes, setMinutes] = useState(String(line?.dailyMinutes ?? 480));
  const [note, setNote] = useState(line?.note ?? '');
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation(
    (api, body: Record<string, unknown>) => (line ? api.patch(`/production/lines/${line.id}`, body) : api.post('/production/lines', body)),
    PRODUCTION_INVALIDATE,
  );
  const submit = () => {
    if (!line && !branchId) return setError(t('Şubeyi seçin.'));
    if (!warehouseId) return setError(t('Hattın deposunu seçin.'));
    if (!name.trim()) return setError(t('Hatta ad verin.'));
    const m = Number(minutes);
    if (!Number.isInteger(m) || m < 1 || m > 1440) return setError(t('Günlük çalışma süresi 1–1440 dakika olmalı.'));
    setError(null);
    const body: Record<string, unknown> = { warehouseId, name: name.trim(), dailyMinutes: m, note: note.trim() || null };
    if (!line) body.branchId = branchId;
    save.mutate(body, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{line ? t('Hattı düzenle') : t('Yeni üretim hattı')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField size="small" label={t('Hat adı')} value={name} onChange={(e) => setName(e.target.value)} required fullWidth autoFocus slotProps={{ htmlInput: { maxLength: 60 } }} />
          <BranchSelect branches={branches} value={branchId} onChange={(id) => { setBranchId(id); setWarehouseId(''); }} required fullWidth disabled={!!line} />
          <WarehouseSelect warehouses={warehouses} value={warehouseId} onChange={setWarehouseId} label={t('Depo')} required fullWidth disabled={!branchId} />
          <TextField
            size="small"
            label={t('Günlük çalışma süresi (dakika)')}
            value={minutes}
            onChange={(e) => setMinutes(e.target.value.replace(/\D/g, ''))}
            helperText={Number(minutes) > 0 ? t('Günde {fmtMinutes}', { fmtMinutes: fmtMinutes(Number(minutes)) }) : undefined}
            required
            fullWidth
            slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 4 } }}
          />
          <TextField size="small" label={t('Not')} value={note} onChange={(e) => setNote(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 300 } }} />
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Kategoriler
// ---------------------------------------------------------------------------

export function CategoriesTab({ businessId }: { businessId: string | undefined }) {
  const [archived, setArchived] = useState(false);
  const q = useProductionCategories(businessId, archived);
  const [edit, setEdit] = useState<ProductionCategory | 'new' | null>(null);
  const archive = useAccountMutation((api, v: { id: string; archived: boolean }) => api.post(`/production/categories/${v.id}/archive`, { archived: v.archived }), PRODUCTION_INVALIDATE);
  const items = q.data?.items ?? [];
  return (
    <>
      <Filters>
        <FormControlLabel control={<Switch size="small" checked={archived} onChange={(e) => setArchived(e.target.checked)} />} label={t('Arşivdekiler')} />
        <Box sx={{ flex: 1 }} />
        {q.data?.canManage && businessId && (
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEdit('new')}>
            {t('Kategori ekle')}
          </Button>
        )}
      </Filters>
      <ErrorAlert error={archive.error} />
      {q.isPending ? (
        <Loading rows={3} />
      ) : q.isError ? (
        <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState title={archived ? t('Arşivde kategori yok') : t('Reçete kategorisi yok')} text={t('Üretim reçetelerini kategorilere ayırın (ör. hamurlar, soslar, tatlılar); liste ve plan buna göre gruplanır.')} />
      ) : (
        <TableContainer component={Card} sx={{ overflowX: 'auto' }}>
          <Table size="small" aria-label={t('Reçete kategorileri')}>
            <TableHead>
              <TableRow>
                <TableCell>{t('Kategori')}</TableCell>
                <TableCell align="right">{t('Sıra')}</TableCell>
                <TableCell align="right">{t('Reçete')}</TableCell>
                <TableCell align="right">{t('İşlem|eylem')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {items.map((c) => (
                <TableRow key={c.id}>
                  <TableCell>{c.name}</TableCell>
                  <TableCell align="right" sx={numCell}>
                    {c.sortOrder}
                  </TableCell>
                  <TableCell align="right" sx={numCell}>
                    {c.recipeCount}
                  </TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    {q.data?.canManage && (
                      <>
                        {!c.archived && (
                          <Button size="small" onClick={() => setEdit(c)} aria-label={t('{name} kategorisini düzenle', { name: c.name })}>
                            {t('Düzenle')}
                          </Button>
                        )}
                        <Button size="small" color={c.archived ? 'primary' : 'inherit'} onClick={() => archive.mutate({ id: c.id, archived: !c.archived })} disabled={archive.isPending} aria-label={(c.archived ? t('{kategori} kategorisini arşivden çıkar', { kategori: c.name }) : t('{kategori} kategorisini arşive al', { kategori: c.name }))}>
                          {c.archived ? t('Geri al|arşiv') : t('Arşive al')}
                        </Button>
                      </>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {edit && businessId && <CategoryDialog businessId={businessId} category={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function CategoryDialog({ businessId, category, onClose }: { businessId: string; category: ProductionCategory | null; onClose(): void }) {
  const [name, setName] = useState(category?.name ?? '');
  const [order, setOrder] = useState(String(category?.sortOrder ?? 0));
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation(
    (api, body: Record<string, unknown>) => (category ? api.patch(`/production/categories/${category.id}`, body) : api.post('/production/categories', { businessId, ...body })),
    PRODUCTION_INVALIDATE,
  );
  const submit = () => {
    if (!name.trim()) return setError(t('Kategori adını yazın.'));
    const o = Number(order || 0);
    if (!Number.isInteger(o) || o < 0 || o > 9999) return setError(t('Sıra 0–9999 arasında bir tam sayı olmalı.'));
    setError(null);
    save.mutate({ name: name.trim(), sortOrder: o }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{category ? t('Kategoriyi düzenle') : t('Yeni reçete kategorisi')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField size="small" label={t('Kategori adı')} value={name} onChange={(e) => setName(e.target.value)} required fullWidth autoFocus slotProps={{ htmlInput: { maxLength: 60 } }} />
          <TextField size="small" label={t('Sıra')} value={order} onChange={(e) => setOrder(e.target.value.replace(/\D/g, ''))} fullWidth slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 4 } }} />
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
