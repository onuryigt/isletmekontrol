/**
 * Banka ekstresi içe aktarma sihirbazı (dosya → sütun eşleme → önizleme →
 * sonuç), içe aktarma geçmişi (geri alma) ve bilinen IBAN listesi. Dosya
 * tarayıcıda okunur; sunucuya yalnız çözülmüş satırlar gider.
 */
import AddIcon from '@mui/icons-material/Add';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  List,
  ListItem,
  ListItemText,
  MenuItem,
  Radio,
  RadioGroup,
  Stack,
  Step,
  StepLabel,
  Stepper,
  TextField,
  Typography,
} from '@mui/material';
import { useMemo, useRef, useState } from 'react';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { StatTile } from '../../../components/ui';
import {
  type BuildResult,
  buildStatementRows,
  columnLabel,
  findHeaderRow,
  guessStatementMapping,
  mappingProblem,
  readStatementFile,
  STATEMENT_FIELDS,
  type StatementField,
  type StatementMapping,
} from '../../../lib/bankStatement';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import type { Table } from '../../../lib/sheet';
import {
  type BankAccount,
  formatIban,
  type ImportResult,
  ibanHint,
  type KnownIban,
  TREASURY_INVALIDATE,
  useBankImports,
  useKnownIbans,
} from '../../../lib/treasury';
import { NUM, PartySelect } from './ledgerCommon';
import { t, tx } from '../../../i18n';

const STEPS = [tx('Dosya'), tx('Sütunlar'), tx('Önizleme'), tx('Sonuç')];

interface Loaded {
  fileName: string;
  table: Table;
  header: number;
}

/** Sihirbaz penceresi: hesap seçili olarak açılır. */
export function ImportWizard({ account, onClose }: { account: BankAccount; onClose(): void }) {
  const [step, setStep] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [mapping, setMapping] = useState<StatementMapping | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const save = useAccountMutation(
    (api, body: { fileName: string; rows: BuildResult['rows'] }) => api.post<ImportResult>(`/finance/bank-accounts/${account.id}/imports`, body),
    TREASURY_INVALIDATE,
  );

  const built = useMemo(() => (loaded && mapping && !mappingProblem(mapping) ? buildStatementRows(loaded.table, loaded.header, mapping) : null), [loaded, mapping]);

  const pick = async (file: File) => {
    setReadError(null);
    setReading(true);
    try {
      const table = await readStatementFile(file);
      if (table.length < 2) throw new Error(t('Dosyada okunacak satır yok.'));
      const found = findHeaderRow(table);
      const header = found < 0 ? 0 : found;
      setLoaded({ fileName: file.name, table, header });
      setMapping(guessStatementMapping(table[header], table.slice(header + 1, header + 30)));
      setStep(1);
    } catch (e) {
      setReadError(e instanceof Error ? e.message : t('Dosya okunamadı.'));
    } finally {
      setReading(false);
    }
  };

  const changeHeader = (header: number) => {
    if (!loaded) return;
    setLoaded({ ...loaded, header });
    setMapping(guessStatementMapping(loaded.table[header], loaded.table.slice(header + 1, header + 30)));
  };

  const setColumn = (f: StatementField, v: string) =>
    setMapping((m) => {
      if (!m) return m;
      const columns = { ...m.columns };
      if (v === '') delete columns[f];
      else columns[f] = Number(v);
      return { ...m, columns };
    });

  const problem = mapping ? mappingProblem(mapping) : null;
  const tooMany = (built?.rows.length ?? 0) > 5000;
  const headers = loaded ? loaded.table[loaded.header] : [];
  const lineOfRow = (row: number) => built?.lines[row - 1];

  const submit = () => {
    if (!loaded || !built) return;
    save.mutate(
      { fileName: loaded.fileName.slice(0, 200), rows: built.rows },
      {
        onSuccess: (r) => {
          setResult(r);
          setStep(3);
        },
      },
    );
  };

  const visibleFields = STATEMENT_FIELDS.filter((f) => (mapping?.amountMode === 'SPLIT' ? f.key !== 'amount' : f.key !== 'debit' && f.key !== 'credit'));

  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="md" fullWidth aria-labelledby="import-title">
      <DialogTitle id="import-title">{t('Ekstre içe aktar ·')}{' '}{account.name}</DialogTitle>
      <DialogContent>
        <Stepper activeStep={step} alternativeLabel sx={{ mb: 2, display: { xs: 'none', sm: 'flex' } }}>
          {STEPS.map((s) => (
            <Step key={s}>
              <StepLabel>{t(s)}</StepLabel>
            </Step>
          ))}
        </Stepper>
        <Typography variant="caption" color="text.secondary" sx={{ display: { xs: 'block', sm: 'none' }, mb: 1 }}>
          {t('Adım {adim} / {toplam}: {ad}', { adim: step + 1, toplam: STEPS.length, ad: t(STEPS[step]) })}
        </Typography>

        {step === 0 && (
          <Stack spacing={2}>
            <Typography>
              {t('Bankanızın internet şubesinden indirdiğiniz hesap hareketleri dosyasını seçin (Excel .xlsx, CSV ya da MT940 .sta/.940/.txt). Dosya bilgisayarınızda okunur; yalnız işlem satırları gönderilir.')}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {t('Üstteki hesap bilgisi satırları atlanır, başlık satırı kendiliğinden bulunur. Tek tutar sütunu (eksi: çıkış) ya da ayrı Borç / Alacak sütunları desteklenir. Aynı satır ikinci kez yüklenirse yeniden yazılmaz.')}
            </Typography>
            <Box>
              <Button variant="contained" startIcon={<UploadFileIcon />} disabled={reading} onClick={() => input.current?.click()}>
                {reading ? t('Okunuyor…') : t('Dosya seç')}
              </Button>
              <input
                ref={input}
                type="file"
                hidden
                accept=".xlsx,.csv,.txt,.sta,.940,.mt940,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                aria-label={t('Ekstre dosyası')}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void pick(f);
                }}
              />
            </Box>
            {readError && <Alert severity="error">{readError}</Alert>}
          </Stack>
        )}

        {step === 1 && loaded && mapping && (
          <Stack spacing={2}>
            <Typography variant="body2" color="text.secondary">
              {loaded.fileName}: {t('{n} satır. Sütunlar başlıklara bakılarak dolduruldu; yanlışsa düzeltin.', { n: loaded.table.length - loaded.header - 1 })}
            </Typography>
            <TextField
              select
              size="small"
              label={t('Başlık satırı')}
              value={loaded.header}
              onChange={(e) => changeHeader(Number(e.target.value))}
              helperText={t('Sütun adlarının yazdığı satır.')}
              sx={{ maxWidth: 420 }}
            >
              {loaded.table.slice(0, 15).map((r, i) => (
                <MenuItem key={i} value={i}>
                  {t('{n}. satır: {ozet}', { n: i + 1, ozet: r.filter((c) => c !== null).slice(0, 4).join(' · ').slice(0, 60) })}
                </MenuItem>
              ))}
            </TextField>
            <RadioGroup
              row
              aria-label={t('Tutar düzeni')}
              value={mapping.amountMode}
              onChange={(e) => setMapping({ ...mapping, amountMode: e.target.value as StatementMapping['amountMode'] })}
            >
              <FormControlLabel value="SINGLE" control={<Radio />} label={t('Tek tutar sütunu')} />
              <FormControlLabel value="SPLIT" control={<Radio />} label={t('Ayrı Borç / Alacak')} />
            </RadioGroup>
            <Grid container spacing={1.5}>
              {visibleFields.map((f) => (
                <Grid key={f.key} size={{ xs: 12, sm: 6 }}>
                  <TextField
                    select
                    size="small"
                    fullWidth
                    label={f.label}
                    value={mapping.columns[f.key] ?? ''}
                    onChange={(e) => setColumn(f.key, e.target.value)}
                    helperText={f.hint}
                  >
                    <MenuItem value="">{t('Yok')}</MenuItem>
                    {headers.map((_, i) => (
                      <MenuItem key={i} value={i}>
                        {columnLabel(headers, i)}
                      </MenuItem>
                    ))}
                  </TextField>
                </Grid>
              ))}
              <Grid size={{ xs: 6, sm: 3 }}>
                <TextField select size="small" fullWidth label={t('Ondalık ayracı')} value={mapping.decimal} onChange={(e) => setMapping({ ...mapping, decimal: e.target.value as ',' | '.' })}>
                  <MenuItem value=",">{t('Virgül (1.234,56)')}</MenuItem>
                  <MenuItem value=".">{t('Nokta (1,234.56)')}</MenuItem>
                </TextField>
              </Grid>
              <Grid size={{ xs: 6, sm: 3 }}>
                <TextField select size="small" fullWidth label={t('Tarih biçimi')} value={mapping.dateOrder} onChange={(e) => setMapping({ ...mapping, dateOrder: e.target.value as StatementMapping['dateOrder'] })}>
                  <MenuItem value="DMY">{t('gg.aa.yyyy')}</MenuItem>
                  <MenuItem value="YMD">{t('yyyy-aa-gg')}</MenuItem>
                  <MenuItem value="MDY">{t('aa/gg/yyyy')}</MenuItem>
                </TextField>
              </Grid>
            </Grid>
            {problem && <Alert severity="warning">{problem}</Alert>}
          </Stack>
        )}

        {step === 2 && built && (
          <Stack spacing={2}>
            <Grid container spacing={1.5}>
              <Grid size={{ xs: 6, sm: 3 }}>
                <StatTile label={t('Aktarılacak')} value={String(built.rows.length)} />
              </Grid>
              <Grid size={{ xs: 6, sm: 3 }}>
                <StatTile label={t('Hatalı satır')} value={String(built.errors.length)} />
              </Grid>
              <Grid size={{ xs: 6, sm: 3 }}>
                <StatTile label={t('Giriş|para')} value={fmtMoney(built.inflow)} />
              </Grid>
              <Grid size={{ xs: 6, sm: 3 }}>
                <StatTile label={t('Çıkış|para')} value={fmtMoney(built.outflow)} />
              </Grid>
            </Grid>
            {built.ignored > 0 && (
              <Typography variant="body2" color="text.secondary">
                {t('{n} toplam / devir satırı işlem olmadığı için atlandı.', { n: built.ignored })}
              </Typography>
            )}
            {tooMany && <Alert severity="error">{t('Bir dosyada en çok 5000 satır aktarılabilir. Ekstreyi daha kısa tarih aralıklarıyla indirin.')}</Alert>}
            {built.errors.length > 0 && (
              <Alert severity="warning" role="region" aria-label={t('Satır hataları')}>
                <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>
                  {t('Bu satırlar aktarılmayacak:')}
                </Typography>
                <Box component="ul" sx={{ m: 0, pl: 2, maxHeight: 160, overflow: 'auto' }}>
                  {built.errors.slice(0, 50).map((e) => (
                    <li key={e.line}>
                      {t('{n}. satır: {ozet}', { n: e.line, ozet: e.message })}
                    </li>
                  ))}
                </Box>
                {built.errors.length > 50 && <Typography variant="caption">{t('…ve {n} satır daha.', { n: built.errors.length - 50 })}</Typography>}
              </Alert>
            )}
            <Typography variant="subtitle2">{t('İlk satırlar')}</Typography>
            <Stack spacing={1} aria-label={t('Önizleme')}>
              {built.rows.slice(0, 8).map((r, i) => (
                <Card key={i} variant="outlined">
                  <CardContent sx={{ py: 1, '&:last-child': { pb: 1 } }}>
                    <Stack direction="row" justifyContent="space-between" spacing={1}>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>
                          {r.description}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {fmtDate(r.date)}
                          {r.counterpartyName ? ` · ${r.counterpartyName}` : ''}
                          {r.counterpartyIban ? ` · ${formatIban(r.counterpartyIban)}` : ''}
                        </Typography>
                      </Box>
                      <Typography variant="body2" sx={{ ...NUM, fontWeight: 600, color: r.amount < 0 ? 'error.main' : 'success.main' }}>
                        {fmtMoney(r.amount)}
                      </Typography>
                    </Stack>
                  </CardContent>
                </Card>
              ))}
            </Stack>
            <ErrorAlert error={save.error} />
          </Stack>
        )}

        {step === 3 && result && (
          <Stack spacing={2} role="status">
            <Alert severity="success">{t('İçe aktarma tamamlandı.')}</Alert>
            <Grid container spacing={1.5}>
              <Grid size={{ xs: 4 }}>
                <StatTile label={t('Eklenen')} value={String(result.created)} />
              </Grid>
              <Grid size={{ xs: 4 }}>
                <StatTile label={t('Yinelenen')} value={String(result.duplicates)} note={t('Daha önce yüklenmiş')} />
              </Grid>
              <Grid size={{ xs: 4 }}>
                <StatTile label={t('Atlanan')} value={String(result.skipped.length + (built?.errors.length ?? 0))} />
              </Grid>
            </Grid>
            {result.skipped.length > 0 && (
              <Box component="ul" sx={{ m: 0, pl: 2 }}>
                {result.skipped.map((s) => (
                  <li key={s.row}>
                    {lineOfRow(s.row) ? t('Dosyanın {n}. satırı', { n: lineOfRow(s.row) ?? '' }) : t('{n}. işlem', { n: s.row })}: {s.reason}
                  </li>
                ))}
              </Box>
            )}
            <Typography variant="body2" color="text.secondary">
              {t('Yeni satırlar için eşleme önerileri hazır: “Eşlenmedi” süzgecinde gözden geçirip onaylayabilirsiniz.')}
            </Typography>
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        {step === 3 ? (
          <Button variant="contained" onClick={onClose}>
            {t('Kapat')}
          </Button>
        ) : (
          <>
            <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
            {step > 0 && (
              <Button onClick={() => setStep(step - 1)} disabled={save.isPending}>
                {t('Geri')}
              </Button>
            )}
            {step === 1 && (
              <Button variant="contained" disabled={!!problem} onClick={() => setStep(2)}>
                {t('Önizle')}
              </Button>
            )}
            {step === 2 && (
              <Button variant="contained" disabled={!built || built.rows.length === 0 || tooMany || save.isPending} onClick={submit}>
                {built ? t('{n} satırı içe aktar', { n: built.rows.length }) : t('İçe aktar')}
              </Button>
            )}
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}

/** Hesabın içe aktarma geçmişi: hiçbir satırı eşlenmemiş aktarma geri alınabilir. */
export function ImportsPanel({ account }: { account: BankAccount }) {
  const list = useBankImports(account.id);
  const [undoing, setUndoing] = useState<string | null>(null);
  const undo = useAccountMutation((api, id: string) => api.delete<{ removed: number }>(`/finance/bank-imports/${id}`), TREASURY_INVALIDATE);
  if (list.isPending) return <Loading rows={2} />;
  if (list.error) return <ErrorAlert error={list.error} />;
  const items = list.data ?? [];
  if (items.length === 0) return <EmptyState title={t('Bu hesaba henüz ekstre yüklenmedi')} text={t('“Ekstre içe aktar” ile bankadan indirdiğiniz dosyayı yükleyin; aktarmalar burada listelenir.')} />;
  const target = items.find((i) => i.id === undoing);
  return (
    <>
      <List aria-label={t('İçe aktarma geçmişi')} disablePadding>
        {items.map((i) => (
          <ListItem
            key={i.id}
            divider
            secondaryAction={
              account.canManage && i.undoable ? (
                <Button size="small" color="error" onClick={() => setUndoing(i.id)} aria-label={t('{fileName} aktarmasını geri al', { fileName: i.fileName })}>
                  {t('Geri al')}
                </Button>
              ) : undefined
            }
          >
            <ListItemText
              primary={i.fileName}
              secondary={`${fmtDateTime(i.createdAt)} · ${i.createdByName} · ${t('{n} satır eklendi', { n: i.created })}${i.duplicates ? `, ${t('{n} yinelenen', { n: i.duplicates })}` : ''}${i.matchedCount ? ` · ${t('{n} eşlendi', { n: i.matchedCount })}` : ''}`}
              slotProps={{ primary: { sx: { overflowWrap: 'anywhere', pr: account.canManage && i.undoable ? 8 : 0 } } }}
            />
          </ListItem>
        ))}
      </List>
      <ConfirmDialog
        open={!!target}
        title={t('Aktarma geri alınsın mı?')}
        text={target ? t('{fileName} ile eklenen {created} satır silinir. Eşlenmiş satırı olan aktarma geri alınamaz.', { fileName: target.fileName, created: target.created }) : ''}
        confirmLabel={t('Geri al')}
        danger
        busy={undo.isPending}
        error={undo.error}
        onConfirm={() => undoing && undo.mutate(undoing, { onSuccess: () => setUndoing(null) })}
        onClose={() => {
          undo.reset();
          setUndoing(null);
        }}
      />
    </>
  );
}

/** İşletmenin bilinen IBAN'ları: eşleme önerisinin en güçlü işareti. */
export function KnownIbansPanel({ businessId, canManage }: { businessId: string; canManage: boolean }) {
  const list = useKnownIbans(businessId);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<KnownIban | null>(null);
  const remove = useAccountMutation((api, id: string) => api.delete(`/finance/known-ibans/${id}`), TREASURY_INVALIDATE);
  const items = list.data ?? [];
  return (
    <>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }} spacing={1}>
        <Typography variant="body2" color="text.secondary">
          {t('Bu IBAN\'lardan gelen ya da giden para, bağlı cariye “Bilinen IBAN” gerekçesiyle güçlü öneri olarak eşlenir.')}
        </Typography>
        {canManage && (
          <Button size="small" variant="outlined" startIcon={<AddIcon />} onClick={() => setAdding(true)} sx={{ flexShrink: 0 }}>
            {t('IBAN ekle')}
          </Button>
        )}
      </Stack>
      {list.isPending && <Loading rows={2} />}
      <ErrorAlert error={list.error} />
      {list.data && items.length === 0 && (
        <EmptyState title={t('Kayıtlı IBAN yok')} text={t('Elle eşlerken “IBAN\'ı hatırla” kutusunu işaretlerseniz ya da buradan eklerseniz sonraki ekstrelerde aynı IBAN kendiliğinden önerilir.')} />
      )}
      {items.length > 0 && (
        <List aria-label={t('Bilinen IBAN\'lar')} disablePadding>
          {items.map((k) => (
            <ListItem
              key={k.id}
              divider
              secondaryAction={
                k.canManage ? (
                  <Button size="small" color="error" onClick={() => setRemoving(k)} aria-label={t('{iban} IBAN\'ını sil', { iban: formatIban(k.iban) })}>
                    {t('Sil')}
                  </Button>
                ) : undefined
              }
            >
              <ListItemText
                primary={<Box component="span" sx={{ ...NUM, overflowWrap: 'anywhere' }}>{formatIban(k.iban)}</Box>}
                secondary={`${k.partyName}${k.label ? ` · ${k.label}` : ''} · ${k.createdByName}, ${fmtDate(k.createdAt.slice(0, 10))}`}
                slotProps={{ primary: { sx: { pr: k.canManage ? 6 : 0 } } }}
              />
            </ListItem>
          ))}
        </List>
      )}
      {adding && <KnownIbanDialog businessId={businessId} onClose={() => setAdding(false)} />}
      <ConfirmDialog
        open={!!removing}
        title={t('IBAN silinsin mi?')}
        text={removing ? t('{iban} artık {partyName} için kendiliğinden önerilmez. Geçmiş eşlemeler değişmez.', { iban: formatIban(removing.iban), partyName: removing.partyName }) : ''}
        confirmLabel={t('Sil')}
        danger
        busy={remove.isPending}
        error={remove.error}
        onConfirm={() => removing && remove.mutate(removing.id, { onSuccess: () => setRemoving(null) })}
        onClose={() => {
          remove.reset();
          setRemoving(null);
        }}
      />
    </>
  );
}

function KnownIbanDialog({ businessId, onClose }: { businessId: string; onClose(): void }) {
  const [iban, setIban] = useState('');
  const [partyId, setPartyId] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const hint = ibanHint(iban);
  const save = useAccountMutation((api, body: object) => api.post('/finance/known-ibans', body), TREASURY_INVALIDATE);
  const ok = !!iban.trim() && !hint && !!partyId;
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{t('Bilinen IBAN ekle')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField size="small" label="IBAN" value={iban} onChange={(e) => setIban(e.target.value)} required error={!!hint} helperText={hint ?? t('Boşluklu yazabilirsiniz.')} slotProps={{ htmlInput: { maxLength: 40 } }} />
          <PartySelect businessId={businessId} value={partyId} onChange={(p) => setPartyId(p?.id ?? null)} label={t('Cari')} required />
          <TextField size="small" label={t('Not (isteğe bağlı)')} value={label} onChange={(e) => setLabel(e.target.value)} placeholder={t('ör. Kira hesabı')} slotProps={{ htmlInput: { maxLength: 80 } }} />
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button
          variant="contained"
          disabled={!ok || save.isPending}
          onClick={() => save.mutate({ businessId, iban: iban.replace(/\s+/g, '').toUpperCase(), partyId, label: label.trim() || undefined }, { onSuccess: onClose })}
        >
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
