/**
 * Şube × ürün stok matrisi: satır ürün, sütun şube (şubenin bütün
 * depolarının toplamı). Hücre etkin kritik/azami seviyeye göre renklenir;
 * şubeye özel seviye işaretlenir. Toplam sütunu ve Excel dışa aktarma.
 * Kritik hücreden, fazlası olan başka şubenin deposundan sevk talebi açılır.
 */
import { Alert, Box, Button, Card, Dialog, DialogActions, DialogContent, DialogTitle, Link, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { StatTile } from '../../../components/ui';
import { useAccountMutation, useAccountQuery } from '../../../lib/queries';
import { fmtQty, parseQty, productPath, showQty, stockQs } from '../../../lib/stock';
import { REQUEST_INVALIDATE, REQUEST_PATH } from '../../../lib/stockRequests';
import { ExportButtons, numCell, QtyField } from './common';
import { type MatrixCell, type MatrixFilter, type MatrixRow, STATUS_TEXT, useStockMatrix } from './levels2';

const COLOR: Record<MatrixCell['status'], string | undefined> = { CRITICAL: 'error.main', OVER: 'warning.dark', OK: undefined, NONE: 'text.disabled' };

function cellLabel(row: MatrixRow, branch: string, c: MatrixCell) {
  const u = row.unit.abbreviation;
  const parts = [`${row.name}, ${branch}: ${c.status === 'NONE' ? 'hareket yok' : showQty(c.quantity, row.unit, row.displayUnit)}`, STATUS_TEXT[c.status]];
  if (c.criticalLevel !== null) parts.push(`kritik ${fmtQty(c.criticalLevel)} ${u}`);
  if (c.maxLevel !== null) parts.push(`azami ${fmtQty(c.maxLevel)} ${u}`);
  if (c.overridden) parts.push('şubeye özel seviye');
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
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth aria-labelledby="sevk-talebi-baslik">
      <DialogTitle id="sevk-talebi-baslik">Sevk talebi{d ? `: ${d.product.name} · ${d.branch.name}` : ''}</DialogTitle>
      <DialogContent>
        {q.isPending ? (
          <Loading rows={2} />
        ) : q.isError || !d ? (
          <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
        ) : done ? (
          <Alert severity="success">
            Talep açıldı; tedarik eden depo onaylayıp sevk eder. <Link component={RouterLink} to={REQUEST_PATH}>Ürün taleplerine git</Link>
          </Alert>
        ) : (
          <Stack spacing={2} sx={{ mt: 0.5 }}>
            <Typography variant="body2">
              Şubede {fmtQty(d.quantity)} {u} var; kritik seviye {d.criticalLevel === null ? '–' : `${fmtQty(d.criticalLevel)} ${u}`}
              {d.maxLevel !== null ? `, azami ${fmtQty(d.maxLevel)} ${u}` : ''}. Önerilen: {fmtQty(d.suggested)} {u}.
            </Typography>
            {!d.critical && <Alert severity="info">Bu hücre artık kritik değil.</Alert>}
            {!d.product.requestable && <Alert severity="warning">Ürün kartında “talep edilebilir” kapalı; talep açılmaz. Ürün kartından açın.</Alert>}
            {d.sources.length === 0 ? (
              <Alert severity="warning">Kendi kritik seviyesinin üstünde fazlası olan başka şube deposu yok. Satın alma önerisinden sipariş verin.</Alert>
            ) : (
              <>
                <TextField select size="small" label="Veren depo" value={src?.warehouseId ?? ''} onChange={(e) => { setSourceId(e.target.value); setQty(null); }} fullWidth>
                  {d.sources.map((s) => (
                    <MenuItem key={s.warehouseId} value={s.warehouseId}>
                      {s.branchName} · {s.warehouseName}: en çok {fmtQty(s.available)} {u}
                    </MenuItem>
                  ))}
                </TextField>
                {d.warehouses.length > 1 && (
                  <TextField select size="small" label="Alan depo" value={wh} onChange={(e) => setWarehouseId(e.target.value)} fullWidth>
                    {d.warehouses.map((w) => (
                      <MenuItem key={w.id} value={w.id}>
                        {w.name}
                      </MenuItem>
                    ))}
                  </TextField>
                )}
                <QtyField label="Miktar" value={text} onChange={setQty} unit={u} error={amount === null || amount <= 0 || tooMuch} helperText={tooMuch ? `Bu depo en çok ${fmtQty(src!.available)} ${u} verebilir.` : undefined} />
                <TextField size="small" label="Not" placeholder="İsteğe bağlı" value={note} onChange={(e) => setNote(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 300 } }} />
              </>
            )}
            <ErrorAlert error={save.error} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{done ? 'Kapat' : 'Vazgeç'}</Button>
        {d && !done && d.sources.length > 0 && (
          <Button
            variant="contained"
            disabled={save.isPending || !d.critical || !d.product.requestable || !src || !wh || amount === null || amount <= 0 || tooMuch}
            onClick={() => save.mutate({ productId, branchId, warehouseId: wh, supplyWarehouseId: src!.warehouseId, quantity: amount, ...(note.trim() ? { note: note.trim() } : {}) }, { onSuccess: () => setDone(true) })}
          >
            Talep aç
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

export function BranchMatrixView({ filter, filtered }: { filter: MatrixFilter; filtered: boolean }) {
  const q = useStockMatrix(filter, !!filter.businessId);
  const data = q.data;
  const [transfer, setTransfer] = useState<{ productId: string; branchId: string } | null>(null);
  if (q.isPending && filter.businessId) return <Loading />;
  if (q.error) return <ErrorAlert error={q.error} />;
  if (!data) return null;
  if (data.branches.length === 0) return <EmptyState title="Görebildiğiniz şube yok" text="Matris, stok görme yetkiniz olan şubeleri sütun olarak gösterir." />;

  return (
    <>
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(3, 1fr)' }, mb: 2 }}>
        <StatTile label="Ürün" value={data.total.count} />
        <StatTile label="Kritik ürün" value={data.total.criticalProducts} trend={data.total.criticalProducts > 0 ? 'bad' : 'neutral'} />
        <StatTile label="Kritik hücre" value={data.total.criticalCells} note="Ürün × şube" />
      </Box>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ xs: 'flex-start', sm: 'center' }} spacing={1} sx={{ mb: 1 }}>
        <Typography variant="body2" color="text.secondary">
          {data.items.length} ürün · {data.branches.length} şube{data.truncated ? ' · Liste çok uzun: ilk kayıtlar gösteriliyor, tamamı için dışa aktarın.' : ''}
        </Typography>
        <ExportButtons path={`/stock/levels/matrix/export${stockQs(filter)}`} name="sube-stok-matrisi" disabled={data.items.length === 0} />
      </Stack>
      {data.items.length === 0 ? (
        <EmptyState title={filtered ? 'Süzgeçlere uyan ürün yok' : 'Henüz stokta izlenen ürün yok'} text={filtered ? 'Süzgeçleri değiştirin ya da aramayı temizleyin.' : 'Ürün kartı ekleyip stok girişi yapınca şube miktarları burada görünür.'} />
      ) : (
        <TableContainer component={Card} sx={{ maxHeight: '70vh' }}>
          <Table size="small" stickyHeader aria-label="Şube stok matrisi">
            <TableHead>
              <TableRow>
                <TableCell sx={{ position: 'sticky', left: 0, zIndex: 3, bgcolor: 'background.paper', minWidth: 140 }}>Ürün</TableCell>
                {data.branches.map((b) => (
                  <TableCell key={b.id} align="right" sx={{ whiteSpace: 'nowrap' }}>
                    {b.name}
                  </TableCell>
                ))}
                <TableCell align="right">Toplam</TableCell>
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
                            Kritik
                          </Typography>
                        )}
                        {c.status === 'CRITICAL' && data.branches.length > 1 && (
                          <Button size="small" sx={{ minWidth: 0, px: 0.5, py: 0 }} onClick={() => setTransfer({ productId: r.productId, branchId: c.branchId })} aria-label={`${r.name}, ${data.branches[i].name}: sevk talebi aç`}>
                            Sevk iste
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
        Hücre şubenin bütün depolarının toplamıdır. Kırmızı: şubenin kritik seviyesinde ya da altında; turuncu: azami seviyenin üstünde; * şubeye özel seviye. Kritik hücredeki “Sevk iste”, fazlası olan şubeden ürün talebi açar.
      </Typography>
      {transfer && <TransferRequestDialog productId={transfer.productId} branchId={transfer.branchId} onClose={() => setTransfer(null)} />}
    </>
  );
}
