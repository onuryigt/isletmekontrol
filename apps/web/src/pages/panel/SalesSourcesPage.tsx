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
import { fmtDateTime, fmtMoney } from '../../lib/format';
import { useAccountMutation, useBranches, useBusinesses } from '../../lib/queries';
import { countersText } from '../../lib/posHub';
import { useSession } from '../../lib/session';
import { Cell, guessDecimal, guessMapping, MappingField, readSheetFile, SalesMapping, SheetError, Table as SheetTable } from '../../lib/sheet';
import { branchesWithoutKey, idleKeys, lastActivity, sinceText, sourceHealth, sourcesSummary } from './salesSourceInsights';

export const SOURCE_KIND_LABEL: Record<SalesSource['kind'], string> = {
  FILE: 'Dosya (CSV/Excel)',
  API: 'Kasa gönderiyor',
  PULL: 'Kasadan çekiliyor',
  POS: 'Satış ekranı',
};

/** Sunucunun kabul ettiği en fazla veri satırı. */
export const MAX_IMPORT_ROWS = 20_000;

export const FIELD_LABEL: Record<MappingField, string> = {
  externalId: 'Fiş / adisyon no',
  date: 'Tarih',
  time: 'Saat',
  branch: 'Şube',
  total: 'Fiş toplamı',
  discount: 'İndirim',
  tax: 'KDV',
  payment: 'Ödeme türü',
  status: 'Durum (iptal)',
  type: 'Belge türü (iade)',
  itemName: 'Ürün adı',
  category: 'Kategori',
  productCode: 'Ürün kodu',
  quantity: 'Miktar',
  unitPrice: 'Birim fiyat',
  lineTotal: 'Satır tutarı',
};

const RECEIPT_FIELDS: MappingField[] = ['externalId', 'date', 'time', 'branch', 'total', 'discount', 'tax', 'payment', 'status', 'type'];
const ITEM_FIELDS: MappingField[] = ['itemName', 'category', 'productCode', 'quantity', 'unitPrice', 'lineTotal'];

/** Eşlemede eksik zorunlu alanlar; sunucu da aynı kuralı uygular. */
export function missingFields(m: SalesMapping, fixedBranch: boolean): string[] {
  const c = m.columns;
  const out: string[] = [];
  if (!c.externalId) out.push(FIELD_LABEL.externalId);
  if (!c.date) out.push(FIELD_LABEL.date);
  if (!fixedBranch && !c.branch) out.push(FIELD_LABEL.branch);
  if (m.rowMode === 'RECEIPT' && !c.total) out.push(FIELD_LABEL.total);
  if (m.rowMode === 'ITEM') {
    if (!c.itemName) out.push(FIELD_LABEL.itemName);
    if (!c.lineTotal && !c.unitPrice) out.push(`${FIELD_LABEL.lineTotal} ya da ${FIELD_LABEL.unitPrice}`);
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
        title="Satış kaynakları"
        subtitle="Kasa satışlarını iki yolla alabilirsiniz: kasadan indirdiğiniz CSV/Excel dosyasını yükleyerek ya da kasa yazılımının satışları otomatik göndermesiyle."
        action={
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)} disabled={!businesses.data?.length}>
            Yeni kaynak
          </Button>
        }
      />
      <ErrorAlert error={sources.error} />
      {sources.isPending && <Loading />}
      {!!sources.data?.length && (
        <Typography variant="body2" color="text.secondary" aria-label="Kaynak özeti" sx={{ mb: 2 }}>
          {sourcesSummary(sources.data, now)}
        </Typography>
      )}
      {sources.data && sources.data.length === 0 && (
        <EmptyState
          title="Henüz satış kaynağı yok"
          text="Kasanızdan satış raporunu CSV ya da Excel olarak indirip yükleyebilirsiniz. Sütunları bir kez eşlersiniz, sonraki dosyalar aynı eşlemeyle okunur."
          action={
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)} disabled={!businesses.data?.length}>
              İlk kaynağı ekle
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
                <Chip size="small" label={SOURCE_KIND_LABEL[s.kind]} color={s.kind === 'FILE' ? 'default' : 'primary'} />
                <SourceBadge source={s} now={now} />
              </Stack>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                {s.businessName}
                {s.kind === 'FILE' && ` · ${s.branchName ? `bütün satışlar ${s.branchName} şubesine` : 'şube dosyadaki sütundan'}`} · {s.salesCount.toLocaleString('tr-TR')} satış
                {s.kind === 'API' && lastActivity(s) && ` · son satış ${sinceText(lastActivity(s)!, now)}`}
              </Typography>
              {s.kind === 'API' && (
                <Typography variant="body2" color="text.secondary" data-testid={`source-today-${s.id}`}>
                  Son 24 saat: {countersText(s.today) || 'gönderim yok'}
                  {s.paused ? ` · Duraklatıldı${s.pauseReason ? `: ${s.pauseReason}` : ''}, gönderimler reddediliyor` : ''}
                  {(s.today?.rejected ?? 0) > 0 && (
                    <>
                      {' · '}
                      <Link component={RouterLink} to={`/panel/kasa-merkezi?sekme=olaylar&kaynak=${s.id}&sonuc=REJECTED`}>
                        retleri gör
                      </Link>
                    </>
                  )}
                </Typography>
              )}
              <SourceWarnings source={s} branches={branches.data ?? []} now={now} />
              {s.kind === 'FILE' && (
                <Typography variant="body2" color="text.secondary">
                  {s.lastImport ? `Son dosya: ${s.lastImport.fileName}, ${fmtDateTime(s.lastImport.createdAt)} (${s.lastImport.createdCount} yeni fiş)` : 'Henüz dosya yüklenmedi.'}
                  {!s.mapping && ' İlk dosyada sütunları eşleyeceksiniz.'}
                </Typography>
              )}
              {s.kind === 'API' && (
                <Box sx={{ mt: 1 }}>
                  {s.apiKeys.length === 0 ? (
                    <Typography variant="body2" color="text.secondary">
                      Henüz anahtar yok. Her şube için bir anahtar oluşturup kasa firmasına ya da kasa yazılımına verin.
                    </Typography>
                  ) : (
                    <List dense disablePadding>
                      {s.apiKeys.map((k) => (
                        <ListItem
                          key={k.id}
                          disableGutters
                          secondaryAction={
                            <Button size="small" color="error" onClick={() => setRevoking({ source: s, keyId: k.id, name: k.name })}>
                              İptal et
                            </Button>
                          }
                        >
                          <ListItemText
                            primary={`${k.name} · ${k.branchName}`}
                            secondary={`${k.prefix}… · ${k.lastUsedAt ? `son kullanım ${fmtDateTime(k.lastUsedAt)}` : 'henüz kullanılmadı'}`}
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
                  Satış ekranı ayarları
                </Button>
              ) : s.kind === 'PULL' ? (
                <Button variant="contained" component={RouterLink} to={`/panel/kasa-merkezi?kaynak=${s.id}`}>
                  Kasa bağlantı merkezinde aç
                </Button>
              ) : s.kind === 'FILE' ? (
                <>
                  <Button variant="contained" startIcon={<UploadIcon />} onClick={() => setImporting(s)}>
                    Dosya yükle
                  </Button>
                  <Button onClick={() => setHistory(s)}>Yükleme geçmişi</Button>
                </>
              ) : (
                <Button variant="contained" startIcon={<KeyIcon />} onClick={() => setKeyFor(s)}>
                  Anahtar oluştur
                </Button>
              )}
              {s.kind !== 'POS' && (
                <Button color="error" onClick={() => setArchiving(s)}>
                  Kaynağı kapat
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
        title="Kaynak kapatılsın mı?"
        text="Bu kaynaktan yeni satış alınmaz, anahtarları da iptal edilir. Şimdiye kadar gelen satışlar raporlarda kalır."
        confirmLabel="Kapat"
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
        title="Anahtar iptal edilsin mi?"
        text={`"${revoking?.name ?? ''}" anahtarıyla gelen istekler bundan sonra reddedilir. Kasa yazılımına yeni bir anahtar vermeniz gerekir.`}
        confirmLabel="İptal et"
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
    <Stack spacing={0.25} sx={{ mt: 0.5 }} aria-label="Kurulum uyarıları">
      {missing.length > 0 && (
        <Typography variant="body2" color="warning.main">
          Anahtarı olmayan şube: {missing.join(', ')}. Bu şubelerin satışları gelmez.
        </Typography>
      )}
      {idle.length > 0 && (
        <Typography variant="body2" color="warning.main">
          Hiç kullanılmamış anahtar: {idle.join(', ')}. Kasa yazılımına girildiğini kontrol edin.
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
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Yeni satış kaynağı</DialogTitle>
      <DialogContent>
        <ErrorAlert error={create.error} />
        <Stack spacing={2} sx={{ mt: 1 }}>
          {businesses.length > 1 && (
            <TextField select label="İşletme" value={businessId} onChange={(e) => (setBusinessId(e.target.value), setBranchId(''))}>
              {businesses.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          <TextField label="Ad" placeholder="Ör. Kasa raporu, Merkez kasa" value={name} onChange={(e) => setName(e.target.value)} required slotProps={{ htmlInput: { maxLength: 80 } }} />
          <RadioGroup value={kind} onChange={(e) => setKind(e.target.value as 'FILE' | 'API')}>
            <FormControlLabel value="FILE" control={<Radio />} label="Dosya: kasadan indirdiğim CSV ya da Excel raporunu yükleyeceğim" />
            <FormControlLabel value="API" control={<Radio />} label="Kasa bağlantısı: kasa yazılımı satışları otomatik gönderecek" />
          </RadioGroup>
          {kind === 'FILE' && (
            <TextField select label="Satışlar hangi şubenin?" value={branchId} onChange={(e) => setBranchId(e.target.value)} helperText="Dosyada şube sütunu varsa boş bırakın; şube adları dosyadan eşleşir.">
              <MenuItem value="">Dosyadaki şube sütunundan</MenuItem>
              {list.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          {kind === 'API' && (
            <Alert severity="info">Kaynağı ekledikten sonra her şube için bir anahtar oluşturursunuz. Anahtarı kasa firmanıza verirsiniz.</Alert>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" disabled={!name.trim() || !businessId || create.isPending} onClick={() => create.mutate(undefined, { onSuccess: onClose })}>
          Ekle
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
      if (t.length < 2) throw new SheetError('Dosyada başlık satırından sonra veri yok.');
      if (t.length - 1 > MAX_IMPORT_ROWS) throw new SheetError(`Dosyada ${t.length - 1} satır var; bir seferde en fazla ${MAX_IMPORT_ROWS.toLocaleString('tr-TR')} satır yüklenebilir. Raporu daha kısa tarih aralıklarıyla indirin.`);
      setFileName(file.name);
      setTable(t);
      setMapping(initialMapping(source.mapping, t));
      setStep('mapping');
    } catch (e) {
      setFileError(e instanceof SheetError ? e.message : 'Dosya okunamadı.');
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
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>{source.name}: dosya yükle</DialogTitle>
      <DialogContent>
        {step === 'file' && (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Typography>
              Kasanızdan satış ya da fiş raporunu <b>Excel (.xlsx)</b> veya <b>CSV</b> olarak indirip seçin. Dosya önce bilgisayarınızda okunur, ön izlemeden sonra kaydedilir.
            </Typography>
            {fileError && <Alert severity="error">{fileError}</Alert>}
            <Button variant="contained" component="label" startIcon={<UploadIcon />} disabled={reading}>
              {reading ? 'Okunuyor…' : 'Dosya seç'}
              <input hidden type="file" accept=".xlsx,.csv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" data-testid="file-input" onChange={(e) => void onFile(e.target.files?.[0])} />
            </Button>
          </Stack>
        )}
        {step === 'mapping' && mapping && table && (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {fileName}: {table.length - 1} satır. {source.mapping ? 'Kayıtlı eşleme kullanılıyor; gerekirse değiştirin.' : 'Her alanın dosyadaki hangi sütunda olduğunu seçin. Eşleme bu kaynak için kaydedilir.'}
            </Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField select label="Dosyada her satır" value={mapping.rowMode} onChange={(e) => setMapping({ ...mapping, rowMode: e.target.value as SalesMapping['rowMode'] })} sx={{ minWidth: 220 }}>
                <MenuItem value="RECEIPT">Bir fiş</MenuItem>
                <MenuItem value="ITEM">Bir ürün satırı</MenuItem>
              </TextField>
              <TextField select label="Tarih biçimi" value={mapping.dateOrder} onChange={(e) => setMapping({ ...mapping, dateOrder: e.target.value as SalesMapping['dateOrder'] })} sx={{ minWidth: 180 }}>
                <MenuItem value="DMY">Gün.Ay.Yıl</MenuItem>
                <MenuItem value="MDY">Ay/Gün/Yıl</MenuItem>
                <MenuItem value="YMD">Yıl-Ay-Gün</MenuItem>
              </TextField>
              <TextField select label="Kuruş ayracı" value={mapping.decimalSeparator} onChange={(e) => setMapping({ ...mapping, decimalSeparator: e.target.value as SalesMapping['decimalSeparator'] })} sx={{ minWidth: 160 }}>
                <MenuItem value=",">Virgül (12,50)</MenuItem>
                <MenuItem value=".">Nokta (12.50)</MenuItem>
              </TextField>
            </Stack>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
              {fields.map((f) => (
                <TextField key={f} select size="small" label={FIELD_LABEL[f]} value={mapping.columns[f] ?? ''} onChange={(e) => setColumn(f, e.target.value)}>
                  <MenuItem value="">Yok</MenuItem>
                  {headers.map((h) => (
                    <MenuItem key={h} value={h}>
                      {h}
                    </MenuItem>
                  ))}
                </TextField>
              ))}
            </Box>
            {missing.length > 0 && <Alert severity="warning">Seçilmesi gereken: {missing.join(', ')}.</Alert>}
            <FirstRows table={table} />
            <ErrorAlert error={run.error} />
          </Stack>
        )}
        {step === 'preview' && preview && (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Summary s={preview} />
            {preview.newCount === 0 && <Alert severity="info">Bu dosyada aktarılacak yeni fiş yok.</Alert>}
            <ErrorList errors={preview.errors} total={preview.errorCount} />
            {preview.sample.length > 0 && (
              <TableContainer component={Card} variant="outlined">
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell>Fiş no</TableCell>
                      <TableCell>Şube</TableCell>
                      <TableCell>Zaman</TableCell>
                      <TableCell align="right">Tutar</TableCell>
                      <TableCell>Ödeme</TableCell>
                      <TableCell>Not</TableCell>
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
                          {[r.duplicate && 'daha önce alınmış', r.status === 'CANCELLED' && 'iptal', r.type === 'RETURN' && 'iade', r.itemCount > 0 && `${r.itemCount} ürün`].filter(Boolean).join(', ')}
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
              {result.createdCount.toLocaleString('tr-TR')} yeni fiş kaydedildi.
              {result.duplicateCount > 0 && ` ${result.duplicateCount} fiş daha önce alındığı için atlandı.`}
              {result.errorCount > 0 && ` ${result.errorCount} satır hatalı olduğu için alınmadı.`}
            </Alert>
            <ErrorList errors={result.errors} total={result.errorCount} />
            <Typography variant="body2" color="text.secondary">
              Yanlış dosya yüklediyseniz Yükleme geçmişi’nden bu yüklemeyi geri alabilirsiniz.
            </Typography>
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        {step === 'mapping' && (
          <>
            <Button onClick={() => setStep('file')}>Başka dosya</Button>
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
              Ön izle
            </Button>
          </>
        )}
        {step === 'preview' && preview && (
          <>
            <Button onClick={() => (run.reset(), setStep('mapping'))}>Eşlemeye dön</Button>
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
              {preview.newCount.toLocaleString('tr-TR')} fişi kaydet
            </Button>
          </>
        )}
        <Button onClick={onClose}>{step === 'done' ? 'Kapat' : 'Vazgeç'}</Button>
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
        Dosyanın ilk satırları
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
      <Stat label="Yeni fiş" value={s.newCount.toLocaleString('tr-TR')} />
      <Stat label="Daha önce alınmış" value={s.duplicateCount.toLocaleString('tr-TR')} />
      <Stat label="Hatalı satır" value={s.errorCount.toLocaleString('tr-TR')} />
      <Stat label="Yeni fişlerin net tutarı" value={fmtMoney(s.netTotal)} />
      {s.firstSoldAt && s.lastSoldAt && (
        <Typography variant="body2" color="text.secondary" sx={{ gridColumn: '1 / -1' }}>
          {fmtDateTime(s.firstSoldAt)} – {fmtDateTime(s.lastSoldAt)} arası
          {s.cancelledCount ? ` · ${s.cancelledCount} iptal` : ''}
          {s.returnCount ? ` · ${s.returnCount} iade` : ''}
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
        Bu satırlar alınmayacak{total > errors.length ? ` (ilk ${errors.length} tanesi)` : ''}:
      </Typography>
      <Box component="ul" sx={{ m: 0, pl: 2, maxHeight: 160, overflow: 'auto' }}>
        {errors.slice(0, 50).map((e, i) => (
          <li key={i}>
            <Typography variant="body2">
              {e.row}. satır: {e.message}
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
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{source.name}: yükleme geçmişi</DialogTitle>
      <DialogContent>
        <ErrorAlert error={list.error} />
        {list.isPending && <Loading />}
        {list.data?.length === 0 && <Typography color="text.secondary">Henüz dosya yüklenmedi.</Typography>}
        <List dense>
          {list.data?.map((i) => (
            <ListItem
              key={i.id}
              disableGutters
              secondaryAction={
                i.undoneAt ? (
                  <Chip size="small" label="Geri alındı" />
                ) : (
                  <Button size="small" color="error" onClick={() => setUndoing(i)}>
                    Geri al
                  </Button>
                )
              }
            >
              <ListItemText
                primary={i.fileName}
                secondary={`${fmtDateTime(i.createdAt)} · ${i.createdCount} yeni, ${i.duplicateCount} tekrar, ${i.errorCount} hatalı`}
              />
            </ListItem>
          ))}
        </List>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Kapat</Button>
      </DialogActions>
      <ConfirmDialog
        open={!!undoing}
        title="Yükleme geri alınsın mı?"
        text={`"${undoing?.fileName ?? ''}" ile gelen ${undoing?.createdCount ?? 0} fiş silinir ve raporlardan çıkar. Aynı dosyayı sonra yeniden yükleyebilirsiniz.`}
        confirmLabel="Geri al"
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
            { name: 'Latte', category: 'Sıcak içecek', quantity: 2, unitPrice: 75 },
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
    <Dialog open onClose={created ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>{created ? 'Anahtar oluşturuldu' : 'Kasa anahtarı oluştur'}</DialogTitle>
      <DialogContent>
        {!created ? (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <ErrorAlert error={create.error} />
            {branches.length === 0 && <Alert severity="warning">Bu işletmede açık şube yok.</Alert>}
            {branches.length === 1 && branchId ? <Alert severity="info">Bu anahtarla gelen satışlar {branches[0].name} şubesine yazılır.</Alert> :
            <TextField select label="Şube" value={branchId} disabled={create.isPending} onChange={(e) => setBranchId(e.target.value)} helperText="Bu anahtarla gelen satışlar bu şubeye yazılır.">
              {branches.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
            </TextField>}
            <TextField label="Anahtarın adı" placeholder="Ör. Kadıköy kasa 1" value={name} onChange={(e) => setName(e.target.value)} slotProps={{ htmlInput: { maxLength: 80 } }} />
          </Stack>
        ) : (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Alert severity="warning">Anahtarı şimdi kopyalayın. Güvenlik için bir daha gösterilmez; kaybederseniz iptal edip yenisini oluşturursunuz.</Alert>
            <Stack direction="row" spacing={1} alignItems="center">
              <TextField value={created.key} fullWidth slotProps={{ htmlInput: { readOnly: true, 'data-testid': 'api-key' } }} />
              <Tooltip title={copied ? 'Kopyalandı' : 'Kopyala'}>
                <IconButton onClick={() => void copy()} aria-label="Anahtarı kopyala">
                  <ContentCopyIcon />
                </IconButton>
              </Tooltip>
            </Stack>
            <Typography variant="subtitle2">Kasa firmasına verilecek bilgi</Typography>
            <Typography variant="body2">
              Satışlar <code>POST {endpoint}</code> adresine, <code>Authorization: Bearer &lt;anahtar&gt;</code> başlığıyla JSON olarak gönderilir. Bir istekte en fazla 500 fiş olabilir. Aynı fiş
              (externalId) yeniden gönderilirse güncellenir; iptal için <code>status: &quot;CANCELLED&quot;</code>, iade için <code>type: &quot;RETURN&quot;</code> gönderilir. Tutarlar TL ve KDV dahildir.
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
            <Button onClick={onClose}>Vazgeç</Button>
            <Button variant="contained" disabled={!branchId || create.isPending} onClick={() => create.mutate(undefined, { onSuccess: (r) => setCreated({ key: r.key, name: r.name }) })}>
              Oluştur
            </Button>
          </>
        ) : (
          <Button variant="contained" onClick={onClose}>
            Kopyaladım, kapat
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
