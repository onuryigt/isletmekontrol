import AddIcon from '@mui/icons-material/Add';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import KeyIcon from '@mui/icons-material/Key';
import UploadIcon from '@mui/icons-material/UploadFile';
import {
  Alert,
  Box,
  Button,
  Card,
  CardActions,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  Link,
  List,
  ListItem,
  ListItemText,
  MenuItem,
  Radio,
  RadioGroup,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import type { Branch, SalesImportRecord, SalesImportResult, SalesMappingDto, SalesPreview, SalesSource } from '../../api/types';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { StatusBadge } from '../../components/ui';
import { API_BASE } from '../../config';
import { fmtDateTime, fmtMoney, fmtNumber } from '../../lib/format';
import { useAccountMutation, useBranches, useBusinesses } from '../../lib/queries';
import { countersText } from '../../lib/posHub';
import { useSession } from '../../lib/session';
import { Cell, guessDecimal, guessMapping, MappingField, readSheetFile, SalesMapping, SheetError, Table as SheetTable } from '../../lib/sheet';
import { branchesWithoutKey, idleKeys, lastActivity, sinceText, sourceHealth, sourcesSummary } from './salesSourceInsights';
import { t as translate, tx, currentLocale } from '../../i18n';
import { withParts } from './textParts';

export const SOURCE_KIND_LABEL: Record<SalesSource['kind'], string> = {
  FILE: tx('Dosya (CSV/Excel)'),
  API: tx('Kasa gönderiyor'),
  PULL: tx('Kasadan çekiliyor'),
  POS: tx('Satış ekranı'),
};

/** Sunucunun kabul ettiği en fazla veri satırı. */
export const MAX_IMPORT_ROWS = 20_000;

export const FIELD_LABEL: Record<MappingField, string> = {
  externalId: tx('Fiş / adisyon no'),
  date: tx('Tarih'),
  time: tx('Saat'),
  branch: tx('Şube'),
  total: tx('Fiş toplamı'),
  discount: tx('İndirim'),
  tax: tx('KDV'),
  payment: tx('Ödeme türü'),
  status: tx('Durum (iptal)'),
  type: tx('Belge türü (iade)'),
  itemName: tx('Ürün adı'),
  category: tx('Kategori'),
  productCode: tx('Ürün kodu'),
  quantity: tx('Miktar'),
  unitPrice: tx('Birim fiyat'),
  lineTotal: tx('Satır tutarı'),
};

const RECEIPT_FIELDS: MappingField[] = ['externalId', 'date', 'time', 'branch', 'total', 'discount', 'tax', 'payment', 'status', 'type'];
const ITEM_FIELDS: MappingField[] = ['itemName', 'category', 'productCode', 'quantity', 'unitPrice', 'lineTotal'];

/** Eşlemede eksik zorunlu alanlar; sunucu da aynı kuralı uygular. */
export function missingFields(m: SalesMapping, fixedBranch: boolean): string[] {
  const c = m.columns;
  const out: string[] = [];
  if (!c.externalId) out.push(translate(FIELD_LABEL.externalId));
  if (!c.date) out.push(translate(FIELD_LABEL.date));
  if (!fixedBranch && !c.branch) out.push(translate(FIELD_LABEL.branch));
  if (m.rowMode === 'RECEIPT' && !c.total) out.push(translate(FIELD_LABEL.total));
  if (m.rowMode === 'ITEM') {
    if (!c.itemName) out.push(translate(FIELD_LABEL.itemName));
    if (!c.lineTotal && !c.unitPrice) out.push(translate('{a} ya da {b}', { a: translate(FIELD_LABEL.lineTotal), b: translate(FIELD_LABEL.unitPrice) }));
  }
  return out;
}

/**
 * Dosyaya göre başlangıç eşlemesi: kaynağın kayıtlı eşlemesindeki bütün
 * sütunlar dosyada varsa o kullanılır, yoksa başlıklardan tahmin edilir.
 */
export function initialMapping(saved: SalesMappingDto | null, table: SheetTable): SalesMapping {
  const headers = (table[0] ?? []).map((h) => (h === null ? '' : String(h)));
  if (saved) {
    const cols = Object.values(saved.columns ?? {});
    if (cols.length && cols.every((c) => headers.includes(c))) return { ...saved, columns: { ...saved.columns } } as SalesMapping;
  }
  const m = guessMapping(headers);
  const money = m.columns.total ?? m.columns.lineTotal ?? m.columns.unitPrice;
  if (money) {
    const i = headers.indexOf(money);
    m.decimalSeparator = guessDecimal(table.slice(1, 200).map((r) => r[i] ?? null));
  }
  return m;
}

/** Kasa yazılımının satış göndereceği adres. */
export function pushEndpoint(origin = typeof window === 'undefined' ? '' : window.location.origin): string {
  const base = /^https?:\/\//.test(API_BASE) ? API_BASE : `${origin}${API_BASE}`;
  return `${base.replace(/\/$/, '')}/integrations/sales`;
}

export function SalesSourcesPage() {
  const { api, accountId } = useSession();
  const businesses = useBusinesses();
  const branches = useBranches();
  const sources = useQuery({
    queryKey: ['sales-sources', accountId],
    queryFn: () => api.get<SalesSource[]>('/sales-sources'),
    enabled: !!accountId,
  });
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState<SalesSource | null>(null);
  const [history, setHistory] = useState<SalesSource | null>(null);
  const [keyFor, setKeyFor] = useState<SalesSource | null>(null);
  const [archiving, setArchiving] = useState<SalesSource | null>(null);
  const [revoking, setRevoking] = useState<{ source: SalesSource; keyId: string; name: string } | null>(null);
  const archive = useAccountMutation<string>((a, id) => a.delete(`/sales-sources/${id}`), ['sales-sources']);
  const now = new Date();
  const revoke = useAccountMutation<{ sourceId: string; keyId: string }>((a, v) => a.delete(`/sales-sources/${v.sourceId}/keys/${v.keyId}`), ['sales-sources']);

  return (
    <>
      <PageHeader
        title={translate('Satış kaynakları')}
        subtitle={translate('Kasa satışlarını iki yolla alabilirsiniz: kasadan indirdiğiniz CSV/Excel dosyasını yükleyerek ya da kasa yazılımının satışları otomatik göndermesiyle.')}
        action={
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)} disabled={!businesses.data?.length}>
            {translate('Yeni kaynak')}
          </Button>
        }
      />
      <ErrorAlert error={sources.error} />
      {sources.isPending && <Loading />}
      {!!sources.data?.length && (
        <Typography variant="body2" color="text.secondary" aria-label={translate('Kaynak özeti')} sx={{ mb: 2 }}>
          {sourcesSummary(sources.data, now)}
        </Typography>
      )}
      {sources.data && sources.data.length === 0 && (
        <EmptyState
          title={translate('Henüz satış kaynağı yok')}
          text={translate('Kasanızdan satış raporunu CSV ya da Excel olarak indirip yükleyebilirsiniz. Sütunları bir kez eşlersiniz, sonraki dosyalar aynı eşlemeyle okunur.')}
          action={
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)} disabled={!businesses.data?.length}>
              {translate('İlk kaynağı ekle')}
            </Button>
          }
        />
      )}
      <Stack spacing={2} data-tour="c-satis-kaynak-liste">
        {sources.data?.map((s) => (
          <Card key={s.id} data-testid={`source-${s.id}`}>
            <CardContent>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                <Typography variant="h6">{s.name}</Typography>
                <Chip size="small" label={translate(SOURCE_KIND_LABEL[s.kind])} color={s.kind === 'FILE' ? 'default' : 'primary'} />
                <SourceBadge source={s} now={now} />
              </Stack>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                {s.businessName}
                {s.kind === 'FILE' && ` · ${s.branchName ? translate('bütün satışlar {branchName} şubesine', { branchName: s.branchName }) : translate('şube dosyadaki sütundan')}`} · {translate('{n} satış', { n: fmtNumber(s.salesCount) })}
                {s.kind === 'API' && lastActivity(s) && translate(' · son satış {sinceText}', { sinceText: sinceText(lastActivity(s)!, now) })}
              </Typography>
              {s.kind === 'API' && (
                <Typography variant="body2" color="text.secondary" data-testid={`source-today-${s.id}`}>
                  {translate('Son 24 saat:')} {countersText(s.today) || translate('gönderim yok')}
                  {s.paused ? (s.pauseReason ? translate(' · Duraklatıldı: {neden}, gönderimler reddediliyor', { neden: s.pauseReason }) : translate(' · Duraklatıldı, gönderimler reddediliyor')) : ''}
                  {(s.today?.rejected ?? 0) > 0 && (
                    <>
                      {' · '}
                      <Link component={RouterLink} to={`/panel/kasa-merkezi?sekme=olaylar&kaynak=${s.id}&sonuc=REJECTED`}>
                        {translate('retleri gör')}
                      </Link>
                    </>
                  )}
                </Typography>
              )}
              <SourceWarnings source={s} branches={branches.data ?? []} now={now} />
              {s.kind === 'FILE' && (
                <Typography variant="body2" color="text.secondary">
                  {s.lastImport ? translate('Son dosya: {fileName}, {fmtDateTime} ({createdCount} yeni fiş)', { fileName: s.lastImport.fileName, fmtDateTime: fmtDateTime(s.lastImport.createdAt), createdCount: s.lastImport.createdCount }) : translate('Henüz dosya yüklenmedi.')}
                  {!s.mapping && translate(' İlk dosyada sütunları eşleyeceksiniz.')}
                </Typography>
              )}
              {s.kind === 'API' && (
                <Box sx={{ mt: 1 }}>
                  {s.apiKeys.length === 0 ? (
                    <Typography variant="body2" color="text.secondary">
                      {translate('Henüz anahtar yok. Her şube için bir anahtar oluşturup kasa firmasına ya da kasa yazılımına verin.')}
                    </Typography>
                  ) : (
                    <List dense disablePadding>
                      {s.apiKeys.map((k) => (
                        <ListItem
                          key={k.id}
                          disableGutters
                          secondaryAction={
                            <Button size="small" color="error" onClick={() => setRevoking({ source: s, keyId: k.id, name: k.name })}>
                              {translate('İptal et')}
                            </Button>
                          }
                        >
                          <ListItemText
                            primary={`${k.name} · ${k.branchName}`}
                            secondary={`${k.prefix}… · ${k.lastUsedAt ? translate('son kullanım {fmtDateTime}', { fmtDateTime: fmtDateTime(k.lastUsedAt) }) : translate('henüz kullanılmadı')}`}
                          />
                        </ListItem>
                      ))}
                    </List>
                  )}
                </Box>
              )}
            </CardContent>
            <CardActions sx={{ px: 2, pb: 2, flexWrap: 'wrap', gap: 1 }}>
              {s.kind === 'POS' ? (
                <Button variant="contained" component={RouterLink} to="/panel/satis-ekrani/katalog">
                  {translate('Satış ekranı ayarları')}
                </Button>
              ) : s.kind === 'PULL' ? (
                <Button variant="contained" component={RouterLink} to={`/panel/kasa-merkezi?kaynak=${s.id}`}>
                  {translate('Kasa bağlantı merkezinde aç')}
                </Button>
              ) : s.kind === 'FILE' ? (
                <>
                  <Button variant="contained" startIcon={<UploadIcon />} onClick={() => setImporting(s)}>
                    {translate('Dosya yükle')}
                  </Button>
                  <Button onClick={() => setHistory(s)}>{translate('Yükleme geçmişi')}</Button>
                </>
              ) : (
                <Button variant="contained" startIcon={<KeyIcon />} onClick={() => setKeyFor(s)}>
                  {translate('Anahtar oluştur')}
                </Button>
              )}
              {s.kind !== 'POS' && (
                <Button color="error" onClick={() => setArchiving(s)}>
                  {translate('Kaynağı kapat')}
                </Button>
              )}
            </CardActions>
          </Card>
        ))}
      </Stack>
      {creating && <NewSourceDialog onClose={() => setCreating(false)} businesses={businesses.data ?? []} branches={branches.data ?? []} />}
      {importing && <ImportDialog source={importing} onClose={() => setImporting(null)} />}
      {history && <HistoryDialog source={history} onClose={() => setHistory(null)} />}
      {keyFor && <KeyDialog source={keyFor} branches={(branches.data ?? []).filter((b) => b.businessId === keyFor.businessId && !b.archivedAt)} onClose={() => setKeyFor(null)} />}
      <ConfirmDialog
        open={!!archiving}
        title={translate('Kaynak kapatılsın mı?')}
        text={translate('Bu kaynaktan yeni satış alınmaz, anahtarları da iptal edilir. Şimdiye kadar gelen satışlar raporlarda kalır.')}
        confirmLabel={translate('Kapat')}
        danger
        busy={archive.isPending}
        error={archive.error}
        onClose={() => {
          archive.reset();
          setArchiving(null);
        }}
        onConfirm={() => archive.mutate(archiving!.id, { onSuccess: () => setArchiving(null) })}
      />
      <ConfirmDialog
        open={!!revoking}
        title={translate('Anahtar iptal edilsin mi?')}
        text={translate('"{anahtar}" anahtarıyla gelen istekler bundan sonra reddedilir. Kasa yazılımına yeni bir anahtar vermeniz gerekir.', { anahtar: revoking?.name ?? '' })}
        confirmLabel={translate('İptal et')}
        danger
        busy={revoke.isPending}
        error={revoke.error}
        onClose={() => {
          revoke.reset();
          setRevoking(null);
        }}
        onConfirm={() => revoke.mutate({ sourceId: revoking!.source.id, keyId: revoking!.keyId }, { onSuccess: () => setRevoking(null) })}
      />
    </>
  );
}

function SourceBadge({ source, now }: { source: SalesSource; now: Date }) {
  const h = sourceHealth(source, now);
  return <StatusBadge status={h.status} label={h.label} />;
}

/** Kurulumu yarım kalmış kasa bağlantısı: anahtarı olmayan şube, kasaya verilmemiş anahtar. */
function SourceWarnings({ source, branches, now }: { source: SalesSource; branches: Branch[]; now: Date }) {
  const missing = branchesWithoutKey(source, branches);
  const idle = idleKeys(source, now);
  if (!missing.length && !idle.length) return null;
  return (
    <Stack spacing={0.25} sx={{ mt: 0.5 }} aria-label={translate('Kurulum uyarıları')}>
      {missing.length > 0 && (
        <Typography variant="body2" color="warning.main">
          {translate('Anahtarı olmayan şube: {subeler}. Bu şubelerin satışları gelmez.', { subeler: missing.join(', ') })}
        </Typography>
      )}
      {idle.length > 0 && (
        <Typography variant="body2" color="warning.main">
          {translate('Hiç kullanılmamış anahtar: {anahtarlar}. Kasa yazılımına girildiğini kontrol edin.', { anahtarlar: idle.join(', ') })}
        </Typography>
      )}
    </Stack>
  );
}

function NewSourceDialog({ onClose, businesses, branches }: { onClose(): void; businesses: { id: string; name: string }[]; branches: Branch[] }) {
  const [businessId, setBusinessId] = useState(businesses[0]?.id ?? '');
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'FILE' | 'API'>('FILE');
  const [branchId, setBranchId] = useState('');
  const list = branches.filter((b) => b.businessId === businessId && !b.archivedAt);
  const create = useAccountMutation<void, SalesSource>(
    (a) => a.post('/sales-sources', { businessId, name: name.trim(), kind, ...(kind === 'FILE' && branchId ? { branchId } : {}) }),
    ['sales-sources'],
  );
  return (
    <Dialog open onClose={create.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{translate('Yeni satış kaynağı')}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={create.error} />
        <Stack spacing={2} sx={{ mt: 1 }}>
          {businesses.length > 1 && (
            <TextField select label={translate('İşletme')} value={businessId} onChange={(e) => (setBusinessId(e.target.value), setBranchId(''))}>
              {businesses.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          <TextField label={translate('Ad')} placeholder={translate('Ör. Kasa raporu, Merkez kasa')} value={name} onChange={(e) => setName(e.target.value)} required slotProps={{ htmlInput: { maxLength: 80 } }} />
          <RadioGroup value={kind} onChange={(e) => setKind(e.target.value as 'FILE' | 'API')}>
            <FormControlLabel value="FILE" control={<Radio />} label={translate('Dosya: kasadan indirdiğim CSV ya da Excel raporunu yükleyeceğim')} />
            <FormControlLabel value="API" control={<Radio />} label={translate('Kasa bağlantısı: kasa yazılımı satışları otomatik gönderecek')} />
          </RadioGroup>
          {kind === 'FILE' && (
            <TextField select label={translate('Satışlar hangi şubenin?')} value={branchId} onChange={(e) => setBranchId(e.target.value)} helperText={translate('Dosyada şube sütunu varsa boş bırakın; şube adları dosyadan eşleşir.')}>
              <MenuItem value="">{translate('Dosyadaki şube sütunundan')}</MenuItem>
              {list.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          {kind === 'API' && (
            <Alert severity="info">{translate('Kaynağı ekledikten sonra her şube için bir anahtar oluşturursunuz. Anahtarı kasa firmanıza verirsiniz.')}</Alert>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={create.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" disabled={!name.trim() || !businessId || create.isPending} onClick={() => create.mutate(undefined, { onSuccess: onClose })}>
          {translate('Ekle')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

type Step = 'file' | 'mapping' | 'preview' | 'done';

function ImportDialog({ source, onClose }: { source: SalesSource; onClose(): void }) {
  const [step, setStep] = useState<Step>('file');
  const [fileName, setFileName] = useState('');
  const [table, setTable] = useState<SheetTable | null>(null);
  const [mapping, setMapping] = useState<SalesMapping | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [preview, setPreview] = useState<SalesPreview | null>(null);
  const [result, setResult] = useState<SalesImportResult | null>(null);
  const run = useAccountMutation<'preview' | 'import', SalesPreview | SalesImportResult>(
    (a, what) => a.post(`/sales-sources/${source.id}/${what === 'preview' ? 'preview' : 'imports'}`, { fileName, rows: table, mapping }),
    ['sales-sources', 'sales-summary', 'sales-list', 'sales-imports'],
  );

  const headers = (table?.[0] ?? []).map((h) => (h === null ? '' : String(h))).filter((h) => h !== '');
  const missing = mapping ? missingFields(mapping, !!source.branchId) : [];

  async function onFile(file: File | undefined) {
    if (!file) return;
    setFileError(null);
    setReading(true);
    try {
      const t = await readSheetFile(file);
      if (t.length < 2) throw new SheetError(translate('Dosyada başlık satırından sonra veri yok.'));
      if (t.length - 1 > MAX_IMPORT_ROWS) throw new SheetError(translate('Dosyada {n} satır var; bir seferde en fazla {sinir} satır yüklenebilir. Raporu daha kısa tarih aralıklarıyla indirin.', { n: fmtNumber(t.length - 1), sinir: fmtNumber(MAX_IMPORT_ROWS) }));
      setFileName(file.name);
      setTable(t);
      setMapping(initialMapping(source.mapping, t));
      setStep('mapping');
    } catch (e) {
      setFileError(e instanceof SheetError ? e.message : translate('Dosya okunamadı.'));
    } finally {
      setReading(false);
    }
  }

  const setColumn = (field: MappingField, header: string) =>
    setMapping((m) => {
      if (!m) return m;
      const columns = { ...m.columns };
      if (header) columns[field] = header;
      else delete columns[field];
      return { ...m, columns };
    });

  const fields = mapping?.rowMode === 'ITEM' ? [...RECEIPT_FIELDS, ...ITEM_FIELDS] : RECEIPT_FIELDS;

  return (
    <Dialog open onClose={run.isPending ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>{source.name}{translate(': dosya yükle')}</DialogTitle>
      <DialogContent>
        {step === 'file' && (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Typography>
              {/* i18n-ignore-next-line: dosya biçimi ve API alan adları çevrilmez */}
              {withParts(translate('Kasanızdan satış ya da fiş raporunu {excel} veya {csv} olarak indirip seçin. Dosya önce bilgisayarınızda okunur, ön izlemeden sonra kaydedilir.'), { excel: <b>Excel (.xlsx)</b>, csv: <b>CSV</b> })}
            </Typography>
            {fileError && <Alert severity="error">{fileError}</Alert>}
            <Button variant="contained" component="label" startIcon={<UploadIcon />} disabled={reading}>
              {reading ? translate('Okunuyor…') : translate('Dosya seç')}
              <input hidden type="file" accept=".xlsx,.csv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" data-testid="file-input" onChange={(e) => void onFile(e.target.files?.[0])} />
            </Button>
          </Stack>
        )}
        {step === 'mapping' && mapping && table && (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {fileName}: {translate('{n} satır.', { n: fmtNumber(table.length - 1) })}{' '}{source.mapping ? translate('Kayıtlı eşleme kullanılıyor; gerekirse değiştirin.') : translate('Her alanın dosyadaki hangi sütunda olduğunu seçin. Eşleme bu kaynak için kaydedilir.')}
            </Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField select label={translate('Dosyada her satır')} value={mapping.rowMode} onChange={(e) => setMapping({ ...mapping, rowMode: e.target.value as SalesMapping['rowMode'] })} sx={{ minWidth: 220 }}>
                <MenuItem value="RECEIPT">{translate('Bir fiş')}</MenuItem>
                <MenuItem value="ITEM">{translate('Bir ürün satırı')}</MenuItem>
              </TextField>
              <TextField select label={translate('Tarih biçimi')} value={mapping.dateOrder} onChange={(e) => setMapping({ ...mapping, dateOrder: e.target.value as SalesMapping['dateOrder'] })} sx={{ minWidth: 180 }}>
                <MenuItem value="DMY">{translate('Gün.Ay.Yıl')}</MenuItem>
                <MenuItem value="MDY">{translate('Ay/Gün/Yıl')}</MenuItem>
                <MenuItem value="YMD">{translate('Yıl-Ay-Gün')}</MenuItem>
              </TextField>
              <TextField select label={translate('Kuruş ayracı')} value={mapping.decimalSeparator} onChange={(e) => setMapping({ ...mapping, decimalSeparator: e.target.value as SalesMapping['decimalSeparator'] })} sx={{ minWidth: 160 }}>
                <MenuItem value=",">{translate('Virgül (12,50)')}</MenuItem>
                <MenuItem value=".">{translate('Nokta (12.50)')}</MenuItem>
              </TextField>
            </Stack>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
              {fields.map((f) => (
                <TextField key={f} select size="small" label={translate(FIELD_LABEL[f])} value={mapping.columns[f] ?? ''} onChange={(e) => setColumn(f, e.target.value)}>
                  <MenuItem value="">{translate('Yok')}</MenuItem>
                  {headers.map((h) => (
                    <MenuItem key={h} value={h}>
                      {h}
                    </MenuItem>
                  ))}
                </TextField>
              ))}
            </Box>
            {missing.length > 0 && <Alert severity="warning">{translate('Seçilmesi gereken: {alanlar}.', { alanlar: missing.join(', ') })}</Alert>}
            <FirstRows table={table} />
            <ErrorAlert error={run.error} />
          </Stack>
        )}
        {step === 'preview' && preview && (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Summary s={preview} />
            {preview.newCount === 0 && <Alert severity="info">{translate('Bu dosyada aktarılacak yeni fiş yok.')}</Alert>}
            <ErrorList errors={preview.errors} total={preview.errorCount} />
            {preview.sample.length > 0 && (
              <TableContainer component={Card} variant="outlined">
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell>{translate('Fiş no')}</TableCell>
                      <TableCell>{translate('Şube')}</TableCell>
                      <TableCell>{translate('Zaman')}</TableCell>
                      <TableCell align="right">{translate('Tutar')}</TableCell>
                      <TableCell>{translate('Ödeme')}</TableCell>
                      <TableCell>{translate('Not')}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {preview.sample.map((r) => (
                      <TableRow key={r.externalId}>
                        <TableCell>{r.externalId}</TableCell>
                        <TableCell>{r.branchName}</TableCell>
                        <TableCell>{fmtDateTime(r.soldAt)}</TableCell>
                        <TableCell align="right">{fmtMoney(r.type === 'RETURN' ? -r.total : r.total)}</TableCell>
                        <TableCell>{r.payment ?? '–'}</TableCell>
                        <TableCell>
                          {[r.duplicate && translate('daha önce alınmış'), r.status === 'CANCELLED' && translate('iptal'), r.type === 'RETURN' && translate('iade'), r.itemCount > 0 && translate('{itemCount} ürün', { itemCount: r.itemCount })].filter(Boolean).join(', ')}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
            <ErrorAlert error={run.error} />
          </Stack>
        )}
        {step === 'done' && result && (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Alert severity="success">
              {translate('{n} yeni fiş kaydedildi.', { n: fmtNumber(result.createdCount) })}
              {result.duplicateCount > 0 && translate(' {duplicateCount} fiş daha önce alındığı için atlandı.', { duplicateCount: result.duplicateCount })}
              {result.errorCount > 0 && translate(' {errorCount} satır hatalı olduğu için alınmadı.', { errorCount: result.errorCount })}
            </Alert>
            <ErrorList errors={result.errors} total={result.errorCount} />
            <Typography variant="body2" color="text.secondary">
              {translate('Yanlış dosya yüklediyseniz Yükleme geçmişi’nden bu yüklemeyi geri alabilirsiniz.')}
            </Typography>
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        {step === 'mapping' && (
          <>
            <Button onClick={() => setStep('file')}>{translate('Başka dosya')}</Button>
            <Button
              variant="contained"
              disabled={missing.length > 0 || run.isPending}
              onClick={() =>
                run.mutate('preview', {
                  onSuccess: (p) => {
                    setPreview(p as SalesPreview);
                    setStep('preview');
                  },
                })
              }
            >
              {translate('Ön izle')}
            </Button>
          </>
        )}
        {step === 'preview' && preview && (
          <>
            <Button onClick={() => (run.reset(), setStep('mapping'))}>{translate('Eşlemeye dön')}</Button>
            <Button
              variant="contained"
              disabled={preview.newCount === 0 || run.isPending}
              onClick={() =>
                run.mutate('import', {
                  onSuccess: (r) => {
                    setResult(r as SalesImportResult);
                    setStep('done');
                  },
                })
              }
            >
              {translate('{n} fişi kaydet', { n: fmtNumber(preview.newCount) })}
            </Button>
          </>
        )}
        <Button onClick={onClose} disabled={run.isPending}>{step === 'done' ? translate('Kapat') : translate('Vazgeç')}</Button>
      </DialogActions>
    </Dialog>
  );
}

function FirstRows({ table }: { table: SheetTable }) {
  const head = table[0] ?? [];
  const show = (v: Cell) => (v === null ? '' : String(v));
  return (
    <Box>
      <Typography variant="subtitle2" sx={{ mb: 1 }}>
        {translate('Dosyanın ilk satırları')}
      </Typography>
      <TableContainer component={Card} variant="outlined" sx={{ maxHeight: 220 }}>
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow>
              {head.map((h, i) => (
                <TableCell key={i}>{show(h)}</TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {table.slice(1, 6).map((r, i) => (
              <TableRow key={i}>
                {head.map((_, j) => (
                  <TableCell key={j}>{show(r[j] ?? null)}</TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Box>
  );
}

function Summary({ s }: { s: SalesPreview }) {
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(4, 1fr)' }, gap: 2 }}>
      <Stat label={translate('Yeni fiş')} value={s.newCount.toLocaleString(currentLocale())} />
      <Stat label={translate('Daha önce alınmış')} value={s.duplicateCount.toLocaleString(currentLocale())} />
      <Stat label={translate('Hatalı satır')} value={s.errorCount.toLocaleString(currentLocale())} />
      <Stat label={translate('Yeni fişlerin net tutarı')} value={fmtMoney(s.netTotal)} />
      {s.firstSoldAt && s.lastSoldAt && (
        <Typography variant="body2" color="text.secondary" sx={{ gridColumn: '1 / -1' }}>
          {translate('{baslangic} – {bitis} arası', { baslangic: fmtDateTime(s.firstSoldAt), bitis: fmtDateTime(s.lastSoldAt) })}
          {s.cancelledCount ? ` · ${translate('{n} iptal', { n: s.cancelledCount })}` : ''}
          {s.returnCount ? ` · ${translate('{n} iade', { n: s.returnCount })}` : ''}
        </Typography>
      )}
    </Box>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Card variant="outlined" sx={{ p: 1.5 }}>
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
      <Typography variant="h6">{value}</Typography>
    </Card>
  );
}

function ErrorList({ errors, total }: { errors: { row: number; message: string }[]; total: number }) {
  if (!errors.length) return null;
  return (
    <Alert severity="warning">
      <Typography variant="body2" sx={{ mb: 0.5 }}>
        {total > errors.length ? translate('Bu satırlar alınmayacak (ilk {n} tanesi):', { n: errors.length }) : translate('Bu satırlar alınmayacak:')}
      </Typography>
      <Box component="ul" sx={{ m: 0, pl: 2, maxHeight: 160, overflow: 'auto' }}>
        {errors.slice(0, 50).map((e, i) => (
          <li key={i}>
            <Typography variant="body2">
              {translate('{satir}. satır:', { satir: e.row })} {e.message}
            </Typography>
          </li>
        ))}
      </Box>
    </Alert>
  );
}

function HistoryDialog({ source, onClose }: { source: SalesSource; onClose(): void }) {
  const { api, accountId } = useSession();
  const list = useQuery({
    queryKey: ['sales-imports', accountId, source.id],
    queryFn: () => api.get<SalesImportRecord[]>(`/sales-sources/${source.id}/imports`),
    enabled: !!accountId,
  });
  const [undoing, setUndoing] = useState<SalesImportRecord | null>(null);
  const undo = useAccountMutation<string>((a, id) => a.post(`/sales-sources/imports/${id}/undo`), ['sales-imports', 'sales-sources', 'sales-summary', 'sales-list']);
  return (
    <Dialog open onClose={undo.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{source.name}{translate(': yükleme geçmişi')}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={list.error} />
        {list.isPending && <Loading />}
        {list.data?.length === 0 && <Typography color="text.secondary">{translate('Henüz dosya yüklenmedi.')}</Typography>}
        <List dense>
          {list.data?.map((i) => (
            <ListItem
              key={i.id}
              disableGutters
              secondaryAction={
                i.undoneAt ? (
                  <Chip size="small" label={translate('Geri alındı')} />
                ) : (
                  <Button size="small" color="error" onClick={() => setUndoing(i)}>
                    {translate('Geri al')}
                  </Button>
                )
              }
            >
              <ListItemText
                primary={i.fileName}
                secondary={translate('{fmtDateTime} · {createdCount} yeni, {duplicateCount} tekrar, {errorCount} hatalı', { fmtDateTime: fmtDateTime(i.createdAt), createdCount: i.createdCount, duplicateCount: i.duplicateCount, errorCount: i.errorCount })}
              />
            </ListItem>
          ))}
        </List>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={undo.isPending}>{translate('Kapat')}</Button>
      </DialogActions>
      <ConfirmDialog
        open={!!undoing}
        title={translate('Yükleme geri alınsın mı?')}
        text={translate('"{dosya}" ile gelen {n} fiş silinir ve raporlardan çıkar. Aynı dosyayı sonra yeniden yükleyebilirsiniz.', { dosya: undoing?.fileName ?? '', n: undoing?.createdCount ?? 0 })}
        confirmLabel={translate('Geri al')}
        danger
        busy={undo.isPending}
        error={undo.error}
        onClose={() => {
          undo.reset();
          setUndoing(null);
        }}
        onConfirm={() => undo.mutate(undoing!.id, { onSuccess: () => setUndoing(null) })}
      />
    </Dialog>
  );
}

export function pushExample(): string {
  return JSON.stringify(
    {
      sales: [
        {
          externalId: 'A-1042',
          receiptNo: '1042',
          soldAt: '2026-12-11T13:45:00+03:00',
          total: 185.5,
          discountTotal: 10,
          items: [
            { name: 'Latte', category: translate('Sıcak içecek'), quantity: 2, unitPrice: 75 },
            { name: 'Kurabiye', quantity: 1, unitPrice: 45.5, total: 35.5 },
          ],
          payments: [{ method: 'CARD', amount: 185.5 }],
        },
      ],
    },
    null,
    2,
  );
}

function KeyDialog({ source, branches, onClose }: { source: SalesSource; branches: Branch[]; onClose(): void }) {
  const [picked, setBranchId] = useState('');
  const branchId = branches.length === 1 && !picked ? branches[0].id : branches.find(b=>b.id===picked)?.id ?? '';
  const [name, setName] = useState('');
  const [created, setCreated] = useState<{ key: string; name: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const create = useAccountMutation<void, { key: string; name: string }>((a) => a.post(`/sales-sources/${source.id}/keys`, { branchId, name: name.trim() || 'Kasa' }), ['sales-sources']);
  const endpoint = pushEndpoint();

  async function copy() {
    try {
      await navigator.clipboard.writeText(created!.key);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <Dialog open onClose={created || create.isPending ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>{created ? translate('Anahtar oluşturuldu') : translate('Kasa anahtarı oluştur')}</DialogTitle>
      <DialogContent>
        {!created ? (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <ErrorAlert error={create.error} />
            {branches.length === 0 && <Alert severity="warning">{translate('Bu işletmede açık şube yok.')}</Alert>}
            {branches.length === 1 && branchId ? <Alert severity="info">{translate('Bu anahtarla gelen satışlar {sube} şubesine yazılır.', { sube: branches[0].name })}</Alert> :
            <TextField select label={translate('Şube')} value={branchId} disabled={create.isPending} onChange={(e) => setBranchId(e.target.value)} helperText={translate('Bu anahtarla gelen satışlar bu şubeye yazılır.')}>
              {branches.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
            </TextField>}
            <TextField label={translate('Anahtarın adı')} placeholder={translate('Ör. Kadıköy kasa 1')} value={name} onChange={(e) => setName(e.target.value)} slotProps={{ htmlInput: { maxLength: 80 } }} />
          </Stack>
        ) : (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Alert severity="warning">{translate('Anahtarı şimdi kopyalayın. Güvenlik için bir daha gösterilmez; kaybederseniz iptal edip yenisini oluşturursunuz.')}</Alert>
            <Stack direction="row" spacing={1} alignItems="center">
              <TextField value={created.key} fullWidth slotProps={{ htmlInput: { readOnly: true, 'data-testid': 'api-key' } }} />
              <Tooltip title={copied ? translate('Kopyalandı') : translate('Kopyala')}>
                <IconButton onClick={() => void copy()} aria-label={translate('Anahtarı kopyala')}>
                  <ContentCopyIcon />
                </IconButton>
              </Tooltip>
            </Stack>
            <Typography variant="subtitle2">{translate('Kasa firmasına verilecek bilgi')}</Typography>
            <Typography variant="body2">
              {/* i18n-ignore-next-line: dosya biçimi ve API alan adları çevrilmez */}
              {withParts(translate('Satışlar {adres} adresine, {baslik} başlığıyla JSON olarak gönderilir. Bir istekte en fazla 500 fiş olabilir. Aynı fiş (externalId) yeniden gönderilirse güncellenir; iptal için {iptal}, iade için {iade} gönderilir. Tutarlar TL ve KDV dahildir.'), { adres: <code>POST {endpoint}</code>, baslik: <code>Authorization: Bearer &lt;{translate('anahtar')}&gt;</code>, iptal: <code>status: &quot;CANCELLED&quot;</code>, iade: <code>type: &quot;RETURN&quot;</code> })}
            </Typography>
            <Box component="pre" sx={{ m: 0, p: 1.5, bgcolor: 'action.hover', borderRadius: 1, fontSize: 12, overflow: 'auto', maxHeight: 260 }}>
              {pushExample()}
            </Box>
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        {!created ? (
          <>
            <Button onClick={onClose} disabled={create.isPending}>{translate('Vazgeç')}</Button>
            <Button variant="contained" disabled={!branchId || create.isPending} onClick={() => create.mutate(undefined, { onSuccess: (r) => setCreated({ key: r.key, name: r.name }) })}>
              {translate('Oluştur')}
            </Button>
          </>
        ) : (
          <Button variant="contained" onClick={onClose}>
            {translate('Kopyaladım, kapat')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
