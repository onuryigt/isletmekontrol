/**
 * Şube × ürün stok matrisi: satır ürün, sütun şube (şubenin bütün
 * depolarının toplamı). Hücre etkin kritik/azami seviyeye göre renklenir;
 * şubeye özel seviye işaretlenir. Toplam sütunu ve Excel dışa aktarma.
 */
import { Box, Card, Link, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tooltip, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { StatTile } from '../../../components/ui';
import { fmtQty, productPath, showQty, stockQs } from '../../../lib/stock';
import { ExportButtons, numCell } from './common';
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

export function BranchMatrixView({ filter, filtered }: { filter: MatrixFilter; filtered: boolean }) {
  const q = useStockMatrix(filter, !!filter.businessId);
  const data = q.data;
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
        Hücre şubenin bütün depolarının toplamıdır. Kırmızı: şubenin kritik seviyesinde ya da altında; turuncu: azami seviyenin üstünde; * şubeye özel seviye.
      </Typography>
    </>
  );
}
