import { useQueryClient } from '@tanstack/react-query';
import { Alert, Box, Card, Checkbox, Chip, FormControlLabel, Grid, Link, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { filterRowSx, StatTile } from '../../../components/ui';
import { type JournalEntry, previousMonthRange, qs, useJournal, useJournalBatches } from '../../../lib/accounting';
import { fmtDate, fmtDateTime, fmtMoney, fmtNumber } from '../../../lib/format';
import { invoicePath } from '../../../lib/ledger';
import { DownloadButton, TrialTable } from './shared';
import { currentLocale, t, tx } from '../../../i18n';

const LAYOUT_HINT: Record<string, string> = {
  GENEL: tx('Fiş, hesap kodu, hesap adı, açıklama, borç, alacak, cari ve vergi numarası sütunları; ISO tarih. Her programa sütun eşleyerek alınır.'),
  LUCA: tx('Fiş no, fiş tarihi, hesap kodu, evrak no ve tarihi, detay açıklama, borç, alacak; GG.AA.YYYY tarih.'),
  LOGO: tx('Fiş no, tarih, satır no, hesap kodu, belge no, açıklama, borç, alacak, işyeri; GG.AA.YYYY tarih.'),
  MIKRO: tx('Fiş tarihi, fiş sıra no, satır no, hesap kodu, açıklama, evrak no, borç, alacak; GG.AA.YYYY tarih.'),
  SAP: tx('Her fiş bir SAP belgesi (belge türü SA): belge ve kayıt tarihi, şirket kodu, referans, başlık metni, kayıt anahtarı (40 borç, 50 alacak), hesap, tutar, kalem metni; metinler SAP alan uzunluğuna kırpılır. Excel dosyasında belge başına "SAP denetimi" sayfası (denge, 999 kalem sınırı, kırpılan alanlar) vardır.'),
};

function todayIso() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

function EntryCard({ e }: { e: JournalEntry }) {
  return (
    <Card variant="outlined" sx={{ p: 1.5 }}>
      <Stack direction="row" justifyContent="space-between" gap={1} flexWrap="wrap" sx={{ mb: 1 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="subtitle2">
            #{e.no} · {fmtDate(e.date)} · {e.description}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {[e.documentNo, e.branchName].filter(Boolean).join(' · ')}
          </Typography>
        </Box>
        <Chip size="small" label={e.sourceLabel} />
      </Stack>
      <TableContainer>
        <Table size="small" aria-label={t('Fiş {no} satırları', { no: e.no })}>
          <TableHead>
            <TableRow>
              <TableCell>{t('Hesap')}</TableCell>
              <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{t('Açıklama')}</TableCell>
              <TableCell align="right">{t('Borç')}</TableCell>
              <TableCell align="right">{t('Alacak')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {e.lines.map((l, i) => (
              <TableRow key={i}>
                <TableCell>
                  <Typography variant="body2" component="span" fontWeight={600}>
                    {l.account.code}
                  </Typography>{' '}
                  <Typography variant="caption" color="text.secondary" component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>
                    {l.account.name}
                  </Typography>
                </TableCell>
                <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{l.text}</TableCell>
                <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                  {l.debit ? fmtMoney(l.debit) : ''}
                </TableCell>
                <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                  {l.credit ? fmtMoney(l.credit) : ''}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Card>
  );
}

/** Daha önce indirilen dosyalar: aynı belgelerle yeniden iner, işaretler değişmez. */
function Batches({ businessId }: { businessId: string }) {
  const q = useJournalBatches(businessId, true);
  if (q.isPending) return <Loading rows={2} />;
  if (q.isError) return <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data.items.length) return <Typography variant="body2" color="text.secondary">{t('Henüz aktarıldı sayılan dosya yok.')}</Typography>;
  return (
    <Stack component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
      {q.data.items.map((b) => {
        const label = t('{tarih} dosyasını yeniden indir', { tarih: fmtDateTime(b.exportedAt) });
        const path = `/accounting/journal/export${qs({ businessId, from: b.from, to: b.to, layout: b.layout, format: 'xlsx', batchId: b.batchId })}`;
        return (
          <Stack key={b.batchId} component="li" direction="row" useFlexGap flexWrap="wrap" justifyContent="space-between" alignItems="center" gap={1} sx={{ py: 1, borderTop: 1, borderColor: 'divider' }}>
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="body2">{fmtDateTime(b.exportedAt)}{b.exportedByName ? ` · ${b.exportedByName}` : ''}</Typography>
              <Typography variant="caption" color="text.secondary">
                {b.layout} · {t('{n} belge', { n: fmtNumber(b.documentCount) })} · {fmtDate(b.from)} – {fmtDate(b.to)}
              </Typography>
            </Box>
            {/* SAP dosyası şirket kodu ister; yukarıdaki alandan yeni dosya olarak alınır. */}
            {b.layout !== 'SAP' && <DownloadButton path={path} name={`yevmiye-${b.from}-${b.to}.xlsx`} label={t('Yeniden indir')} ariaLabel={label} />}
          </Stack>
        );
      })}
    </Stack>
  );
}

export function JournalTab({ businessId }: { businessId: string }) {
  const initial = previousMonthRange(todayIso());
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [layout, setLayout] = useState('GENEL');
  const [companyCode, setCompanyCode] = useState('1000');
  // u-muhasebe B2: satışlar adisyon bazında (her adisyon ayrı satış fişi) aktarılabilir.
  const [salesBasis, setSalesBasis] = useState<'INVOICE' | 'TICKET'>('INVOICE');
  const qc = useQueryClient();
  const [documents, setDocuments] = useState<'ALL' | 'NEW'>('ALL');
  const [mark, setMark] = useState(true);
  const companyError = layout === 'SAP' && !/^[A-Za-z0-9]{1,4}$/.test(companyCode) ? t('Şirket kodu en çok 4 harf ya da rakam.') : null;
  const rangeError = !from || !to ? t('Tarih aralığını seçin.') : to < from ? t('Bitiş tarihi başlangıçtan önce olamaz.') : null;
  const journal = useJournal(businessId, from, to, !rangeError, salesBasis, documents);
  const j = journal.data;
  const counts = j?.exportCounts;
  // İndirme belgeleri işaretler: sayılar ve dosya listesi yenilenir.
  const downloaded = () => {
    if (!counts || !mark) return;
    for (const key of ['accounting-journal', 'accounting-batches', 'ledger-invoices', 'ledger-invoice']) void qc.invalidateQueries({ queryKey: [key] });
  };
  const exportPath = (format: 'csv' | 'xlsx') => `/accounting/journal/export${qs({ businessId, from, to, layout, format, ...(layout === 'SAP' ? { companyCode } : {}), ...(salesBasis === 'TICKET' ? { salesBasis } : {}), ...(counts && documents === 'NEW' ? { documents } : {}), ...(counts && !mark ? { mark: false } : {}) })}`;
  return (
    <Stack spacing={2}>
      <Typography variant="body2" color="text.secondary">
        {t('Onaylı faturalar, ödeme ve tahsilatlar, giderler, kapanmış dönemlerin maliyet kapanışı ve yıl sonu amortismanı muhasebe fişine çevrilir. Her fiş borç ve alacakta dengelidir. Dosyayı muhasebecinize gönderin ya da muhasebe programının fiş aktarımıyla içe alın; canlı bağlantı gerekmez.')}
      </Typography>
      <Stack direction={{ xs: 'column', sm: 'row' }} gap={1.5} alignItems={{ sm: 'center' }} flexWrap="wrap" sx={filterRowSx}>
        <TextField size="small" type="date" label={t('Başlangıç')} value={from} onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
        <TextField size="small" type="date" label={t('Bitiş')} value={to} onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} />
        <TextField select size="small" label={t('Dosya düzeni')} value={layout} onChange={(e) => setLayout(e.target.value)} sx={{ minWidth: 240 }}>
          {(j?.layouts ?? [{ key: 'GENEL', label: t('Genel yevmiye') }]).map((l) => (
            <MenuItem key={l.key} value={l.key}>
              {l.label}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label={t('Satışlar')} value={salesBasis} onChange={(e) => setSalesBasis(e.target.value as 'INVOICE' | 'TICKET')} sx={{ minWidth: 200 }}>
          <MenuItem value="INVOICE">{t('Gelir faturasına göre')}</MenuItem>
          <MenuItem value="TICKET">{t('Adisyon bazında')}</MenuItem>
        </TextField>
        {counts && (
          <TextField select size="small" label={t('Dosyaya girecekler')} value={documents} onChange={(e) => setDocuments(e.target.value as 'ALL' | 'NEW')} sx={{ minWidth: 220 }}>
            <MenuItem value="ALL">{t('Bütün fişler')}</MenuItem>
            <MenuItem value="NEW">{t('Yalnız yeni ve değişen belgeler')}</MenuItem>
          </TextField>
        )}
        {layout === 'SAP' && (
          <TextField size="small" label={t('SAP şirket kodu')} value={companyCode} onChange={(e) => setCompanyCode(e.target.value.trim())} error={!!companyError} helperText={companyError ?? 'BUKRS'} sx={{ width: 140 }} inputProps={{ maxLength: 4 }} />
        )}
        <Stack direction="row" gap={1}>
          <DownloadButton path={exportPath('xlsx')} name={`yevmiye-${salesBasis === 'TICKET' ? 'adisyon-' : ''}${from}-${to}.xlsx`} label={t('Excel')} disabled={!!rangeError || !!companyError || !j?.entryCount} onDone={downloaded} />
          <DownloadButton path={exportPath('csv')} name={`yevmiye-${salesBasis === 'TICKET' ? 'adisyon-' : ''}${from}-${to}.csv`} label="CSV" disabled={!!rangeError || !!companyError || !j?.entryCount} onDone={downloaded} />
        </Stack>
      </Stack>
      {counts && <FormControlLabel control={<Checkbox checked={mark} onChange={(e) => setMark(e.target.checked)} />} label={t('İndirince belgeleri muhasebeye geçti say')} />}
      {counts && documents === 'NEW' && <Alert severity="info">{t('Yalnız fatura, ödeme ve tahsilat fişleri girer. Gider, adisyon ve kapanış fişleri için bütün fişleri seçin.')}</Alert>}
      <Typography variant="caption" color="text.secondary">
        {t(LAYOUT_HINT[layout])}{' '}{t('İlk aktarımda muhasebe programınızın şablonuyla sütunları karşılaştırın.')}
      </Typography>
      {layout !== 'GENEL' && (
        <Alert severity="warning" data-testid="duzen-denenmedi">
          {t('Denenmedi: bu düzen programın yaygın fiş aktarım şablonuna göre hazırlandı, gerçek {program} kurulumuna yüklenerek doğrulanmadı. İlk aktarımı deneme şirketinde yapın.', { program: layout === 'LUCA' ? 'Luca' : layout === 'LOGO' ? 'Logo' : 'Mikro' })}
        </Alert>
      )}
      {salesBasis === 'TICKET' && (
        <Alert severity="info">{t('Adisyon bazında: kapanan her adisyon kendi satış fişi olur (adisyon no, KDV oranlarına göre satış ve KDV, ödeme türüne göre kasa/banka). Aynı satış için gelir faturası da kesildiyse iki kez sayılmaması için muhasebecinizle hangisinin aktarılacağını belirleyin.')}</Alert>
      )}
      {rangeError && <Alert severity="warning">{rangeError}</Alert>}
      {journal.isPending && !rangeError && <Loading label={t('Fişler hazırlanıyor')} />}
      <ErrorAlert error={journal.error} />
      {j && !rangeError && (
        <>
          {j.warnings.map((w) => (
            <Alert key={w} severity="warning">
              {w}
            </Alert>
          ))}
          {counts && (
            <Typography variant="body2" role="status">
              {t('Bu aralıktaki belgeler: {yeni} geçmedi, {gecen} geçti, {degisen} yeniden aktarılmalı, {cikan} çıkarılmalı.', { yeni: fmtNumber(counts.none), gecen: fmtNumber(counts.exported), degisen: fmtNumber(counts.changed), cikan: fmtNumber(counts.removed) })}
            </Typography>
          )}
          {!!j.removedDocuments?.length && (
            <Alert severity="warning">
              <Typography variant="body2" fontWeight={600}>{t('Bu belgeleri muhasebe programından elle çıkarın; geçtikten sonra onayları kalktı ya da iptal edildiler.')}</Typography>
              {j.removedDocuments.map((d) => (
                <Typography key={d.id} variant="body2">
                  {d.deleted ? d.documentNo : <Link component={RouterLink} to={invoicePath(d.id)}>{d.documentNo}</Link>} · {fmtDate(d.documentDate)} · {fmtMoney(d.grandTotal)}
                </Typography>
              ))}
            </Alert>
          )}
          <Grid container spacing={2}>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Fiş|yevmiye')} value={j.entryCount.toLocaleString(currentLocale())} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Toplam borç')} value={fmtMoney(j.totals.debit)} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Toplam alacak')} value={fmtMoney(j.totals.credit)} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Denge')} value={j.totals.debit === j.totals.credit ? t('Dengeli') : t('Dengesiz')} />
            </Grid>
          </Grid>
          {j.entryCount === 0 ? (
            <EmptyState title={t('Bu aralıkta fiş yok')} text={t('Onaylı fatura, ödeme, gider ya da kapanmış dönem bulunmadı. Aralığı değiştirin.')} />
          ) : (
            <>
              <Typography variant="subtitle2">{t('Hesap özeti')}</Typography>
              <TrialTable rows={j.trial} label={t('Hesap özeti')} />
              <Typography variant="subtitle2">
                {t('Fişler')}{j.entryCount > j.entries.length ? ' ' + t('(ilk {length}; tamamı dosyada)', { length: j.entries.length }) : ''}
              </Typography>
              <Stack spacing={1.5}>
                {j.entries.map((e) => (
                  <EntryCard key={e.no} e={e} />
                ))}
              </Stack>
            </>
          )}
          {counts && (
            <Box>
              <Typography variant="subtitle2" sx={{ mb: 1 }}>{t('İndirilen dosyalar')}</Typography>
              <Batches businessId={businessId} />
            </Box>
          )}
        </>
      )}
    </Stack>
  );
}
