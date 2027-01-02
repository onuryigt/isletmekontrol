/**
 * Şube × ürün stok matrisi: satır ürün, sütun şube (şubenin bütün
 * depolarının toplamı). Hücre etkin kritik/azami seviyeye göre renklenir;
 * şubeye özel seviye işaretlenir. Toplam sütunu ve Excel dışa aktarma.
 * Kritik hücreden, fazlası olan başka şubenin deposundan sevk talebi açılır.
 */
import { Alert, Box, Button, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Link, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { StatTile } from '../../../components/ui';
import { useAccountMutation, useAccountQuery } from '../../../lib/queries';
import { fmtQty, parseQty, productPath, showQty, stockQs } from '../../../lib/stock';
import { REQUEST_INVALIDATE, REQUEST_PATH } from '../../../lib/stockRequests';
import { ExportButtons, numCell, QtyField, useUrlParam } from './common';
import { type MatrixCell, type MatrixFilter, type MatrixRow, statusText, useStockMatrix } from './levels2';
import { EmptyCritical, missingNote } from './criticalCoverage';
import { t } from '../../../i18n';

const COLOR: Record<MatrixCell['status'], string | undefined> = { CRITICAL: 'error.main', OVER: 'warning.dark', OK: undefined, NONE: 'text.disabled' };

function cellLabel(row: MatrixRow, branch: string, c: MatrixCell) {
  const u = row.unit.abbreviation;
  const parts = [`${row.name}, ${branch}: ${c.status === 'NONE' ? t('hareket yok') : showQty(c.quantity, row.unit, row.displayUnit)}`, t(statusText(c.status, c.criticalLevel))];
  if (c.criticalLevel !== null) parts.push(t('kritik {miktar}', { miktar: `${fmtQty(c.criticalLevel)} ${u}` }));
  if (c.maxLevel !== null) parts.push(t('azami {miktar}', { miktar: `${fmtQty(c.maxLevel)} ${u}` }));
  if (c.overridden) parts.push(t('şubeye özel seviye'));
  return parts.join(' · ');
}

interface TransferOptions {
  product: { id: string; name: string; code: string; requestable: boolean; unit: { id: string; abbreviation: string } };
  branch: { id: string; name: string };
  quantity: number;
  criticalLevel: number | null;
  maxLevel: number | null;
  critical: boolean;
  suggested: number;
  warehouses: { id: string; name: string; isSales: boolean }[];
  sources: { warehouseId: string; warehouseName: string; branchId: string; branchName: string; quantity: number; branchQuantity: number; branchCritical: number | null; available: number }[];
}

/** Kritik hücreden sevk talebi: fazlası olan başka şubenin deposu seçilir; miktar o deponun verebileceğini aşamaz (sunucu da denetler). */
function TransferRequestDialog({ productId, branchId, onClose }: { productId: string; branchId: string; onClose(): void }) {
  const path = `/stock/levels/matrix/transfer-options${stockQs({ productId, branchId })}`;
  const q = useAccountQuery<TransferOptions>('stock-matrix-transfer', path, true, [path]);
  const d = q.data;
  const [warehouseId, setWarehouseId] = useState('');
  const [sourceId, setSourceId] = useState('');
  const [qty, setQty] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [done, setDone] = useState(false);
  const save = useAccountMutation((api, body: Record<string, unknown>) => api.post('/stock/levels/matrix/transfer-request', body), [...REQUEST_INVALIDATE, 'stock-matrix-transfer']);
  const wh = warehouseId || d?.warehouses.find((w) => w.isSales)?.id || d?.warehouses[0]?.id || '';
  const src = d?.sources.find((s) => s.warehouseId === (sourceId || d.sources[0]?.warehouseId));
  const text = qty ?? (d && src ? String(Math.min(d.suggested || src.available, src.available)).replace('.', ',') : '');
  const amount = parseQty(text);
  const u = d?.product.unit.abbreviation ?? '';
  const tooMuch = !!src && amount !== null && amount > src.available;
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth aria-labelledby="sevk-talebi-baslik">
      <DialogTitle id="sevk-talebi-baslik">{t('Sevk talebi')}{d ? `: ${d.product.name} · ${d.branch.name}` : ''}</DialogTitle>
      <DialogContent>
        {q.isPending ? (
          <Loading rows={2} />
        ) : q.isError || !d ? (
          <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
        ) : done ? (
          <Alert severity="success">
            {t('Talep açıldı; tedarik eden depo onaylayıp sevk eder.')}{' '}<Link component={RouterLink} to={REQUEST_PATH}>{t('Ürün taleplerine git')}</Link>
          </Alert>
        ) : (
          <Stack spacing={2} sx={{ mt: 0.5 }}>
            <Typography variant="body2">
              {t('Şubede {miktar} var; kritik seviye {kritik}', { miktar: `${fmtQty(d.quantity)} ${u}`, kritik: d.criticalLevel === null ? '–' : `${fmtQty(d.criticalLevel)} ${u}` })}
              {d.maxLevel !== null ? t(', azami {azami}', { azami: `${fmtQty(d.maxLevel)} ${u}` }) : ''}{t('. Önerilen: {miktar}.', { miktar: `${fmtQty(d.suggested)} ${u}` })}
            </Typography>
            {!d.critical && <Alert severity="info">{t('Bu hücre artık kritik değil.')}</Alert>}
            {!d.product.requestable && <Alert severity="warning">{t('Ürün kartında “talep edilebilir” kapalı; talep açılmaz. Ürün kartından açın.')}</Alert>}
            {d.sources.length === 0 ? (
              <Alert severity="warning">{t('Kendi kritik seviyesinin üstünde fazlası olan başka şube deposu yok. Satın alma önerisinden sipariş verin.')}</Alert>
            ) : (
              <>
                <TextField select size="small" label={t('Veren depo')} value={src?.warehouseId ?? ''} onChange={(e) => { setSourceId(e.target.value); setQty(null); }} fullWidth>
                  {d.sources.map((s) => (
                    <MenuItem key={s.warehouseId} value={s.warehouseId}>
                      {s.branchName} · {t('{depo}: en çok {miktar}', { depo: s.warehouseName, miktar: `${fmtQty(s.available)} ${u}` })}
                    </MenuItem>
                  ))}
                </TextField>
                {d.warehouses.length > 1 && (
                  <TextField select size="small" label={t('Alan depo')} value={wh} onChange={(e) => setWarehouseId(e.target.value)} fullWidth>
                    {d.warehouses.map((w) => (
                      <MenuItem key={w.id} value={w.id}>
                        {w.name}
                      </MenuItem>
                    ))}
                  </TextField>
                )}
                <QtyField label={t('Miktar')} value={text} onChange={setQty} unit={u} error={amount === null || amount <= 0 || tooMuch} helperText={tooMuch ? t('Bu depo en çok {miktar} {u} verebilir.', { miktar: fmtQty(src!.available), u }) : undefined} />
                <TextField size="small" label={t('Not')} placeholder={t('İsteğe bağlı')} value={note} onChange={(e) => setNote(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 300 } }} />
              </>
            )}
            <ErrorAlert error={save.error} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{done ? t('Kapat') : t('Vazgeç')}</Button>
        {d && !done && d.sources.length > 0 && (
          <Button
            variant="contained"
            disabled={save.isPending || !d.critical || !d.product.requestable || !src || !wh || amount === null || amount <= 0 || tooMuch}
            onClick={() => save.mutate({ productId, branchId, warehouseId: wh, supplyWarehouseId: src!.warehouseId, quantity: amount, ...(note.trim() ? { note: note.trim() } : {}) }, { onSuccess: () => setDone(true) })}
          >
            {t('Talep aç')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

export function BranchMatrixView({ filter: base, filtered: narrowed }: { filter: MatrixFilter; filtered: boolean }) {
  const [shown, setShown] = useUrlParam('arsiv');
  const archived: MatrixFilter['archived'] = shown === 'include' || shown === 'only' ? shown : undefined;
  const filter = { ...base, archived };
  const filtered = narrowed || !!archived;
  const q = useStockMatrix(filter, !!filter.businessId);
  const data = q.data;
  const [transfer, setTransfer] = useState<{ productId: string; branchId: string } | null>(null);
  // Eski sunucu süzgeci tanımaz ve satırda `archived` göndermez: seçim çizilmez.
  const canPick = !!archived || data?.items.some((r) => r.archived !== undefined);
  const picker = canPick && (
    <TextField select size="small" label={t('Ürünler')} value={archived ?? ''} onChange={(e) => setShown(e.target.value)} sx={{ width: { xs: '100%', sm: 280 } }} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
      <MenuItem value="">{t('Etkin ürünler')}</MenuItem>
      <MenuItem value="include">{t('Stoğu kalan arşivliler de')}</MenuItem>
      <MenuItem value="only">{t('Yalnız stoğu kalan arşivliler')}</MenuItem>
    </TextField>
  );
  if (q.isPending && filter.businessId) return <Loading />;
  if (q.error) return <Stack spacing={2} alignItems="flex-start">{picker}<ErrorAlert error={q.error} onRetry={() => void q.refetch()} /></Stack>;
  if (!data) return null;
  if (data.branches.length === 0) return <EmptyState title={t('Görebildiğiniz şube yok')} text={t('Matris, stok görme yetkiniz olan şubeleri sütun olarak gösterir.')} />;

  return (
    <>
      {picker && <Box sx={{ mb: 2 }}>{picker}</Box>}
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(3, 1fr)' }, mb: 2 }}>
        <StatTile label={t('Ürün')} value={data.total.count} />
        <StatTile label={t('Kritik ürün')} value={data.total.criticalProducts} trend={data.total.criticalProducts > 0 ? 'bad' : 'neutral'} note={missingNote(data.total)} />
        <StatTile label={t('Kritik hücre')} value={data.total.criticalCells} note={t('Ürün × şube')} />
      </Box>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ xs: 'flex-start', sm: 'center' }} spacing={1} sx={{ mb: 1 }}>
        <Typography variant="body2" color="text.secondary">
          {t('{urun} ürün · {sube} şube', { urun: data.items.length, sube: data.branches.length })}{data.truncated ? t(' · Liste çok uzun: ilk kayıtlar gösteriliyor, tamamı için dışa aktarın.') : ''}
        </Typography>
        <ExportButtons path={`/stock/levels/matrix/export${stockQs(filter)}`} name="sube-stok-matrisi" disabled={data.items.length === 0} />
      </Stack>
      {data.items.length === 0 && base.critical ? (
        <EmptyCritical coverage={data.total} filtered={!!(base.categoryId || base.q || archived)} fallback={{ title: t('Süzgeçlere uyan ürün yok'), text: t('Süzgeçleri değiştirin ya da aramayı temizleyin.') }} />
      ) : data.items.length === 0 ? (
        <EmptyState title={filtered ? t('Süzgeçlere uyan ürün yok') : t('Henüz stokta izlenen ürün yok')} text={filtered ? t('Süzgeçleri değiştirin ya da aramayı temizleyin.') : t('Ürün kartı ekleyip stok girişi yapınca şube miktarları burada görünür.')} />
      ) : (
        <TableContainer component={Card} sx={{ maxHeight: '70vh' }}>
          <Table size="small" stickyHeader aria-label={t('Şube stok matrisi')}>
            <TableHead>
              <TableRow>
                <TableCell sx={{ position: 'sticky', left: 0, zIndex: 3, bgcolor: 'background.paper', minWidth: 140 }}>{t('Ürün')}</TableCell>
                {data.branches.map((b) => (
                  <TableCell key={b.id} align="right" sx={{ whiteSpace: 'nowrap' }}>
                    {b.name}
                  </TableCell>
                ))}
                <TableCell align="right">{t('Toplam')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {data.items.map((r) => (
                <TableRow key={r.productId} hover>
                  <TableCell sx={{ position: 'sticky', left: 0, zIndex: 1, bgcolor: 'background.paper' }}>
                    <Link component={RouterLink} to={productPath(r.productId)} underline="hover" color="inherit" sx={{ fontWeight: 500 }}>
                      {r.name}
                    </Link>
                    <Typography variant="caption" color="text.secondary" display="block">
                      {r.code}
                    </Typography>
                    {r.archived && <Chip size="small" variant="outlined" label={t('Arşivde')} sx={{ mt: 0.5 }} />}
                  </TableCell>
                  {r.cells.map((c, i) => {
                    const label = cellLabel(r, data.branches[i].name, c);
                    return (
                      <TableCell key={c.branchId} align="right" aria-label={label} sx={{ ...numCell, color: COLOR[c.status], fontWeight: c.status === 'CRITICAL' ? 600 : undefined }}>
                        <Tooltip title={label}>
                          <span>
                            {c.status === 'NONE' ? '–' : showQty(c.quantity, r.unit, r.displayUnit)}
                            {c.overridden && (
                              <Box component="span" aria-hidden sx={{ ml: 0.5, color: 'text.secondary' }}>
                                *
                              </Box>
                            )}
                          </span>
                        </Tooltip>
                        {c.status === 'CRITICAL' && (
                          <Typography variant="caption" display="block" sx={{ color: 'error.main' }}>
                            {t('Kritik')}
                          </Typography>
                        )}
                        {c.status === 'CRITICAL' && !r.archived && data.branches.length > 1 && (
                          <Button size="small" sx={{ minWidth: 0, px: 0.5, py: 0 }} onClick={() => setTransfer({ productId: r.productId, branchId: c.branchId })} aria-label={t('{name}, {name2}: sevk talebi aç', { name: r.name, name2: data.branches[i].name })}>
                            {t('Sevk iste')}
                          </Button>
                        )}
                      </TableCell>
                    );
                  })}
                  <TableCell align="right" sx={{ ...numCell, fontWeight: 500 }}>
                    {showQty(r.total, r.unit, r.displayUnit)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
        {t('Hücre şubenin bütün depolarının toplamıdır. Kırmızı: şubenin kritik seviyesinde ya da altında; turuncu: azami seviyenin üstünde; * şubeye özel seviye. Kritik hücredeki “Sevk iste”, fazlası olan şubeden ürün talebi açar.')}
      </Typography>
      {transfer && <TransferRequestDialog productId={transfer.productId} branchId={transfer.branchId} onClose={() => setTransfer(null)} />}
    </>
  );
}
