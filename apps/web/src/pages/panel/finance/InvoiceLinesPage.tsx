/**
 * Fatura kalemleri: onaylı faturaların satırları tek listede. Süzgeçler,
 * dışa aktarma ve ürün adına göre tedarikçi bazında fiyat geçmişi.
 */
import { Alert, Button, Card, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { StackedTable } from '../../../components/table/StackedTable';
import { useState } from 'react';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { KEEP_VISIBLE, StatusBadge } from '../../../components/ui';
import { financeQs } from '../../../lib/finance';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { changeLabel, qtyInput, useInvoiceLines, usePriceHistory } from '../../../lib/ledger';
import { ExportButtons, FilterBar, useRange } from './common';
import { NUM, PartySelect, TagChips, TagFilter, useLedgerBranches } from './ledgerCommon';
import { currentLocale, t, tx } from '../../../i18n';

const KINDS = [
  { value: '', label: tx('Bütün türler') },
  { value: 'PURCHASE', label: tx('Gider faturası') },
  { value: 'SALES', label: tx('Gelir faturası') },
  { value: 'DISPATCH', label: tx('İrsaliye') },
];

function PriceHistoryDialog({ productName, branchId, stockProductId, onClose }: { productName: string; branchId: string; stockProductId?: string | null; onClose(): void }) {
  // u-muhasebe A14: stok kartına bağlı satırda kart bazında karşılaştırma (tedarikçiler farklı adla yazsa da).
  const [byStock, setByStock] = useState<string>(stockProductId ?? '');
  const history = usePriceHistory(productName, { branchId, stockProductId: byStock || undefined });
  const h = history.data;
  const cards = h?.stockProducts ?? [];
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth aria-labelledby="price-history-title">
      <DialogTitle id="price-history-title">{t('Fiyat geçmişi:')}{' '}{productName}</DialogTitle>
      <DialogContent>
        {history.isPending && <Loading />}
        <ErrorAlert error={history.error} />
        {(cards.length > 0 || byStock) && (
          <TextField select size="small" label={t('Karşılaştırma')} value={byStock} onChange={(e) => setByStock(e.target.value)} sx={{ mb: 2, minWidth: 260 }}>
            <MenuItem value="">{t('Satır adına göre:')}{' '}{productName}</MenuItem>
            {cards.map((c) => (
              <MenuItem key={c.id} value={c.id}>
                {t('Stok kartına göre:')}{' '}{c.name}
              </MenuItem>
            ))}
            {byStock && !cards.some((c) => c.id === byStock) && <MenuItem value={byStock}>{t('Stok kartına göre')}</MenuItem>}
          </TextField>
        )}
        {h && h.suppliers.length === 0 && <Typography color="text.secondary">{t('Bu ürün için onaylı gider faturası yok.')}</Typography>}
        {h?.cheapest && (
          <Alert severity="info" sx={{ mb: 2 }}>
            {t('Son alışlara göre en uygun fiyat:')}{' '}{h.cheapest}
          </Alert>
        )}
        {h?.suppliers.map((s) => (
          <Stack key={s.partyId ?? s.partyName} sx={{ mb: 2 }} role="group" aria-label={t('{partyName} fiyatları', { partyName: s.partyName })}>
            <Stack direction="row" justifyContent="space-between" alignItems="baseline" spacing={2}>
              <Typography variant="subtitle2">{s.partyName}</Typography>
              <Typography variant="body2" sx={NUM}>
                {t('Son:')}{' '}{fmtMoney(s.lastPrice)} / {s.unit}
                {s.changePct !== null ? ` · ${changeLabel(s.changePct)}` : ''}
              </Typography>
            </Stack>
            {!!s.aboveCheapestPct && s.aboveCheapestPct > 0 && (
              <Typography variant="caption" color="warning.main">
                {t('En uygun tedarikçiden %{oran} pahalı', { oran: s.aboveCheapestPct.toLocaleString(currentLocale(), { maximumFractionDigits: 1 }) })}
              </Typography>
            )}
            {byStock && s.names && s.names.length > 0 && (
              <Typography variant="caption" color="text.secondary">
                {t('Faturadaki adı:')}{' '}{s.names.join(', ')}
              </Typography>
            )}
            <Typography variant="caption" color="text.secondary">
              {t('{n} alış · en düşük {dusuk} · en yüksek {yuksek}', { n: s.count, dusuk: fmtMoney(s.minPrice), yuksek: fmtMoney(s.maxPrice) })}
            </Typography>
            <StackedTable>
              <Table size="small" aria-label={t('{partyName} alışları', { partyName: s.partyName })}>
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
            </StackedTable>
          </Stack>
        ))}
        <Typography variant="caption" color="text.secondary">
          {t('Fiyatlar KDV hariç ve satır iskontosu düşülmüş birim fiyattır. Yalnızca onaylı gider faturaları sayılır.')}
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('Kapat')}</Button>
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
      <PageHeader title={t('Fatura kalemleri')} subtitle={t('Onaylı faturaların satırları: ne, kimden, kaça alındı. Ürün adına tıklayınca fiyat geçmişi açılır.')} />
      <FilterBar branches={scope.branches} branchId={scope.branchId} onBranch={scope.setBranchId} range={range} onRange={setRange}>
        <TextField select size="small" label={t('Belge türü')} value={kind} onChange={(e) => setKind(e.target.value)} sx={{ minWidth: 160 }}>
          {KINDS.map((k) => (
            <MenuItem key={k.value} value={k.value}>
              {t(k.label)}
            </MenuItem>
          ))}
        </TextField>
        <PartySelect businessId={scope.businessId} value={partyId} onChange={(p) => setPartyId(p?.id ?? null)} label={t('Cari')} sx={{ width: 220 }} />
        <TextField data-tour="muh-kalem-kdv" select size="small" label={t('KDV oranı')} value={vatRate} onChange={(e) => setVatRate(e.target.value)} sx={{ minWidth: 130 }}>
          <MenuItem value="">{t('Bütün oranlar')}</MenuItem>
          {[20, 10, 1, 0].map((r) => (
            <MenuItem key={r} value={String(r)}>
              %{r}
            </MenuItem>
          ))}
        </TextField>
        <TagFilter businessId={scope.businessId} value={tagId} onChange={setTagId} />
        <TextField {...KEEP_VISIBLE} size="small" label={t('Ara')} placeholder={t('Ürün adı ya da belge no')} value={q} onChange={(e) => setQ(e.target.value)} slotProps={{ htmlInput: { maxLength: 80 } }} />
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
              {t('{n} kalem · matrah {matrah} · KDV {kdv} · toplam {toplam}', { n: data.totals.count, matrah: fmtMoney(data.totals.base), kdv: fmtMoney(data.totals.vat), toplam: fmtMoney(data.totals.total) })}
              {data.truncated ? t(' · Liste çok uzun: tamamı için dışa aktarın.') : ''}
            </Typography>
            <ExportButtons path={`/finance/invoice-lines/export${financeQs(filter)}`} name="fatura-kalemleri" disabled={data.items.length === 0} />
          </Stack>
          {data.items.length === 0 ? (
            <EmptyState title={t('Bu aralıkta onaylı fatura kalemi yok')} text={t('Kalemler fatura onaylandıktan sonra burada görünür.')} />
          ) : (
            <StackedTable component={Card}>
              <Table data-tour="muh-kalem-tablo" size="small" aria-label={t('Fatura kalemleri')}>
                <TableHead>
                  <TableRow>
                    <TableCell>{t('Tarih')}</TableCell>
                    <TableCell>{t('Ürün')}</TableCell>
                    <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{t('Cari')}</TableCell>
                    <TableCell align="right">{t('Miktar')}</TableCell>
                    <TableCell align="right">{t('Birim fiyat')}</TableCell>
                    <TableCell align="right" sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                      {t('KDV')}
                    </TableCell>
                    <TableCell align="right">{t('Toplam')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.items.map((l) => (
                    <TableRow key={l.id} hover>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(l.documentDate)}</TableCell>
                      <TableCell>
                        <Button size="small" onClick={() => setHistory({ name: l.productName, stockProductId: l.stockProductId ?? null })} aria-label={t('{productName} fiyat geçmişi', { productName: l.productName })} sx={{ textTransform: 'none', p: 0, minWidth: 0, textAlign: 'left' }}>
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
            </StackedTable>
          )}
        </>
      )}
      {history && <PriceHistoryDialog productName={history.name} stockProductId={history.stockProductId} branchId={scope.branchId} onClose={() => setHistory(null)} />}
    </>
  );
}
