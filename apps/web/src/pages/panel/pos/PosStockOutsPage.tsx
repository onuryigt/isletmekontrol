/**
 * Tükenen ürünler (POS-3 geriye dönük, D3-8): şubede şu an "tükendi" ya da
 * kalan adet sayacıyla işaretli ürün ve seçenekler; kim, ne zaman işaretledi.
 * Yönetici işareti buradan kaldırabilir ("Satışa aç"); bütün terminallere
 * anında yansır. İşaretleme satış ekranında yapılır (POS_STOCK_OUT).
 */
import RemoveShoppingCartOutlinedIcon from '@mui/icons-material/RemoveShoppingCartOutlined';
import { Box, Button, Card, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import { useState } from 'react';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { useAccountMutation, useAccountQuery } from '../../../lib/queries';
import { BranchPicker, NoUnits, useNarrow, usePosBranch } from './common';

export interface BranchStockOut {
  id: string;
  kind: 'ITEM' | 'OPTION';
  menuItemId: string | null;
  optionId: string | null;
  name: string;
  remaining: number | null;
  soldOut: boolean;
  setByName: string;
  createdAt: string;
}

export const POS_STOCK_OUTS_KEY = 'pos-branch-stock-outs';

export function stockOutWhen(iso: string, now = Date.now()): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === new Date(now).toDateString()) return `Bugün ${time}`;
  return `${d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' })} ${time}`;
}

export function PosStockOutsPage() {
  const ds = useDs();
  const narrow = useNarrow();
  const { units, branch, setBranchId } = usePosBranch();
  const list = useAccountQuery<{ branch: { id: string; name: string }; items: BranchStockOut[] }>(POS_STOCK_OUTS_KEY, `/pos/branch-stock-outs?branchId=${branch?.id ?? ''}`, !!branch, [branch?.id]);
  const remove = useAccountMutation((api, id: string) => api.delete(`/pos/branch-stock-outs/${id}`), [POS_STOCK_OUTS_KEY]);
  const [confirm, setConfirm] = useState<BranchStockOut | null>(null);

  if (units.query.isPending) return <Loading />;
  if (units.query.isError) return <ErrorAlert error={units.query.error} />;
  const items = list.data && list.data.branch.id === branch?.id ? list.data.items : undefined;

  return (
    <>
      <PageHeader title="Tükenen ürünler" subtitle="Satış ekranında tükendi işaretlenen ürün ve seçenekler. Buradan satışa açabilirsiniz; bütün terminallere hemen yansır." />
      {!branch ? (
        <NoUnits />
      ) : (
        <>
          <Stack direction="row" spacing={1.5} sx={{ mb: 2 }}>
            <BranchPicker branches={units.branches} value={branch.id} onChange={setBranchId} />
          </Stack>
          {list.isError ? (
            <ErrorAlert error={list.error} />
          ) : !items ? (
            <Loading label="Liste yükleniyor" />
          ) : items.length === 0 ? (
            <EmptyState
              icon={<RemoveShoppingCartOutlinedIcon />}
              title="Şu an tükenen ürün yok"
              text={`${branch.name} şubesinde her şey satışta. Satış ekranında "Tükendi" düğmesiyle ürün ya da seçenek işaretlenir; kalan adet sayacı da konabilir.`}
            />
          ) : (
            <Card variant="outlined">
              <ErrorAlert error={remove.error} />
              {narrow ? (
                <Stack component="ul" aria-label="Tükenenler" sx={{ listStyle: 'none', m: 0, p: 0 }} divider={<Box sx={{ borderTop: `1px solid ${ds.line}` }} />}>
                  {items.map((s) => (
                    <Stack key={s.id} component="li" direction="row" spacing={1} alignItems="center" sx={{ p: 1.5 }}>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography sx={{ fontWeight: 600 }} noWrap>
                          {s.name}
                        </Typography>
                        <Typography sx={{ fontSize: 12, color: ds.ink3 }}>
                          {s.setByName} · {stockOutWhen(s.createdAt)}
                        </Typography>
                        <Box sx={{ mt: 0.5 }}>
                          <Status s={s} />
                        </Box>
                      </Box>
                      <Button size="small" variant="outlined" onClick={() => setConfirm(s)} aria-label={`${s.name}: satışa aç`} sx={{ minHeight: 40 }}>
                        Satışa aç
                      </Button>
                    </Stack>
                  ))}
                </Stack>
              ) : (
                <Table aria-label="Tükenenler">
                  <TableHead>
                    <TableRow>
                      <TableCell>Ad</TableCell>
                      <TableCell>Tür</TableCell>
                      <TableCell>Durum</TableCell>
                      <TableCell>İşaretleyen</TableCell>
                      <TableCell>Ne zaman</TableCell>
                      <TableCell align="right">
                        <Box component="span" sx={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
                          İşlem
                        </Box>
                      </TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {items.map((s) => (
                      <TableRow key={s.id} hover>
                        <TableCell sx={{ fontWeight: 600 }}>{s.name}</TableCell>
                        <TableCell>{s.kind === 'ITEM' ? 'Ürün' : 'Seçenek'}</TableCell>
                        <TableCell>
                          <Status s={s} />
                        </TableCell>
                        <TableCell>{s.setByName}</TableCell>
                        <TableCell sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{stockOutWhen(s.createdAt)}</TableCell>
                        <TableCell align="right">
                          <Button size="small" variant="outlined" onClick={() => setConfirm(s)} aria-label={`${s.name}: satışa aç`}>
                            Satışa aç
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Card>
          )}
        </>
      )}
      <ConfirmDialog
        open={!!confirm}
        title="Satışa aç"
        text={confirm ? `${confirm.name} yeniden satışa açılsın mı? ${confirm.remaining !== null && !confirm.soldOut ? 'Kalan adet sayacı da kalkar. ' : ''}Bütün terminallerde hemen eklenebilir olur.` : ''}
        confirmLabel="Satışa aç"
        busy={remove.isPending}
        error={remove.error}
        onClose={() => {
          setConfirm(null);
          remove.reset();
        }}
        onConfirm={() => confirm && remove.mutate(confirm.id, { onSuccess: () => setConfirm(null) })}
      />
    </>
  );
}

function Status({ s }: { s: BranchStockOut }) {
  return s.soldOut ? <StatusBadge status="critical" label="Tükendi" /> : <StatusBadge status="behind" label={`${s.remaining} kaldı`} />;
}
