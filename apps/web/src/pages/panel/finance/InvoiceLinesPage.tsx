/**
 * Fatura kalemleri: onaylı faturaların satırları tek listede. Süzgeçler,
 * dışa aktarma ve ürün adına göre tedarikçi bazında fiyat geçmişi.
 */
import { Alert, Button, Card, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { StatusBadge } from '../../../components/ui';
import { financeQs } from '../../../lib/finance';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { changeLabel, qtyInput, useInvoiceLines, usePriceHistory } from '../../../lib/ledger';
import { ExportButtons, FilterBar, useRange } from './common';
import { NUM, PartySelect, TagChips, TagFilter, useLedgerBranches } from './ledgerCommon';

const KINDS = [
  { value: '', label: 'Bütün türler' },
  { value: 'PURCHASE', label: 'Gider faturası' },
  { value: 'SALES', label: 'Gelir faturası' },
  { value: 'DISPATCH', label: 'İrsaliye' },
];

function PriceHistoryDialog({ productName, branchId, stockProductId, onClose }: { productName: string; branchId: string; stockProductId?: string | null; onClose(): void }) {
  // u-muhasebe A14: stok kartına bağlı satırda kart bazında karşılaştırma (tedarikçiler farklı adla yazsa da).
  const [byStock, setByStock] = useState<string>(stockProductId ?? '');
  const history = usePriceHistory(productName, { branchId, stockProductId: byStock || undefined });
  const h = history.data;
  const cards = h?.stockProducts ?? [];
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth aria-labelledby="price-history-title">
      <DialogTitle id="price-history-title">Fiyat geçmişi: {productName}</DialogTitle>
      <DialogContent>
        {history.isPending && <Loading />}
        <ErrorAlert error={history.error} />
        {(cards.length > 0 || byStock) && (
          <TextField select size="small" label="Karşılaştırma" value={byStock} onChange={(e) => setByStock(e.target.value)} sx={{ mb: 2, minWidth: 260 }}>
            <MenuItem value="">Satır adına göre: {productName}</MenuItem>
            {cards.map((c) => (
              <MenuItem key={c.id} value={c.id}>
                Stok kartına göre: {c.name}
              </MenuItem>
            ))}
            {byStock && !cards.some((c) => c.id === byStock) && <MenuItem value={byStock}>Stok kartına göre</MenuItem>}
          </TextField>
        )}
        {h && h.suppliers.length === 0 && <Typography color="text.secondary">Bu ürün için onaylı gider faturası yok.</Typography>}
        {h?.cheapest && (
          <Alert severity="info" sx={{ mb: 2 }}>
            Son alışlara göre en uygun fiyat: {h.cheapest}
          </Alert>
        )}
        {h?.suppliers.map((s) => (
          <Stack key={s.partyId ?? s.partyName} sx={{ mb: 2 }} role="group" aria-label={`${s.partyName} fiyatları`}>
            <Stack direction="row" justifyContent="space-between" alignItems="baseline" spacing={2}>
              <Typography variant="subtitle2">{s.partyName}</Typography>
              <Typography variant="body2" sx={NUM}>
                Son: {fmtMoney(s.lastPrice)} / {s.unit}
                {s.changePct !== null ? ` · ${changeLabel(s.changePct)}` : ''}
              </Typography>
            </Stack>
            {!!s.aboveCheapestPct && s.aboveCheapestPct > 0 && (
              <Typography variant="caption" color="warning.main">
                En uygun tedarikçiden %{s.aboveCheapestPct.toLocaleString('tr-TR', { maximumFractionDigits: 1 })} pahalı
              </Typography>
            )}
            {byStock && s.names && s.names.length > 0 && (
              <Typography variant="caption" color="text.secondary">
                Faturadaki adı: {s.names.join(', ')}
              </Typography>
            )}
            <Typography variant="caption" color="text.secondary">
              {s.count} alış · en düşük {fmtMoney(s.minPrice)} · en yüksek {fmtMoney(s.maxPrice)}
            </Typography>
            <Table size="small" aria-label={`${s.partyName} alışları`}>
              <TableBody>
                {s.points.slice(0, 12).map((pt) => (
                  <TableRow key={`${pt.invoiceId}-${pt.date}-${pt.unitNet}-${pt.quantity}`}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(pt.date)}</TableCell>
                    <TableCell>{pt.documentNo}</TableCell>
                    <TableCell align="right" sx={NUM}>
                      {qtyInput(pt.quantity)} {pt.unit}
                    </TableCell>
                    <TableCell align="right" sx={NUM}>
                      {fmtMoney(pt.unitNet)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Stack>
        ))}
        <Typography variant="caption" color="text.secondary">
          Fiyatlar KDV hariç ve satır iskontosu düşülmüş birim fiyattır. Yalnızca onaylı gider faturaları sayılır.
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Kapat</Button>
      </DialogActions>
    </Dialog>
  );
}

export function InvoiceLinesPage() {
  const scope = useLedgerBranches();
  const { range, setRange, error: rangeError } = useRange(90);
  const [kind, setKind] = useState('');
  const [partyId, setPartyId] = useState<string | null>(null);
  const [tagId, setTagId] = useState('');
  const [vatRate, setVatRate] = useState('');
  const [q, setQ] = useState('');
  const [history, setHistory] = useState<{ name: string; stockProductId: string | null } | null>(null);
  const filter = { from: range.from, to: range.to, branchId: scope.branchId, kind, partyId: partyId ?? '', tagId, vatRate, q: q.trim() };
  const list = useInvoiceLines(filter);
  const data = list.data;

  return (
    <>
      <PageHeader title="Fatura kalemleri" subtitle="Onaylı faturaların satırları: ne, kimden, kaça alındı. Ürün adına tıklayınca fiyat geçmişi açılır." />
      <FilterBar branches={scope.branches} branchId={scope.branchId} onBranch={scope.setBranchId} range={range} onRange={setRange}>
        <TextField select size="small" label="Belge türü" value={kind} onChange={(e) => setKind(e.target.value)} sx={{ minWidth: 160 }}>
          {KINDS.map((k) => (
            <MenuItem key={k.value} value={k.value}>
              {k.label}
            </MenuItem>
          ))}
        </TextField>
        <PartySelect businessId={scope.businessId} value={partyId} onChange={(p) => setPartyId(p?.id ?? null)} label="Cari" sx={{ width: 220 }} />
        <TextField data-tour="muh-kalem-kdv" select size="small" label="KDV oranı" value={vatRate} onChange={(e) => setVatRate(e.target.value)} sx={{ minWidth: 130 }}>
          <MenuItem value="">Bütün oranlar</MenuItem>
          {[20, 10, 1, 0].map((r) => (
            <MenuItem key={r} value={String(r)}>
              %{r}
            </MenuItem>
          ))}
        </TextField>
        <TagFilter businessId={scope.businessId} value={tagId} onChange={setTagId} />
        <TextField size="small" label="Ara" placeholder="Ürün adı ya da belge no" value={q} onChange={(e) => setQ(e.target.value)} slotProps={{ htmlInput: { maxLength: 80 } }} />
      </FilterBar>
      {rangeError && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {rangeError}
        </Alert>
      )}
      {list.isPending && <Loading />}
      <ErrorAlert error={scope.scope.error ?? list.error} />
      {data && (
        <>
          <Stack data-tour="muh-kalem-disa-aktar" direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {data.totals.count} kalem · matrah {fmtMoney(data.totals.base)} · KDV {fmtMoney(data.totals.vat)} · toplam {fmtMoney(data.totals.total)}
              {data.truncated ? ' · Liste çok uzun: tamamı için dışa aktarın.' : ''}
            </Typography>
            <ExportButtons path={`/finance/invoice-lines/export${financeQs(filter)}`} name="fatura-kalemleri" disabled={data.items.length === 0} />
          </Stack>
          {data.items.length === 0 ? (
            <EmptyState title="Bu aralıkta onaylı fatura kalemi yok" text="Kalemler fatura onaylandıktan sonra burada görünür." />
          ) : (
            <TableContainer component={Card}>
              <Table data-tour="muh-kalem-tablo" size="small" aria-label="Fatura kalemleri">
                <TableHead>
                  <TableRow>
                    <TableCell>Tarih</TableCell>
                    <TableCell>Ürün</TableCell>
                    <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>Cari</TableCell>
                    <TableCell align="right">Miktar</TableCell>
                    <TableCell align="right">Birim fiyat</TableCell>
                    <TableCell align="right" sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                      KDV
                    </TableCell>
                    <TableCell align="right">Toplam</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.items.map((l) => (
                    <TableRow key={l.id} hover>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(l.documentDate)}</TableCell>
                      <TableCell>
                        <Button size="small" onClick={() => setHistory({ name: l.productName, stockProductId: l.stockProductId ?? null })} aria-label={`${l.productName} fiyat geçmişi`} sx={{ textTransform: 'none', p: 0, minWidth: 0, textAlign: 'left' }}>
                          {l.productName}
                        </Button>
                        <Typography variant="caption" color="text.secondary" component="div">
                          {l.kindLabel} · {l.documentNo}
                        </Typography>
                        <TagChips tags={l.tags} />
                      </TableCell>
                      <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{l.partyName ?? '–'}</TableCell>
                      <TableCell align="right" sx={NUM}>
                        {qtyInput(l.quantity)} {l.unit}
                      </TableCell>
                      <TableCell align="right" sx={NUM}>
                        {fmtMoney(l.unitNet)}
                        {l.changePct !== null && l.changePct !== 0 && (
                          <Typography variant="caption" component="div">
                            <StatusBadge status={l.changePct > 0 ? 'critical' : 'ahead'} label={changeLabel(l.changePct) ?? ''} />
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell align="right" sx={{ ...NUM, display: { xs: 'none', md: 'table-cell' } }}>
                        %{l.vatRate} · {fmtMoney(l.vat)}
                      </TableCell>
                      <TableCell align="right" sx={NUM}>
                        {fmtMoney(l.total)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </>
      )}
      {history && <PriceHistoryDialog productName={history.name} stockProductId={history.stockProductId} branchId={scope.branchId} onClose={() => setHistory(null)} />}
    </>
  );
}
