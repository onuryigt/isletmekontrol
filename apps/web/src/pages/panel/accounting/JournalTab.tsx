import { Alert, Box, Card, Chip, Grid, MenuItem, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { StatTile } from '../../../components/ui';
import { type JournalEntry, previousMonthRange, qs, useJournal } from '../../../lib/accounting';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { DownloadButton, TrialTable } from './shared';

const LAYOUT_HINT: Record<string, string> = {
  GENEL: 'Fiş, hesap kodu, hesap adı, açıklama, borç, alacak, cari ve vergi numarası sütunları; ISO tarih. Her programa sütun eşleyerek alınır.',
  LUCA: 'Fiş no, fiş tarihi, hesap kodu, evrak no ve tarihi, detay açıklama, borç, alacak; GG.AA.YYYY tarih.',
  LOGO: 'Fiş no, tarih, satır no, hesap kodu, belge no, açıklama, borç, alacak, işyeri; GG.AA.YYYY tarih.',
  MIKRO: 'Fiş tarihi, fiş sıra no, satır no, hesap kodu, açıklama, evrak no, borç, alacak; GG.AA.YYYY tarih.',
  SAP: 'Her fiş bir SAP belgesi (belge türü SA): belge ve kayıt tarihi, şirket kodu, referans, başlık metni, kayıt anahtarı (40 borç, 50 alacak), hesap, tutar, kalem metni; metinler SAP alan uzunluğuna kırpılır. Excel dosyasında belge başına "SAP denetimi" sayfası (denge, 999 kalem sınırı, kırpılan alanlar) vardır.',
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
      <Table size="small" aria-label={`Fiş ${e.no} satırları`}>
        <TableHead>
          <TableRow>
            <TableCell>Hesap</TableCell>
            <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>Açıklama</TableCell>
            <TableCell align="right">Borç</TableCell>
            <TableCell align="right">Alacak</TableCell>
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
    </Card>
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
  const companyError = layout === 'SAP' && !/^[A-Za-z0-9]{1,4}$/.test(companyCode) ? 'Şirket kodu en çok 4 harf ya da rakam.' : null;
  const rangeError = !from || !to ? 'Tarih aralığını seçin.' : to < from ? 'Bitiş tarihi başlangıçtan önce olamaz.' : null;
  const journal = useJournal(businessId, from, to, !rangeError, salesBasis);
  const j = journal.data;
  const exportPath = (format: 'csv' | 'xlsx') => `/accounting/journal/export${qs({ businessId, from, to, layout, format, ...(layout === 'SAP' ? { companyCode } : {}), ...(salesBasis === 'TICKET' ? { salesBasis } : {}) })}`;
  return (
    <Stack spacing={2}>
      <Typography variant="body2" color="text.secondary">
        Onaylı faturalar, ödeme ve tahsilatlar, giderler, kapanmış dönemlerin maliyet kapanışı ve yıl sonu amortismanı muhasebe fişine çevrilir. Her fiş borç ve alacakta dengelidir. Dosyayı muhasebecinize gönderin ya da muhasebe programının fiş
        aktarımıyla içe alın; canlı bağlantı gerekmez.
      </Typography>
      <Stack direction={{ xs: 'column', sm: 'row' }} gap={1.5} alignItems={{ sm: 'center' }} flexWrap="wrap">
        <TextField size="small" type="date" label="Başlangıç" value={from} onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
        <TextField size="small" type="date" label="Bitiş" value={to} onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} />
        <TextField select size="small" label="Dosya düzeni" value={layout} onChange={(e) => setLayout(e.target.value)} sx={{ minWidth: 240 }}>
          {(j?.layouts ?? [{ key: 'GENEL', label: 'Genel yevmiye' }]).map((l) => (
            <MenuItem key={l.key} value={l.key}>
              {l.label}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label="Satışlar" value={salesBasis} onChange={(e) => setSalesBasis(e.target.value as 'INVOICE' | 'TICKET')} sx={{ minWidth: 200 }}>
          <MenuItem value="INVOICE">Gelir faturasına göre</MenuItem>
          <MenuItem value="TICKET">Adisyon bazında</MenuItem>
        </TextField>
        {layout === 'SAP' && (
          <TextField size="small" label="SAP şirket kodu" value={companyCode} onChange={(e) => setCompanyCode(e.target.value.trim())} error={!!companyError} helperText={companyError ?? 'BUKRS'} sx={{ width: 140 }} inputProps={{ maxLength: 4 }} />
        )}
        <Stack direction="row" gap={1}>
          <DownloadButton path={exportPath('xlsx')} name={`yevmiye-${salesBasis === 'TICKET' ? 'adisyon-' : ''}${from}-${to}.xlsx`} label="Excel" disabled={!!rangeError || !!companyError || !j?.entryCount} />
          <DownloadButton path={exportPath('csv')} name={`yevmiye-${salesBasis === 'TICKET' ? 'adisyon-' : ''}${from}-${to}.csv`} label="CSV" disabled={!!rangeError || !!companyError || !j?.entryCount} />
        </Stack>
      </Stack>
      <Typography variant="caption" color="text.secondary">
        {LAYOUT_HINT[layout]} İlk aktarımda muhasebe programınızın şablonuyla sütunları karşılaştırın.
      </Typography>
      {layout !== 'GENEL' && (
        <Alert severity="warning" data-testid="duzen-denenmedi">
          Denenmedi: bu düzen programın yaygın fiş aktarım şablonuna göre hazırlandı, gerçek {layout === 'LUCA' ? 'Luca' : layout === 'LOGO' ? 'Logo' : 'Mikro'} kurulumuna yüklenerek doğrulanmadı. İlk aktarımı deneme şirketinde yapın.
        </Alert>
      )}
      {salesBasis === 'TICKET' && (
        <Alert severity="info">Adisyon bazında: kapanan her adisyon kendi satış fişi olur (adisyon no, KDV oranlarına göre satış ve KDV, ödeme türüne göre kasa/banka). Aynı satış için gelir faturası da kesildiyse iki kez sayılmaması için muhasebecinizle hangisinin aktarılacağını belirleyin.</Alert>
      )}
      {rangeError && <Alert severity="warning">{rangeError}</Alert>}
      {journal.isPending && !rangeError && <Loading label="Fişler hazırlanıyor" />}
      <ErrorAlert error={journal.error} />
      {j && !rangeError && (
        <>
          {j.warnings.map((w) => (
            <Alert key={w} severity="warning">
              {w}
            </Alert>
          ))}
          <Grid container spacing={2}>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Fiş" value={j.entryCount.toLocaleString('tr-TR')} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Toplam borç" value={fmtMoney(j.totals.debit)} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Toplam alacak" value={fmtMoney(j.totals.credit)} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Denge" value={j.totals.debit === j.totals.credit ? 'Dengeli' : 'Dengesiz'} />
            </Grid>
          </Grid>
          {j.entryCount === 0 ? (
            <EmptyState title="Bu aralıkta fiş yok" text="Onaylı fatura, ödeme, gider ya da kapanmış dönem bulunmadı. Aralığı değiştirin." />
          ) : (
            <>
              <Typography variant="subtitle2">Hesap özeti</Typography>
              <TrialTable rows={j.trial} label="Hesap özeti" />
              <Typography variant="subtitle2">
                Fişler{j.entryCount > j.entries.length ? ` (ilk ${j.entries.length}; tamamı dosyada)` : ''}
              </Typography>
              <Stack spacing={1.5}>
                {j.entries.map((e) => (
                  <EntryCard key={e.no} e={e} />
                ))}
              </Stack>
            </>
          )}
        </>
      )}
    </Stack>
  );
}
