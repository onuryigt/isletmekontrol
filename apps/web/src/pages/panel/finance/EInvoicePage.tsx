/**
 * e-Belge (55. aşama): entegratör ayarları, gelen e-Faturalar ve alış
 * faturasına aktarma. Entegratör bağlı değilken de UBL-TR XML dosyası
 * yüklenerek çalışır. Aktarılan fatura taslaktır: stoğa, maliyete ve
 * bakiyeye onaylanınca işler. Gelen e-Fatura silinmez, yok sayılır.
 */
import CloudUploadIcon from '@mui/icons-material/CloudUploadOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import SyncIcon from '@mui/icons-material/Sync';
import {
  Alert,
  Box,
  Button,
  Card,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  Grid,
  IconButton,
  MenuItem,
  Radio,
  RadioGroup,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { useEffect, useMemo, useState } from 'react';
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { SectionCard, StatTile, StatusBadge } from '../../../components/ui';
import { saveBlob } from '../../../lib/download';
import {
  EBELGE_INVALIDATE,
  EBELGE_PATHS,
  type EInvoiceSettings,
  INCOMING_STATUS_BADGE,
  INCOMING_STATUS_LABEL,
  INCOMING_TABS,
  type Incoming,
  type IncomingDetail,
  type IncomingStatus,
  MATCH_BASIS_LABEL,
  matchSummary,
  type PaymentMapping,
  type PaymentType,
  type UploadResult,
  useEInvoiceSettings,
  useIncoming,
  useIncomingDetail,
} from '../../../lib/ebelge';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import { invoicePath, partyPath, qtyInput } from '../../../lib/ledger';
import { moduleOn } from '../../../lib/modules';
import { can, canAny } from '../../../lib/permissions';
import { useAccountMutation } from '../../../lib/queries';
import { useAccess, useSession } from '../../../lib/session';
import { useWarehouses } from '../../../lib/stock';
import { DayField, FinanceBranchSelect } from './common';
import { BusinessSelect, type LedgerBranch, NUM, PartySelect, useLedgerBranches } from './ledgerCommon';

const UUID = /^[0-9a-f-]{36}$/i;

/** Faturadaki ödeme şeklini ödeme türüne bağlayan tablo (ayarlarda). */
function MappingEditor({ value, types, onChange }: { value: PaymentMapping[]; types: EInvoiceSettings['paymentTypes']; onChange(v: PaymentMapping[]): void }) {
  return (
    <Box role="group" aria-label="Ödeme şekli eşlemesi">
      <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
        Ödeme şekli eşlemesi
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        Faturada yazan ödeme şeklini (kod ya da açıklama, ör. "48" ya da "Kredi kartı") bir ödeme türüne bağlayın. Aktarırken bu türle taslak ödeme de eklenebilir.
      </Typography>
      {value.map((m, i) => (
        <Stack key={i} direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
          <TextField
            size="small"
            label="Faturadaki ödeme şekli"
            value={m.method}
            onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, method: e.target.value } : x)))}
            slotProps={{ htmlInput: { maxLength: 80 } }}
            sx={{ flex: 2 }}
          />
          <TextField select size="small" label="Ödeme türü" value={m.type} onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, type: e.target.value as PaymentType } : x)))} sx={{ flex: 1, minWidth: 150 }}>
            {types.map((t) => (
              <MenuItem key={t.key} value={t.key}>
                {t.label}
              </MenuItem>
            ))}
          </TextField>
          <IconButton size="small" aria-label={`${i + 1}. eşlemeyi kaldır`} onClick={() => onChange(value.filter((_, j) => j !== i))}>
            <DeleteOutlineIcon fontSize="small" />
          </IconButton>
        </Stack>
      ))}
      <Button size="small" onClick={() => onChange([...value, { method: '', type: 'CARD' }])} disabled={value.length >= 40}>
        Eşleme ekle
      </Button>
    </Box>
  );
}

/** Entegratör ayarları: yalnızca işletmenin tamamında gider ve kasa yöneten değiştirir. */
function SettingsSection({ settings }: { settings: EInvoiceSettings }) {
  const [provider, setProvider] = useState(settings.provider);
  const [username, setUsername] = useState(settings.username ?? '');
  const [secret, setSecret] = useState('');
  const [clearSecret, setClearSecret] = useState(false);
  const [mappings, setMappings] = useState<PaymentMapping[]>(settings.paymentMappings.map((m) => ({ method: m.method, type: m.type })));
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    setProvider(settings.provider);
    setUsername(settings.username ?? '');
    setMappings(settings.paymentMappings.map((m) => ({ method: m.method, type: m.type })));
  }, [settings]);
  const save = useAccountMutation(
    (api, body: object) => api.put<EInvoiceSettings>('/finance/e-belge/settings', body),
    EBELGE_INVALIDATE,
  );
  const test = useAccountMutation((api, businessId: string) => api.post<{ ok: boolean; message: string }>('/finance/e-belge/test', { businessId }), EBELGE_INVALIDATE);
  const submit = () => {
    setSaved(false);
    save.mutate(
      {
        businessId: settings.businessId,
        provider,
        username: username.trim() || null,
        ...(clearSecret ? { secret: null } : secret ? { secret } : {}),
        paymentMappings: mappings.filter((m) => m.method.trim()),
      },
      {
        onSuccess: () => {
          setSecret('');
          setClearSecret(false);
          setSaved(true);
        },
      },
    );
  };
  const connected = provider !== 'NONE';
  return (
    <SectionCard title="Entegratör ayarları" subtitle="Parola şifreli saklanır, hiçbir ekranda ve kayıtta görünmez.">
      <Stack spacing={2}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
          <TextField select size="small" label="Entegratör" value={provider} onChange={(e) => setProvider(e.target.value)} fullWidth>
            {settings.providers.map((p) => (
              <MenuItem key={p.key} value={p.key}>
                {p.label}
              </MenuItem>
            ))}
            {!settings.providers.some((p) => p.key === provider) && <MenuItem value={provider}>{provider} (bu sunucuda kullanılamıyor)</MenuItem>}
          </TextField>
          {connected && (
            <>
              <TextField size="small" label="Kullanıcı adı" value={username} onChange={(e) => setUsername(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 120, autoComplete: 'off' } }} />
              <TextField
                size="small"
                type="password"
                label="Parola ya da API anahtarı"
                value={secret}
                onChange={(e) => {
                  setSecret(e.target.value);
                  setClearSecret(false);
                }}
                placeholder={settings.hasSecret ? 'Değiştirmek için yazın' : ''}
                helperText={settings.hasSecret && !clearSecret ? `Kayıtlı (${settings.secretHint ?? 'gizli'}). Boş bırakırsanız değişmez.` : clearSecret ? 'Kaydedince silinir.' : 'Henüz girilmedi.'}
                fullWidth
                slotProps={{ htmlInput: { maxLength: 500, autoComplete: 'new-password' } }}
              />
            </>
          )}
        </Stack>
        {connected && settings.hasSecret && !secret && (
          <FormControlLabel control={<Checkbox checked={clearSecret} onChange={(e) => setClearSecret(e.target.checked)} />} label="Kayıtlı parolayı sil" />
        )}
        {!connected && <Alert severity="info">Entegratör bağlı değil. Gelen e-Faturaları XML dosyası yükleyerek alabilirsiniz.</Alert>}
        {!settings.providerAvailable && <Alert severity="warning">Seçili entegratör bu sunucuda kullanılamıyor. Başka bir entegratör seçin ya da XML yükleyin.</Alert>}
        <MappingEditor value={mappings} types={settings.paymentTypes} onChange={setMappings} />
        {settings.lastTestAt && (
          <Alert severity={settings.lastTestOk ? 'success' : 'error'}>
            Son bağlantı denemesi {fmtDateTime(settings.lastTestAt)}: {settings.lastTestOk ? 'bağlantı kuruldu.' : (settings.lastTestMessage ?? 'bağlantı kurulamadı.')}
          </Alert>
        )}
        {saved && <Alert severity="success">Ayarlar kaydedildi.</Alert>}
        <ErrorAlert error={save.error ?? test.error} />
        <Stack direction="row" spacing={1} justifyContent="flex-end">
          {settings.provider !== 'NONE' && (
            <Button onClick={() => test.mutate(settings.businessId)} disabled={test.isPending}>
              Bağlantıyı dene
            </Button>
          )}
          <Button variant="outlined" onClick={submit} disabled={save.isPending}>
            Ayarları kaydet
          </Button>
        </Stack>
        {settings.updatedByName && settings.updatedAt && (
          <Typography variant="caption" color="text.secondary">
            Son değiştiren {settings.updatedByName}, {fmtDateTime(settings.updatedAt)}
          </Typography>
        )}
      </Stack>
    </SectionCard>
  );
}

/** Gelen e-Faturayı alış faturasına aktarma formu (ayrıntı penceresinde). */
function ConvertForm({ detail, branches, onDone, onCancel }: { detail: IncomingDetail; branches: LedgerBranch[]; onDone(invoiceId: string): void; onCancel(): void }) {
  const { data: access } = useAccess();
  const writable = branches.filter((b) => b.businessId === detail.businessId && b.canCreate);
  const [branchId, setBranchId] = useState(writable[0]?.id ?? '');
  const supplierOk = !!detail.supplier && detail.supplier.isSupplier && !detail.supplier.archived;
  const [partyMode, setPartyMode] = useState<'found' | 'create' | 'pick'>(supplierOk ? 'found' : detail.supplier ? 'pick' : 'create');
  const [pickedParty, setPickedParty] = useState<string | null>(null);
  const stockPerms = canAny(access, ['STOCK_VIEW', 'STOCK_ENTRY']);
  const stockOk = detail.stockEnabled && stockPerms;
  const warehouses = useWarehouses({}, stockOk);
  const branchWarehouses = (warehouses.data?.items ?? []).filter((w) => !w.archived && w.branchId === branchId);
  const [warehouseId, setWarehouseId] = useState('');
  useEffect(() => {
    // Şubenin ilk deposu önerilir; kullanıcı "stoğa işleme" diyebilir.
    if (stockOk && !branchWarehouses.some((w) => w.id === warehouseId)) setWarehouseId(branchWarehouses[0]?.id ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchId, warehouses.data]);
  const [useSuggestion, setUseSuggestion] = useState<Record<number, boolean>>({});
  const [createPayment, setCreatePayment] = useState(false);
  const paymentOk = !!detail.paymentType && detail.paymentType !== 'OPEN_ACCOUNT';
  const convert = useAccountMutation(
    (api, body: object) => api.post<{ invoiceId: string; difference: number }>(`/finance/e-belge/incoming/${detail.id}/convert`, body),
    EBELGE_INVALIDATE,
  );
  const submit = () => {
    const lines = detail.lines
      .filter((l) => !l.match && l.suggestion && useSuggestion[l.index])
      .map((l) => ({ index: l.index, stockProductId: l.suggestion!.productId, stockUnitId: l.suggestion!.unitId }));
    convert.mutate(
      {
        branchId,
        ...(partyMode === 'pick' && pickedParty ? { partyId: pickedParty } : {}),
        ...(partyMode === 'create' ? { createParty: true } : {}),
        stockWarehouseId: stockOk ? warehouseId || null : null,
        createPayment: paymentOk && createPayment,
        ...(lines.length ? { lines } : {}),
      },
      { onSuccess: (r) => onDone(r.invoiceId) },
    );
  };
  const suggestions = detail.lines.filter((l) => !l.match && l.suggestion);
  return (
    <Stack spacing={2} role="region" aria-label="Alış faturasına aktar">
      <Divider />
      <Typography variant="subtitle1">Alış faturasına aktar</Typography>
      <Typography variant="body2" color="text.secondary">
        Taslak alış faturası açılır. Taslak stoğa, maliyete ve cari bakiyeye dokunmaz; etkisi fatura onaylanınca başlar.
      </Typography>
      {writable.length === 0 ? (
        <Alert severity="warning">Bu işletmede fatura girebildiğiniz şube yok.</Alert>
      ) : (
        <FinanceBranchSelect branches={writable} value={branchId} onChange={setBranchId} required fullWidth />
      )}
      <Box>
        <Typography variant="subtitle2">Tedarikçi</Typography>
        <RadioGroup value={partyMode} onChange={(e) => setPartyMode(e.target.value as typeof partyMode)}>
          {supplierOk && <FormControlLabel value="found" control={<Radio />} label={`${detail.supplier!.name} (vergi numarasıyla bulundu)`} />}
          {!detail.supplier && <FormControlLabel value="create" control={<Radio />} label={`Yeni tedarikçi kartı aç: ${detail.senderName} (VKN ${detail.senderTaxId})`} />}
          <FormControlLabel value="pick" control={<Radio />} label="Başka bir tedarikçi seç" />
        </RadioGroup>
        {detail.supplier && !supplierOk && (
          <Alert severity="warning" sx={{ mb: 1 }}>
            {detail.supplier.name} kartı {detail.supplier.archived ? 'arşivde' : 'tedarikçi olarak işaretli değil'}. Kartı düzeltin ya da başka bir tedarikçi seçin.
          </Alert>
        )}
        {partyMode === 'pick' && <PartySelect businessId={detail.businessId} role="SUPPLIER" value={pickedParty} onChange={(p) => setPickedParty(p?.id ?? null)} label="Tedarikçi" required />}
      </Box>
      {stockOk && (
        <TextField
          select
          size="small"
          label="Stoğa giriş deposu"
          value={branchWarehouses.some((w) => w.id === warehouseId) ? warehouseId : ''}
          onChange={(e) => setWarehouseId(e.target.value)}
          helperText="Fatura onaylanınca eşleşen kalemler bu depoya giriş olarak yazılır."
        >
          <MenuItem value="">Stoğa işleme</MenuItem>
          {branchWarehouses.map((w) => (
            <MenuItem key={w.id} value={w.id}>
              {w.name}
            </MenuItem>
          ))}
        </TextField>
      )}
      {stockOk && suggestions.length > 0 && (
        <Box role="group" aria-label="Önerilen eşleşmeler">
          <Typography variant="subtitle2">Önerilen stok kartları</Typography>
          {suggestions.map((l) => (
            <FormControlLabel
              key={l.index}
              control={<Checkbox checked={!!useSuggestion[l.index]} onChange={(e) => setUseSuggestion({ ...useSuggestion, [l.index]: e.target.checked })} />}
              label={`${l.name} → ${l.suggestion!.productName} (${l.suggestion!.unitName})`}
            />
          ))}
          <Typography variant="caption" color="text.secondary" component="div">
            Seçtikleriniz bu faturaya uygulanır; fatura onaylanınca eşleşme olarak öğrenilir.
          </Typography>
        </Box>
      )}
      {paymentOk && (
        <FormControlLabel
          control={<Checkbox checked={createPayment} onChange={(e) => setCreatePayment(e.target.checked)} />}
          label={`Ödemesini de taslak olarak ekle (${detail.paymentTypeLabel})`}
        />
      )}
      <ErrorAlert error={convert.error} />
      <Stack direction="row" spacing={1} justifyContent="flex-end">
        <Button onClick={onCancel}>Vazgeç</Button>
        <Button variant="contained" onClick={submit} disabled={convert.isPending || !branchId || (partyMode === 'pick' && !pickedParty)}>
          Taslak faturayı aç
        </Button>
      </Stack>
    </Stack>
  );
}

function IncomingDialog({ id, branches, canConvert, onClose }: { id: string; branches: LedgerBranch[]; canConvert: boolean; onClose(): void }) {
  const detail = useIncomingDetail(id);
  const navigate = useNavigate();
  const { api } = useSession();
  const [converting, setConverting] = useState(false);
  const [downloadError, setDownloadError] = useState<unknown>(null);
  const toggle = useAccountMutation((a, ignore: boolean) => a.post(`/finance/e-belge/incoming/${id}/${ignore ? 'ignore' : 'restore'}`, {}), EBELGE_INVALIDATE);
  const d = detail.data;
  const download = async () => {
    setDownloadError(null);
    try {
      const file = await api.download(`/finance/e-belge/incoming/${id}/xml`, `${d?.documentNo ?? 'e-fatura'}.xml`);
      saveBlob(file.blob, file.filename);
    } catch (e) {
      setDownloadError(e);
    }
  };
  return (
    <Dialog open onClose={onClose} maxWidth="lg" fullWidth aria-labelledby="incoming-title">
      <DialogTitle id="incoming-title">{d ? `${d.senderName} · ${d.documentNo}` : 'Gelen e-Fatura'}</DialogTitle>
      <DialogContent>
        {detail.isPending && <Loading />}
        <ErrorAlert error={detail.error} />
        {d && (
          <Stack spacing={2}>
            <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
              <StatusBadge status={INCOMING_STATUS_BADGE[d.status]} label={INCOMING_STATUS_LABEL[d.status]} />
              <Typography variant="body2" color="text.secondary">
                VKN {d.senderTaxId} · {fmtDate(d.issueDate)}
                {d.dueDate ? ` · vade ${fmtDate(d.dueDate)}` : ''} · {d.source === 'UPLOAD' ? 'XML yüklendi' : 'Entegratörden geldi'}
                {d.typeCode ? ` · ${d.typeCode}` : ''}
              </Typography>
            </Stack>
            <Grid container spacing={2}>
              <Grid size={{ xs: 6, md: 3 }}>
                <StatTile label="Ödenecek tutar" value={fmtMoney(d.payableAmount)} note={d.currency !== 'TRY' ? d.currency : undefined} />
              </Grid>
              <Grid size={{ xs: 6, md: 3 }}>
                <StatTile label="KDV" value={fmtMoney(d.taxTotal)} />
              </Grid>
              <Grid size={{ xs: 6, md: 3 }}>
                <StatTile label="Ödeme şekli" value={d.paymentTypeLabel ?? '–'} note={d.paymentMeans ?? 'Belgede yazmıyor'} />
              </Grid>
              <Grid size={{ xs: 6, md: 3 }}>
                <StatTile label="Tedarikçi kartı" value={d.supplier ? d.supplier.name : 'Yok'} note={d.supplier ? undefined : 'Aktarırken açılabilir'} />
              </Grid>
            </Grid>
            {d.status === 'CONVERTED' && d.invoiceId && (
              <Alert
                severity="success"
                action={
                  <Button color="inherit" size="small" component={RouterLink} to={invoicePath(d.invoiceId)}>
                    Faturayı aç
                  </Button>
                }
              >
                {d.convertedByName ? `${d.convertedByName} aktardı` : 'Aktarıldı'}
                {d.convertedAt ? `, ${fmtDateTime(d.convertedAt)}` : ''}.
              </Alert>
            )}
            {d.status === 'IGNORED' && (
              <Alert severity="info">
                {d.ignoredByName ?? 'Bir kişi'} yok saydı{d.ignoredAt ? `, ${fmtDateTime(d.ignoredAt)}` : ''}. Geri alırsanız aktarılmayı bekleyenlere döner.
              </Alert>
            )}
            {d.note && (
              <Typography variant="body2" color="text.secondary">
                Not: {d.note}
              </Typography>
            )}
            {!d.stockEnabled && <Alert severity="info">Stok modülü kapalı: kalemler stok kartına bağlanmaz.</Alert>}
            <TableContainer component={Card} variant="outlined">
              <Table size="small" aria-label="Kalemler">
                <TableHead>
                  <TableRow>
                    <TableCell>Kalem</TableCell>
                    <TableCell align="right">Miktar</TableCell>
                    <TableCell align="right">Birim fiyat</TableCell>
                    <TableCell align="right">KDV</TableCell>
                    <TableCell align="right">Tutar</TableCell>
                    {d.stockEnabled && <TableCell>Stok kartı</TableCell>}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {d.lines.map((l) => (
                    <TableRow key={l.index}>
                      <TableCell>
                        {l.name}
                        {(l.barcode || l.sellerCode) && (
                          <Typography variant="caption" color="text.secondary" component="div">
                            {[l.barcode && `Barkod ${l.barcode}`, l.sellerCode && `Kod ${l.sellerCode}`].filter(Boolean).join(' · ')}
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell align="right" sx={NUM}>
                        {qtyInput(l.quantity)} {l.unit}
                      </TableCell>
                      <TableCell align="right" sx={NUM}>
                        {fmtMoney(l.unitPrice)}
                      </TableCell>
                      <TableCell align="right" sx={NUM}>
                        %{l.vatRate}
                      </TableCell>
                      <TableCell align="right" sx={NUM}>
                        {fmtMoney(l.lineTotal)}
                      </TableCell>
                      {d.stockEnabled && (
                        <TableCell>
                          {l.match ? (
                            <>
                              {matchSummary(l.match)}
                              <Typography variant="caption" color="text.secondary" component="div">
                                Eşleşme {MATCH_BASIS_LABEL[l.match.basis]}
                              </Typography>
                            </>
                          ) : l.suggestion ? (
                            <Typography variant="body2" color="text.secondary">
                              Öneri: {l.suggestion.productName}
                            </Typography>
                          ) : (
                            <StatusBadge status="behind" label="Eşlenmedi" />
                          )}
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
            {converting && d.status === 'NEW' && (
              <ConvertForm
                detail={d}
                branches={branches}
                onCancel={() => setConverting(false)}
                onDone={(invoiceId) => {
                  onClose();
                  navigate(invoicePath(invoiceId));
                }}
              />
            )}
            <ErrorAlert error={toggle.error ?? downloadError} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        {d?.hasXml && <Button onClick={() => void download()}>XML indir</Button>}
        {d && canConvert && d.status === 'NEW' && (
          <Button onClick={() => toggle.mutate(true)} disabled={toggle.isPending}>
            Yok say
          </Button>
        )}
        {d && canConvert && d.status === 'IGNORED' && (
          <Button onClick={() => toggle.mutate(false)} disabled={toggle.isPending}>
            Geri al
          </Button>
        )}
        <Button onClick={onClose}>Kapat</Button>
        {d && canConvert && d.status === 'NEW' && !converting && (
          <Button variant="contained" onClick={() => setConverting(true)}>
            Alış faturasına aktar
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

export function EInvoicePage() {
  const scope = useLedgerBranches();
  const { data: access } = useAccess();
  const [params, setParams] = useSearchParams();
  const fromUrl = params.get('businessId');
  const businessId = fromUrl && scope.businesses.some((b) => b.id === fromUrl) ? fromUrl : scope.businessId;
  const statusParam = params.get('durum');
  const status = (INCOMING_TABS.some((t) => t.value === statusParam) ? statusParam : 'NEW') as IncomingStatus | 'ALL';
  const filter = {
    businessId,
    status,
    q: params.get('q') ?? '',
    senderTaxId: params.get('vkn') ?? '',
    partyId: UUID.test(params.get('cari') ?? '') ? (params.get('cari') as string) : '',
    from: params.get('bas') ?? '',
    to: params.get('bit') ?? '',
  };
  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const openId = UUID.test(params.get('belge') ?? '') ? params.get('belge') : null;
  const rangeError = filter.from && filter.to && filter.from > filter.to ? 'Başlangıç günü bitişten sonra olamaz.' : null;
  const settings = useEInvoiceSettings(businessId);
  const list = useIncoming(filter, !rangeError);
  const canConvert = can(access, 'INVOICE_CREATE');
  const matchesOk = can(access, 'INVOICE_CREATE') && moduleOn(access, 'STOCK');
  const s = settings.data;
  const counts = list.data?.counts;
  const sync = useAccountMutation((api, id: string) => api.post<{ ok: boolean; added: number; skipped: number; failed: number; message: string }>('/finance/e-belge/sync', { businessId: id }), EBELGE_INVALIDATE);
  const upload = useAccountMutation(async (api, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return api.upload<UploadResult>(`/finance/e-belge/upload?businessId=${businessId}`, form);
  }, EBELGE_INVALIDATE);
  const [uploadNote, setUploadNote] = useState<string | null>(null);
  const tabs = useMemo(() => INCOMING_TABS.map((t) => ({ ...t, count: t.value === 'ALL' ? undefined : counts?.[t.value] })), [counts]);

  return (
    <>
      <PageHeader
        title="e-Belge"
        subtitle="Gelen e-Faturalar ve entegratör ayarları. Aktarılan fatura taslak açılır; stoğa, maliyete ve bakiyeye onaylanınca işler."
        action={
          <Stack data-tour="muh-ebelge-islemler" direction="row" spacing={1} useFlexGap flexWrap="wrap">
            {matchesOk && (
              <Button variant="outlined" component={RouterLink} to={EBELGE_PATHS.matches}>
                Satır eşleşmeleri
              </Button>
            )}
            {canConvert && businessId && (
              <Button component="label" variant="outlined" startIcon={<CloudUploadIcon />} disabled={upload.isPending}>
                XML yükle
                <input
                  type="file"
                  hidden
                  accept=".xml,application/xml,text/xml"
                  aria-label="e-Fatura XML dosyası"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (!f) return;
                    setUploadNote(null);
                    upload.mutate(f, {
                      onSuccess: (r) => {
                        setUploadNote(r.duplicate ? `${r.incoming.documentNo} numaralı e-Fatura zaten listede.` : `${r.incoming.senderName} e-Faturası eklendi.`);
                        setParam('belge', r.incoming.id);
                      },
                    });
                  }}
                />
              </Button>
            )}
            {s && s.provider !== 'NONE' && (
              <Button variant="contained" startIcon={<SyncIcon />} onClick={() => businessId && sync.mutate(businessId)} disabled={sync.isPending || !s.providerAvailable}>
                Yenile
              </Button>
            )}
          </Stack>
        }
      />
      <Stack direction="row" spacing={1.5} sx={{ mb: 2 }}>
        <BusinessSelect businesses={scope.businesses} value={businessId} onChange={(id) => setParam('businessId', id)} />
      </Stack>
      {(scope.scope.isPending || settings.isPending) && <Loading />}
      <ErrorAlert error={scope.scope.error ?? settings.error} />
      {sync.data && (
        <Alert severity={sync.data.ok ? 'success' : 'error'} sx={{ mb: 2 }}>
          {sync.data.ok ? `${sync.data.added} yeni e-Fatura alındı${sync.data.skipped ? `, ${sync.data.skipped} zaten vardı` : ''}${sync.data.failed ? `, ${sync.data.failed} okunamadı` : ''}.` : sync.data.message}
        </Alert>
      )}
      {uploadNote && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setUploadNote(null)}>
          {uploadNote}
        </Alert>
      )}
      <ErrorAlert error={sync.error ?? upload.error} />

      {s && (
        <Grid container spacing={2} sx={{ mb: 2 }}>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label="Aktarılmayı bekleyen" value={String(counts?.NEW ?? 0)} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label="Aktarılan" value={String(counts?.CONVERTED ?? 0)} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label="Entegratör" value={s.providers.find((p) => p.key === s.provider)?.label.split(' (')[0] ?? s.provider} note={s.provider === 'NONE' ? 'XML yükleyerek' : s.lastTestOk === false ? 'Son deneme başarısız' : undefined} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label="Son yenileme" value={s.lastSyncAt ? fmtDateTime(s.lastSyncAt) : '–'} note={s.lastSyncMessage ?? undefined} />
          </Grid>
        </Grid>
      )}

      <Tabs data-tour="muh-ebelge-sekmeler" value={status} onChange={(_, v: string) => setParam('durum', v === 'NEW' ? '' : v)} variant="scrollable" sx={{ mb: 2 }} aria-label="e-Fatura durumu">
        {tabs.map((t) => (
          <Tab key={t.value} value={t.value} label={t.count ? `${t.label} (${t.count})` : t.label} />
        ))}
      </Tabs>
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} role="group" aria-label="Süzgeçler">
        <TextField size="small" label="Ara" placeholder="Gönderen ya da fatura no" value={filter.q} onChange={(e) => setParam('q', e.target.value)} slotProps={{ htmlInput: { maxLength: 80 } }} />
        <TextField size="small" label="Gönderen VKN" value={filter.senderTaxId} onChange={(e) => setParam('vkn', e.target.value.replace(/\D/g, ''))} slotProps={{ htmlInput: { maxLength: 11, inputMode: 'numeric' } }} sx={{ width: 160 }} />
        <PartySelect businessId={businessId} role="SUPPLIER" value={filter.partyId || null} onChange={(p) => setParam('cari', p?.id ?? '')} label="Tedarikçi" sx={{ width: 220 }} />
        <DayField label="Başlangıç" value={filter.from} onChange={(v) => setParam('bas', v)} />
        <DayField label="Bitiş" value={filter.to} onChange={(v) => setParam('bit', v)} />
      </Stack>
      {rangeError && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {rangeError}
        </Alert>
      )}
      {list.isPending && !rangeError && businessId && <Loading />}
      <ErrorAlert error={list.error} />
      {list.data &&
        (list.data.items.length === 0 ? (
          <EmptyState
            title={status === 'NEW' ? 'Aktarılmayı bekleyen e-Fatura yok' : 'Bu süzgeçlere uyan e-Fatura yok'}
            text={s?.provider === 'NONE' ? 'Entegratör bağlı değil. Tedarikçinizden gelen e-Fatura XML dosyasını yükleyerek ekleyebilirsiniz.' : 'Yeni e-Faturalar için Yenile düğmesine basın.'}
          />
        ) : (
          <TableContainer component={Card}>
            <Table data-tour="muh-ebelge-tablo" size="small" aria-label="Gelen e-Faturalar">
              <TableHead>
                <TableRow>
                  <TableCell>Tarih</TableCell>
                  <TableCell>Gönderen</TableCell>
                  <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>Fatura no</TableCell>
                  <TableCell align="right">Tutar</TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>Ödeme</TableCell>
                  <TableCell>Durum</TableCell>
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {list.data.items.map((i: Incoming) => (
                  <TableRow key={i.id} hover>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(i.issueDate)}</TableCell>
                    <TableCell>
                      {i.partyId ? (
                        <RouterLink to={partyPath(i.partyId)}>{i.partyName ?? i.senderName}</RouterLink>
                      ) : (
                        i.senderName
                      )}
                      <Typography variant="caption" color="text.secondary" component="div">
                        VKN {i.senderTaxId} · {i.lineCount} kalem
                      </Typography>
                    </TableCell>
                    <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{i.documentNo}</TableCell>
                    <TableCell align="right" sx={NUM}>
                      {fmtMoney(i.payableAmount)}
                    </TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{i.paymentTypeLabel ?? i.paymentMeans ?? '–'}</TableCell>
                    <TableCell>
                      <StatusBadge status={INCOMING_STATUS_BADGE[i.status]} label={INCOMING_STATUS_LABEL[i.status]} />
                    </TableCell>
                    <TableCell align="right">
                      <Button size="small" onClick={() => setParam('belge', i.id)} aria-label={`${i.senderName} ${i.documentNo} e-Faturasını aç`}>
                        Aç
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        ))}

      {s?.canManage && (
        <Box data-tour="muh-ebelge-ayarlar" sx={{ mt: 3 }}>
          <SettingsSection settings={s} />
        </Box>
      )}
      {s && !s.canManage && s.provider === 'NONE' && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
          Entegratör ayarlarını işletmenin tamamında gider ve kasa yöneten kişi değiştirir.
        </Typography>
      )}
      {openId && <IncomingDialog key={openId} id={openId} branches={scope.branches} canConvert={canConvert} onClose={() => setParam('belge', '')} />}
    </>
  );
}
