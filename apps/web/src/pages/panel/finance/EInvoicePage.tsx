import { useDocumentCurrency } from './DocumentCurrency';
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
import { FilterRow, KEEP_VISIBLE, SectionCard, StatTile, type Status, StatusBadge } from '../../../components/ui';
import { saveBlob } from '../../../lib/download';
import { financeQs } from '../../../lib/finance';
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
import { fmtDate, fmtDateTime, fmtRecordedMoney } from '../../../lib/format';
import { invoicePath, partyPath, qtyInput } from '../../../lib/ledger';
import { moduleOn } from '../../../lib/modules';
import { can, canAny } from '../../../lib/permissions';
import { useAccountMutation, useReportBusy } from '../../../lib/queries';
import { useAccess, useSession } from '../../../lib/session';
import { useWarehouses } from '../../../lib/stock';
import { DayField, FinanceBranchSelect } from './common';
import { BusinessSelect, type LedgerBranch, NUM, PartySelect, useLedgerBranches } from './ledgerCommon';
import { t as translate, tx } from '../../../i18n';

const UUID = /^[0-9a-f-]{36}$/i;

/** Faturadaki ödeme şeklini ödeme türüne bağlayan tablo (ayarlarda). */
function MappingEditor({ value, types, onChange }: { value: PaymentMapping[]; types: EInvoiceSettings['paymentTypes']; onChange(v: PaymentMapping[]): void }) {
  return (
    <Box role="group" aria-label={translate('Ödeme şekli eşlemesi')}>
      <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
        {translate('Ödeme şekli eşlemesi')}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        {translate('Faturada yazan ödeme şeklini (kod ya da açıklama, ör. "48" ya da "Kredi kartı") bir ödeme türüne bağlayın. Aktarırken bu türle taslak ödeme de eklenebilir.')}
      </Typography>
      {value.map((m, i) => (
        <Stack key={i} direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
          <TextField
            size="small"
            label={translate('Faturadaki ödeme şekli')}
            value={m.method}
            onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, method: e.target.value } : x)))}
            slotProps={{ htmlInput: { maxLength: 80 } }}
            sx={{ flex: 2 }}
          />
          <TextField select size="small" label={translate('Ödeme türü')} value={m.type} onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, type: e.target.value as PaymentType } : x)))} sx={{ flex: 1, minWidth: 150 }}>
            {types.map((t) => (
              <MenuItem key={t.key} value={t.key}>
                {t.label}
              </MenuItem>
            ))}
          </TextField>
          <IconButton size="small" aria-label={translate('{n}. eşlemeyi kaldır', { n: i + 1 })} onClick={() => onChange(value.filter((_, j) => j !== i))}>
            <DeleteOutlineIcon fontSize="small" />
          </IconButton>
        </Stack>
      ))}
      <Button size="small" onClick={() => onChange([...value, { method: '', type: 'CARD' }])} disabled={value.length >= 40}>
        {translate('Eşleme ekle')}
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
    <SectionCard title={translate('Entegratör ayarları')} subtitle={translate('Parola şifreli saklanır, hiçbir ekranda ve kayıtta görünmez.')}>
      <Stack spacing={2}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
          <TextField select size="small" label={translate('Entegratör')} value={provider} onChange={(e) => setProvider(e.target.value)} fullWidth>
            {settings.providers.map((p) => (
              <MenuItem key={p.key} value={p.key}>
                {p.label}
              </MenuItem>
            ))}
            {!settings.providers.some((p) => p.key === provider) && <MenuItem value={provider}>{provider}{' '}{translate('(bu sunucuda kullanılamıyor)')}</MenuItem>}
          </TextField>
          {connected && (
            <>
              <TextField size="small" label={translate('Kullanıcı adı')} value={username} onChange={(e) => setUsername(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 120, autoComplete: 'off' } }} />
              <TextField
                size="small"
                type="password"
                label={translate('Parola ya da API anahtarı')}
                value={secret}
                onChange={(e) => {
                  setSecret(e.target.value);
                  setClearSecret(false);
                }}
                placeholder={settings.hasSecret ? translate('Değiştirmek için yazın') : ''}
                helperText={settings.hasSecret && !clearSecret ? translate('Kayıtlı ({ipucu}). Boş bırakırsanız değişmez.', { ipucu: settings.secretHint ?? translate('gizli') }) : clearSecret ? translate('Kaydedince silinir.') : translate('Henüz girilmedi.')}
                fullWidth
                slotProps={{ htmlInput: { maxLength: 500, autoComplete: 'new-password' } }}
              />
            </>
          )}
        </Stack>
        {connected && settings.hasSecret && !secret && (
          <FormControlLabel control={<Checkbox checked={clearSecret} onChange={(e) => setClearSecret(e.target.checked)} />} label={translate('Kayıtlı parolayı sil')} />
        )}
        {!connected && <Alert severity="info">{translate('Entegratör bağlı değil. Gelen e-Faturaları XML dosyası yükleyerek alabilirsiniz.')}</Alert>}
        {!settings.providerAvailable && <Alert severity="warning">{translate('Seçili entegratör bu sunucuda kullanılamıyor. Başka bir entegratör seçin ya da XML yükleyin.')}</Alert>}
        <MappingEditor value={mappings} types={settings.paymentTypes} onChange={setMappings} />
        {settings.lastTestAt && (
          <Alert severity={settings.lastTestOk ? 'success' : 'error'}>
            {translate('Son bağlantı denemesi')}{' '}{fmtDateTime(settings.lastTestAt)}: {settings.lastTestOk ? translate('bağlantı kuruldu.') : (settings.lastTestMessage ?? translate('bağlantı kurulamadı.'))}
          </Alert>
        )}
        {saved && <Alert severity="success">{translate('Ayarlar kaydedildi.')}</Alert>}
        <ErrorAlert error={save.error ?? test.error} />
        <Stack direction="row" spacing={1} justifyContent="flex-end">
          {settings.provider !== 'NONE' && (
            <Button onClick={() => test.mutate(settings.businessId)} disabled={test.isPending}>
              {translate('Bağlantıyı dene')}
            </Button>
          )}
          <Button variant="outlined" onClick={submit} disabled={save.isPending}>
            {translate('Ayarları kaydet')}
          </Button>
        </Stack>
        {settings.updatedByName && settings.updatedAt && (
          <Typography variant="caption" color="text.secondary">
            {translate('Son değiştiren')}{' '}{settings.updatedByName}, {fmtDateTime(settings.updatedAt)}
          </Typography>
        )}
      </Stack>
    </SectionCard>
  );
}

/** Gelen e-Faturayı alış faturasına aktarma formu (ayrıntı penceresinde). */
function ConvertForm({ detail, branches, onDone, onCancel, onBusy }: { detail: IncomingDetail; branches: LedgerBranch[]; onDone(invoiceId: string): void; onCancel(): void; onBusy(busy: boolean): void }) {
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
  useReportBusy(convert.isPending, onBusy);
  const decision = useDocumentCurrency(detail.id, detail, convert.error, convert.isPending, detail.payableAmount);
  const submit = () => {
    const lines = detail.lines
      .filter((l) => !l.match && l.suggestion && useSuggestion[l.index])
      .map((l) => ({ index: l.index, stockProductId: l.suggestion!.productId, stockUnitId: l.suggestion!.unitId }));
    convert.mutate(
      {
        ...decision.body,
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
    <Stack spacing={2} role="region" aria-label={translate('Alış faturasına aktar')}>
      <Divider />
      <Typography variant="subtitle1">{translate('Alış faturasına aktar')}</Typography>
      <Typography variant="body2" color="text.secondary">
        {translate('Taslak alış faturası açılır. Taslak stoğa, maliyete ve cari bakiyeye dokunmaz; etkisi fatura onaylanınca başlar.')}
      </Typography>
      {writable.length === 0 ? (
        <Alert severity="warning">{translate('Bu işletmede fatura girebildiğiniz şube yok.')}</Alert>
      ) : (
        <FinanceBranchSelect branches={writable} value={branchId} onChange={setBranchId} required fullWidth />
      )}
      <Box>
        <Typography variant="subtitle2">{translate('Tedarikçi')}</Typography>
        <RadioGroup value={partyMode} onChange={(e) => setPartyMode(e.target.value as typeof partyMode)}>
          {supplierOk && <FormControlLabel value="found" control={<Radio />} label={translate('{name} (vergi numarasıyla bulundu)', { name: detail.supplier!.name })} />}
          {!detail.supplier && <FormControlLabel value="create" control={<Radio />} label={translate('Yeni tedarikçi kartı aç: {senderName} (VKN {senderTaxId})', { senderName: detail.senderName, senderTaxId: detail.senderTaxId })} />}
          <FormControlLabel value="pick" control={<Radio />} label={translate('Başka bir tedarikçi seç')} />
        </RadioGroup>
        {detail.supplier && !supplierOk && (
          <Alert severity="warning" sx={{ mb: 1 }}>
            {detail.supplier.archived ? translate('{ad} kartı arşivde. Kartı düzeltin ya da başka bir tedarikçi seçin.', { ad: detail.supplier.name }) : translate('{ad} kartı tedarikçi olarak işaretli değil. Kartı düzeltin ya da başka bir tedarikçi seçin.', { ad: detail.supplier.name })}
          </Alert>
        )}
        {partyMode === 'pick' && <PartySelect businessId={detail.businessId} role="SUPPLIER" value={pickedParty} onChange={(p) => setPickedParty(p?.id ?? null)} label={translate('Tedarikçi')} required />}
      </Box>
      {stockOk && (
        <TextField
          select
          size="small"
          label={translate('Stoğa giriş deposu')}
          value={branchWarehouses.some((w) => w.id === warehouseId) ? warehouseId : ''}
          onChange={(e) => setWarehouseId(e.target.value)}
          helperText={translate('Fatura onaylanınca eşleşen kalemler bu depoya giriş olarak yazılır.')}
        >
          <MenuItem value="">{translate('Stoğa işleme')}</MenuItem>
          {branchWarehouses.map((w) => (
            <MenuItem key={w.id} value={w.id}>
              {w.name}
            </MenuItem>
          ))}
        </TextField>
      )}
      {stockOk && suggestions.length > 0 && (
        <Box role="group" aria-label={translate('Önerilen eşleşmeler')}>
          <Typography variant="subtitle2">{translate('Önerilen stok kartları')}</Typography>
          {suggestions.map((l) => (
            <FormControlLabel
              key={l.index}
              control={<Checkbox checked={!!useSuggestion[l.index]} onChange={(e) => setUseSuggestion({ ...useSuggestion, [l.index]: e.target.checked })} />}
              label={`${l.name} → ${l.suggestion!.productName} (${l.suggestion!.unitName})`}
            />
          ))}
          <Typography variant="caption" color="text.secondary" component="div">
            {translate('Seçtikleriniz bu faturaya uygulanır; fatura onaylanınca eşleşme olarak öğrenilir.')}
          </Typography>
        </Box>
      )}
      {paymentOk && (
        <FormControlLabel
          control={<Checkbox checked={createPayment} onChange={(e) => setCreatePayment(e.target.checked)} />}
          label={translate('Ödemesini de taslak olarak ekle ({paymentTypeLabel})', { paymentTypeLabel: detail.paymentTypeLabel ?? '' })}
        />
      )}
      {decision.fields}
      <ErrorAlert error={convert.error} />
      <Stack direction="row" spacing={1} justifyContent="flex-end">
        <Button onClick={onCancel}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={!decision.ready || convert.isPending || !branchId || (partyMode === 'pick' && !pickedParty)}>
          {translate('Taslak faturayı aç')}
        </Button>
      </Stack>
    </Stack>
  );
}

// ---------------------------------------------------------------------------
// Kabul / ret yanıtı (ticari fatura)
// ---------------------------------------------------------------------------

export type ResponseStatus = 'NONE' | 'ACCEPTED' | 'REJECTED';
export type ResponseFilter = 'AWAITING' | 'NONE' | 'ACCEPTED' | 'REJECTED' | 'UNSENT';

/** Sunucunun gelen e-Faturaya eklediği yanıt alanları. */
export interface ResponseFields {
  responseStatus?: ResponseStatus;
  respondedAt?: string | null;
  respondedByName?: string | null;
  responseNote?: string | null;
  responseSent?: boolean;
  responseSentAt?: string | null;
  responseProvider?: string | null;
  responseReference?: string | null;
  responseError?: string | null;
  responseApplicable?: boolean;
  responseDeadline?: string | null;
  responseRemainingMs?: number | null;
  acceptBlockedReason?: string | null;
  rejectBlockedReason?: string | null;
  revertBlockedReason?: string | null;
  responseChannel?: 'PROVIDER' | 'LOCAL';
}
type WithResponse<T> = T & ResponseFields;

export const RESPONSE_LABEL: Record<ResponseStatus, string> = { NONE: tx('Yanıt yok'), ACCEPTED: tx('Kabul edildi'), REJECTED: tx('Reddedildi') };
const RESPONSE_BADGE: Record<ResponseStatus, Status> = { NONE: 'behind', ACCEPTED: 'ahead', REJECTED: 'critical' };
export const RESPONSE_FILTERS: { value: ResponseFilter | ''; label: string }[] = [
  { value: '', label: tx('Tümü') },
  { value: 'AWAITING', label: tx('Yanıt bekleyen (süresi dolmamış)') },
  { value: 'NONE', label: tx('Yanıt verilmemiş') },
  { value: 'ACCEPTED', label: tx('Kabul edilen') },
  { value: 'REJECTED', label: tx('Reddedilen') },
  { value: 'UNSENT', label: tx('Entegratöre iletilmemiş') },
];

const HOUR = 3_600_000;

/** Kalan yanıt süresi metni: "3 gün 4 saat kaldı", "45 dakika kaldı", "Süre doldu". */
export function remainingText(ms: number | null | undefined): string | null {
  if (ms === null || ms === undefined) return null;
  if (ms <= 0) return translate('Yanıt süresi doldu');
  const days = Math.floor(ms / (24 * HOUR));
  const hours = Math.floor((ms % (24 * HOUR)) / HOUR);
  if (days > 0) return hours ? translate('{gun} gün {saat} saat kaldı', { gun: days, saat: hours }) : translate('{gun} gün kaldı', { gun: days });
  if (hours > 0) return translate('{hours} saat kaldı', { hours });
  return translate('{max} dakika kaldı', { max: Math.max(1, Math.floor(ms / 60_000)) });
}

/** Kalan süre az mı (son 2 gün)? */
const urgent = (ms: number | null | undefined) => ms !== null && ms !== undefined && ms > 0 && ms < 2 * 24 * HOUR;

/** Satırda ve ayrıntıda yanıt durumu rozeti ve kalan süre. */
function ResponseBadge({ i }: { i: WithResponse<Incoming> }) {
  const status = i.responseStatus ?? 'NONE';
  if (i.responseApplicable === false) {
    return (
      <Typography variant="caption" color="text.secondary">
        {translate('Yanıt verilmez')}
      </Typography>
    );
  }
  const left = status === 'NONE' ? remainingText(i.responseRemainingMs) : null;
  return (
    <Stack spacing={0.25} alignItems="flex-start">
      <StatusBadge status={RESPONSE_BADGE[status]} label={translate(RESPONSE_LABEL[status])} />
      {left && (
        <Typography variant="caption" color={urgent(i.responseRemainingMs) || (i.responseRemainingMs ?? 1) <= 0 ? 'error' : 'text.secondary'}>
          {left}
        </Typography>
      )}
      {status !== 'NONE' && i.responseSent === false && (
        <Typography variant="caption" color={i.responseError ? 'error' : 'warning.main'}>
          {i.responseError ? translate('İletilemedi') : translate('Entegratöre iletilmedi')}
        </Typography>
      )}
    </Stack>
  );
}

type ResponseAction = { kind: 'ACCEPT' | 'REJECT' | 'REVERT'; incoming: WithResponse<Incoming> };

/** Onay penceresi: kabul, ret (gerekçe zorunlu) ya da yanıtı geri alma. */
function ResponseConfirmDialog({ action, onClose }: { action: ResponseAction; onClose(): void }) {
  const { kind, incoming: i } = action;
  const [note, setNote] = useState(i.responseNote ?? '');
  const [result, setResult] = useState<{ sent: boolean; message: string } | null>(null);
  const respond = useAccountMutation(
    (api, body: { decision: 'ACCEPT' | 'REJECT'; note?: string }) => api.post<{ sent: boolean; message: string }>(`/finance/e-belge/incoming/${i.id}/respond`, body),
    EBELGE_INVALIDATE,
  );
  const revert = useAccountMutation((api, _: void) => api.post(`/finance/e-belge/incoming/${i.id}/response/revert`, {}), EBELGE_INVALIDATE);
  const local = i.responseChannel !== 'PROVIDER';
  const pending = respond.isPending || revert.isPending;
  const title = kind === 'ACCEPT' ? translate('e-Faturayı kabul et') : kind === 'REJECT' ? translate('e-Faturayı reddet') : translate('Yanıtı geri al');
  const submit = () => {
    if (kind === 'REVERT') revert.mutate(undefined, { onSuccess: onClose });
    else respond.mutate(kind === 'REJECT' ? { decision: 'REJECT', note: note.trim() } : { decision: 'ACCEPT' }, { onSuccess: (r) => setResult(r) });
  };
  return (
    <Dialog open onClose={pending ? undefined : onClose} maxWidth="sm" fullWidth aria-labelledby="response-title">
      <DialogTitle id="response-title">{title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <Typography variant="body2">
            {i.senderName} · {i.documentNo} · {fmtRecordedMoney(i.payableAmount, i.currency)}
          </Typography>
          {result ? (
            <Alert severity={result.sent ? 'success' : 'warning'}>{result.message}</Alert>
          ) : kind === 'REVERT' ? (
            <Alert severity="info">
              {i.responseSent
                ? translate('Yanıt entegratörün kuyruğundan geri çekilecek. Kuyruk GİB\'e ulaştırdıysa geri alma reddedilir.')
                : translate('Yanıt yalnız burada kayıtlıydı; geri alınca fatura yeniden yanıt bekler.')}
            </Alert>
          ) : (
            <>
              <Alert severity={local ? 'warning' : 'info'}>
                {local
                  ? translate('Entegratör bağlı değil: yanıt yalnız burada kaydedilir, GİB\'e ve gönderene iletilmez. Yanıtı entegratörünüzün ya da GİB\'in portalından ayrıca verin.')
                  : translate('Yanıt entegratöre iletilir. GİB\'e ulaşan kabul ya da ret geri alınamaz.')}
              </Alert>
              {i.responseDeadline && (
                <Typography variant="body2" color="text.secondary">
                  {translate('Son yanıt anı')}{' '}{fmtDateTime(i.responseDeadline)} ({remainingText(i.responseRemainingMs) ?? translate('yanıt verildi')}).
                </Typography>
              )}
              {kind === 'REJECT' && (
                <TextField
                  label={translate('Ret gerekçesi')}
                  required
                  multiline
                  minRows={2}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  helperText={translate('Gönderene iletilir. {n}/500', { n: note.length })}
                  slotProps={{ htmlInput: { maxLength: 500 } }}
                  autoFocus
                  fullWidth
                />
              )}
              {kind === 'REJECT' && i.status === 'NEW' && (
                <Typography variant="body2" color="text.secondary">
                  {translate('Reddedilen e-Fatura alış faturasına aktarılamaz.')}
                </Typography>
              )}
            </>
          )}
          <ErrorAlert error={respond.error ?? revert.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        {result ? (
          <Button variant="contained" onClick={onClose}>
            {translate('Tamam')}
          </Button>
        ) : (
          <>
            <Button onClick={onClose} disabled={pending}>
              {translate('Vazgeç')}
            </Button>
            <Button
              variant="contained"
              color={kind === 'ACCEPT' ? 'primary' : 'error'}
              onClick={submit}
              disabled={pending || (kind === 'REJECT' && !note.trim())}
            >
              {kind === 'ACCEPT' ? translate('Kabul et') : kind === 'REJECT' ? translate('Reddet') : translate('Yanıtı geri al')}
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}

/** Kabul / Reddet / Yanıtı geri al düğmeleri (engelliyse neden ipucu olarak). */
function ResponseButtons({ i, onAction, size = 'small' }: { i: WithResponse<Incoming>; onAction(a: ResponseAction): void; size?: 'small' | 'medium' }) {
  if (i.responseApplicable === false || !i.responseStatus) return null;
  const label = `${i.senderName} ${i.documentNo}`;
  if (i.responseStatus === 'NONE') {
    if (i.acceptBlockedReason && i.rejectBlockedReason) return null;
    return (
      <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap">
        <Button size={size} onClick={() => onAction({ kind: 'ACCEPT', incoming: i })} disabled={!!i.acceptBlockedReason} title={i.acceptBlockedReason ?? undefined} aria-label={translate('{label} e-Faturasını kabul et', { label })}>
          {translate('Kabul et')}
        </Button>
        <Button size={size} color="error" onClick={() => onAction({ kind: 'REJECT', incoming: i })} disabled={!!i.rejectBlockedReason} title={i.rejectBlockedReason ?? undefined} aria-label={translate('{label} e-Faturasını reddet', { label })}>
          {translate('Reddet')}
        </Button>
      </Stack>
    );
  }
  if (i.revertBlockedReason) return null;
  return (
    <Button size={size} onClick={() => onAction({ kind: 'REVERT', incoming: i })} aria-label={translate('{label} e-Faturasının yanıtını geri al', { label })}>
      {translate('Yanıtı geri al')}
    </Button>
  );
}

/** Ayrıntı penceresindeki yanıt bölümü. */
function ResponseSection({ d, canRespond, onAction }: { d: WithResponse<IncomingDetail>; canRespond: boolean; onAction(a: ResponseAction): void }) {
  if (!d.responseStatus) return null;
  const status = d.responseStatus;
  return (
    <Box role="region" aria-label={translate('Kabul ya da ret yanıtı')}>
      <Typography variant="subtitle1" sx={{ mb: 1 }}>
        {translate('Kabul / ret yanıtı')}
      </Typography>
      {d.responseApplicable === false ? (
        <Alert severity="info">{d.acceptBlockedReason ?? translate('Bu fatura senaryosunda kabul ya da ret yanıtı verilmez.')}</Alert>
      ) : (
        <Stack spacing={1}>
          <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
            <ResponseBadge i={d} />
            {d.responseDeadline && (
              <Typography variant="body2" color="text.secondary">
                {translate('Son yanıt anı')}{' '}{fmtDateTime(d.responseDeadline)}{' '}{translate('(alıştan itibaren 8 gün)')}
              </Typography>
            )}
          </Stack>
          {status !== 'NONE' && (
            <Alert severity={d.responseSent ? 'success' : 'warning'}>
              {translate(status === 'ACCEPTED' ? '{kisi} kabul etti' : '{kisi} reddetti', { kisi: d.respondedByName ?? translate('Bir kişi') })}
              {d.respondedAt ? `, ${fmtDateTime(d.respondedAt)}` : ''}.
              {d.responseNote ? translate(' Gerekçe: {responseNote}.', { responseNote: d.responseNote }) : ''}{' '}
              {d.responseSent
                ? translate('Entegratöre iletildi') + (d.responseSentAt ? ` (${fmtDateTime(d.responseSentAt)})` : '') + (d.responseReference ? `, ${translate('belge {no}', { no: d.responseReference })}` : '') + '.'
                : d.responseError
                  ? translate('Entegratöre iletilemedi: {responseError} Aynı kararı yeniden göndererek tekrar deneyebilir ya da yanıtı geri alabilirsiniz.', { responseError: d.responseError })
                  : translate('Entegratör bağlı olmadığı için yalnız burada kayıtlı; GİB\'e iletilmedi.')}
            </Alert>
          )}
          {status === 'NONE' && d.acceptBlockedReason && d.rejectBlockedReason && <Alert severity="info">{d.rejectBlockedReason}</Alert>}
          {status === 'NONE' && !d.acceptBlockedReason && d.rejectBlockedReason && <Alert severity="info">{translate('Ret kapalı:')}{' '}{d.rejectBlockedReason}</Alert>}
          {status !== 'NONE' && d.revertBlockedReason && <Alert severity="info">{d.revertBlockedReason}</Alert>}
          {canRespond && (
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
              <ResponseButtons i={d} onAction={onAction} size="medium" />
              {status !== 'NONE' && !d.responseSent && d.responseError && (
                <Button onClick={() => onAction({ kind: status === 'ACCEPTED' ? 'ACCEPT' : 'REJECT', incoming: d })}>{translate('Yeniden ilet')}</Button>
              )}
            </Stack>
          )}
        </Stack>
      )}
    </Box>
  );
}

/** Gelen kutusunu ekrandaki süzgeçlerle Excel'e aktarır (ikinci sayfa kalemler). */
function IncomingExportButton({ filter, disabled }: { filter: Record<string, string | undefined>; disabled?: boolean }) {
  const { api } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const file = await api.download(`/finance/e-belge/incoming/export${financeQs({ ...filter, format: 'xlsx' })}`, 'gelen-e-faturalar.xlsx');
      saveBlob(file.blob, file.filename);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button variant="outlined" onClick={() => void run()} disabled={disabled || busy}>
        {busy ? translate('Hazırlanıyor…') : translate("Excel'e aktar")}
      </Button>
      {error ? <ErrorAlert error={error} /> : null}
    </>
  );
}

function IncomingDialog({ id, branches, canConvert, canRespond, onClose }: { id: string; branches: LedgerBranch[]; canConvert: boolean; canRespond: boolean; onClose(): void }) {
  const detail = useIncomingDetail(id);
  const navigate = useNavigate();
  const { api } = useSession();
  const [converting, setConverting] = useState(false);
  const [convertBusy, setConvertBusy] = useState(false);
  const [downloadError, setDownloadError] = useState<unknown>(null);
  const [responseAction, setResponseAction] = useState<ResponseAction | null>(null);
  const toggle = useAccountMutation((a, ignore: boolean) => a.post(`/finance/e-belge/incoming/${id}/${ignore ? 'ignore' : 'restore'}`, {}), EBELGE_INVALIDATE);
  const d = detail.data as WithResponse<IncomingDetail> | undefined;
  const rejected = d?.responseStatus === 'REJECTED';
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
    <Dialog open onClose={toggle.isPending || convertBusy ? undefined : onClose} maxWidth="lg" fullWidth aria-labelledby="incoming-title">
      <DialogTitle id="incoming-title">{d ? `${d.senderName} · ${d.documentNo}` : translate('Gelen e-Fatura')}</DialogTitle>
      <DialogContent>
        {detail.isPending && <Loading />}
        <ErrorAlert error={detail.error} />
        {d && (
          <Stack spacing={2}>
            <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
              <StatusBadge status={INCOMING_STATUS_BADGE[d.status]} label={translate(INCOMING_STATUS_LABEL[d.status])} />
              <Typography variant="body2" color="text.secondary">
                {translate('VKN')}{' '}{d.senderTaxId} · {fmtDate(d.issueDate)}
                {d.dueDate ? ` · ${translate('vade {tarih}', { tarih: fmtDate(d.dueDate) })}` : ''} · {d.source === 'UPLOAD' ? translate('XML yüklendi') : translate('Entegratörden geldi')}
                {d.typeCode ? ` · ${d.typeCode}` : ''}
              </Typography>
            </Stack>
            <Grid container spacing={2}>
              <Grid size={{ xs: 6, md: 3 }}>
                <StatTile label={translate('Ödenecek tutar')} value={fmtRecordedMoney(d.payableAmount, d.currency)} note={d.currency !== 'TRY' ? d.currency : undefined} />
              </Grid>
              <Grid size={{ xs: 6, md: 3 }}>
                <StatTile label={translate('KDV')} value={fmtRecordedMoney(d.taxTotal, d.currency)} />
              </Grid>
              <Grid size={{ xs: 6, md: 3 }}>
                <StatTile label={translate('Ödeme şekli')} value={d.paymentTypeLabel ?? '–'} note={d.paymentMeans ?? translate('Belgede yazmıyor')} />
              </Grid>
              <Grid size={{ xs: 6, md: 3 }}>
                <StatTile label={translate('Tedarikçi kartı')} value={d.supplier ? d.supplier.name : translate('Yok')} note={d.supplier ? undefined : translate('Aktarırken açılabilir')} />
              </Grid>
            </Grid>
            {d.status === 'CONVERTED' && d.invoiceId && (
              <Alert
                severity="success"
                action={
                  <Button color="inherit" size="small" component={RouterLink} to={invoicePath(d.invoiceId)}>
                    {translate('Faturayı aç')}
                  </Button>
                }
              >
                {d.convertedByName ? translate('{convertedByName} aktardı', { convertedByName: d.convertedByName }) : translate('Aktarıldı')}
                {d.convertedAt ? `, ${fmtDateTime(d.convertedAt)}` : ''}.
              </Alert>
            )}
            {d.status === 'IGNORED' && (
              <Alert severity="info">
                {translate('{kisi} yok saydı', { kisi: d.ignoredByName ?? translate('Bir kişi') })}{d.ignoredAt ? `, ${fmtDateTime(d.ignoredAt)}` : ''}. {translate('Geri alırsanız aktarılmayı bekleyenlere döner.')}
              </Alert>
            )}
            {d.note && (
              <Typography variant="body2" color="text.secondary">
                {translate('Not:')}{' '}{d.note}
              </Typography>
            )}
            <ResponseSection d={d} canRespond={canRespond} onAction={setResponseAction} />
            {rejected && d.status === 'NEW' && <Alert severity="warning">{translate('Bu e-Faturayı reddettiniz; alış faturasına aktarılamaz. Ret yanlışsa önce yanıtı geri alın.')}</Alert>}
            {!d.stockEnabled && <Alert severity="info">{translate('Stok modülü kapalı: kalemler stok kartına bağlanmaz.')}</Alert>}
            <TableContainer component={Card} variant="outlined">
              <Table size="small" aria-label={translate('Kalemler|belge')}>
                <TableHead>
                  <TableRow>
                    <TableCell>{translate('Kalem|belge')}</TableCell>
                    <TableCell align="right">{translate('Miktar')}</TableCell>
                    <TableCell align="right">{translate('Birim fiyat')}</TableCell>
                    <TableCell align="right">{translate('KDV')}</TableCell>
                    <TableCell align="right">{translate('Tutar')}</TableCell>
                    {d.stockEnabled && <TableCell>{translate('Stok kartı')}</TableCell>}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {d.lines.map((l) => (
                    <TableRow key={l.index}>
                      <TableCell>
                        {l.name}
                        {(l.barcode || l.sellerCode) && (
                          <Typography variant="caption" color="text.secondary" component="div">
                            {[l.barcode && translate('Barkod {kod}', { kod: l.barcode }), l.sellerCode && translate('Kod {kod}', { kod: l.sellerCode })].filter(Boolean).join(' · ')}
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell align="right" sx={NUM}>
                        {qtyInput(l.quantity)} {l.unit}
                      </TableCell>
                      <TableCell align="right" sx={NUM}>
                        {fmtRecordedMoney(l.unitPrice, d.currency)}
                      </TableCell>
                      <TableCell align="right" sx={NUM}>
                        %{l.vatRate}
                      </TableCell>
                      <TableCell align="right" sx={NUM}>
                        {fmtRecordedMoney(l.lineTotal, d.currency)}
                      </TableCell>
                      {d.stockEnabled && (
                        <TableCell>
                          {l.match ? (
                            <>
                              {matchSummary(l.match)}
                              <Typography variant="caption" color="text.secondary" component="div">
                                {translate('Eşleşme')}{' '}{translate(MATCH_BASIS_LABEL[l.match.basis])}
                              </Typography>
                            </>
                          ) : l.suggestion ? (
                            <Typography variant="body2" color="text.secondary">
                              {translate('Öneri:')}{' '}{l.suggestion.productName}
                            </Typography>
                          ) : (
                            <StatusBadge status="behind" label={translate('Eşlenmedi')} />
                          )}
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
            {converting && d.status === 'NEW' && !rejected && (
              <ConvertForm
                detail={d}
                branches={branches}
                onCancel={() => setConverting(false)}
                onBusy={setConvertBusy}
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
        {d?.hasXml && <Button onClick={() => void download()}>{translate('XML indir')}</Button>}
        {d && canConvert && d.status === 'NEW' && (
          <Button onClick={() => toggle.mutate(true)} disabled={toggle.isPending || convertBusy}>
            {translate('Yok say')}
          </Button>
        )}
        {d && canConvert && d.status === 'IGNORED' && (
          <Button onClick={() => toggle.mutate(false)} disabled={toggle.isPending}>
            {translate('Geri al')}
          </Button>
        )}
        <Button onClick={onClose} disabled={toggle.isPending || convertBusy}>{translate('Kapat')}</Button>
        {d && canConvert && d.status === 'NEW' && !converting && !rejected && (
          <Button variant="contained" onClick={() => setConverting(true)}>
            {translate('Alış faturasına aktar')}
          </Button>
        )}
      </DialogActions>
      {responseAction && <ResponseConfirmDialog action={responseAction} onClose={() => setResponseAction(null)} />}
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
    response: (RESPONSE_FILTERS.some((f) => f.value && f.value === params.get('yanit')) ? params.get('yanit') : '') as ResponseFilter | '',
  };
  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const openId = UUID.test(params.get('belge') ?? '') ? params.get('belge') : null;
  const rangeError = filter.from && filter.to && filter.from > filter.to ? translate('Başlangıç günü bitişten sonra olamaz.') : null;
  const settings = useEInvoiceSettings(businessId);
  const list = useIncoming(filter, !rangeError);
  const canConvert = can(access, 'INVOICE_CREATE');
  const canRespond = canAny(access, ['INVOICE_APPROVE', 'FINANCE_MANAGE']);
  const [responseAction, setResponseAction] = useState<ResponseAction | null>(null);
  const responseCounts = (list.data as { responseCounts?: Record<ResponseStatus | 'AWAITING', number> } | undefined)?.responseCounts;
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
        title={translate('e-Belge')}
        subtitle={translate('Gelen e-Faturalar ve entegratör ayarları. Aktarılan fatura taslak açılır; stoğa, maliyete ve bakiyeye onaylanınca işler.')}
        action={
          <Stack data-tour="muh-ebelge-islemler" direction="row" spacing={1} useFlexGap flexWrap="wrap">
            {businessId && <IncomingExportButton filter={filter} disabled={!!rangeError || !list.data?.total} />}
            {matchesOk && (
              <Button variant="outlined" component={RouterLink} to={EBELGE_PATHS.matches}>
                {translate('Satır eşleşmeleri')}
              </Button>
            )}
            {canConvert && businessId && (
              <Button component="label" variant="outlined" startIcon={<CloudUploadIcon />} disabled={upload.isPending}>
                {translate('XML yükle')}
                <input
                  type="file"
                  hidden
                  accept=".xml,application/xml,text/xml"
                  aria-label={translate('e-Fatura XML dosyası')}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (!f) return;
                    setUploadNote(null);
                    upload.mutate(f, {
                      onSuccess: (r) => {
                        setUploadNote(r.duplicate ? translate('{documentNo} numaralı e-Fatura zaten listede.', { documentNo: r.incoming.documentNo }) : translate('{senderName} e-Faturası eklendi.', { senderName: r.incoming.senderName }));
                        setParam('belge', r.incoming.id);
                      },
                    });
                  }}
                />
              </Button>
            )}
            {s && s.provider !== 'NONE' && (
              <Button variant="contained" startIcon={<SyncIcon />} onClick={() => businessId && sync.mutate(businessId)} disabled={sync.isPending || !s.providerAvailable}>
                {translate('Yenile')}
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
          {sync.data.ok ? translate('{n} yeni e-Fatura alındı', { n: sync.data.added }) + (sync.data.skipped ? `, ${translate('{n} zaten vardı', { n: sync.data.skipped })}` : '') + (sync.data.failed ? `, ${translate('{n} okunamadı', { n: sync.data.failed })}` : '') + '.' : sync.data.message}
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
          <Grid size={{ xs: 6, sm: 4, md: 'grow' }}>
            <StatTile label={translate('Aktarılmayı bekleyen')} value={String(counts?.NEW ?? 0)} />
          </Grid>
          <Grid size={{ xs: 6, sm: 4, md: 'grow' }}>
            <StatTile label={translate('Aktarılan')} value={String(counts?.CONVERTED ?? 0)} />
          </Grid>
          {responseCounts && (
            <Grid size={{ xs: 6, sm: 4, md: 'grow' }}>
              <StatTile label={translate('Yanıt bekleyen')} value={String(responseCounts.AWAITING)} note={translate('Ticari fatura, 8 günlük süresi dolmamış')} />
            </Grid>
          )}
          <Grid size={{ xs: 6, sm: 4, md: 'grow' }}>
            <StatTile label={translate('Entegratör')} value={s.providers.find((p) => p.key === s.provider)?.label.split(' (')[0] ?? s.provider} note={s.provider === 'NONE' ? translate('XML yükleyerek') : s.lastTestOk === false ? translate('Son deneme başarısız') : undefined} />
          </Grid>
          <Grid size={{ xs: 6, sm: 4, md: 'grow' }}>
            <StatTile label={translate('Son yenileme')} value={s.lastSyncAt ? fmtDateTime(s.lastSyncAt) : '–'} note={s.lastSyncMessage ?? undefined} />
          </Grid>
        </Grid>
      )}

      <Tabs data-tour="muh-ebelge-sekmeler" value={status} onChange={(_, v: string) => setParam('durum', v === 'NEW' ? '' : v)} variant="scrollable" sx={{ mb: 2 }} aria-label={translate('e-Fatura durumu')}>
        {tabs.map((t) => (
          <Tab key={t.value} value={t.value} label={t.count ? `${translate(t.label)} (${t.count})` : translate(t.label)} />
        ))}
      </Tabs>
      <FilterRow direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} role="group" aria-label={translate('Süzgeçler')}>
        <TextField {...KEEP_VISIBLE} size="small" label={translate('Ara')} placeholder={translate('Gönderen ya da fatura no')} value={filter.q} onChange={(e) => setParam('q', e.target.value)} slotProps={{ htmlInput: { maxLength: 80 } }} />
        <TextField size="small" label={translate('Gönderen VKN')} value={filter.senderTaxId} onChange={(e) => setParam('vkn', e.target.value.replace(/\D/g, ''))} slotProps={{ htmlInput: { maxLength: 11, inputMode: 'numeric' } }} sx={{ width: 160 }} />
        <PartySelect businessId={businessId} role="SUPPLIER" value={filter.partyId || null} onChange={(p) => setParam('cari', p?.id ?? '')} label={translate('Tedarikçi')} sx={{ width: 220 }} />
        <DayField label={translate('Başlangıç')} value={filter.from} onChange={(v) => setParam('bas', v)} />
        <DayField label={translate('Bitiş')} value={filter.to} onChange={(v) => setParam('bit', v)} />
        <TextField select size="small" label={translate('Yanıt')} value={filter.response} onChange={(e) => setParam('yanit', e.target.value)} sx={{ minWidth: 200 }} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
          {RESPONSE_FILTERS.map((f) => (
            <MenuItem key={f.value || 'all'} value={f.value}>
              {translate(f.label)}
            </MenuItem>
          ))}
        </TextField>
      </FilterRow>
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
            title={status === 'NEW' && !filter.response ? translate('Aktarılmayı bekleyen e-Fatura yok') : translate('Bu süzgeçlere uyan e-Fatura yok')}
            text={s?.provider === 'NONE' ? translate('Entegratör bağlı değil. Tedarikçinizden gelen e-Fatura XML dosyasını yükleyerek ekleyebilirsiniz.') : translate('Yeni e-Faturalar için Yenile düğmesine basın.')}
          />
        ) : (
          <TableContainer component={Card}>
            <Table data-tour="muh-ebelge-tablo" size="small" aria-label={translate('Gelen e-Faturalar')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Tarih')}</TableCell>
                  <TableCell>{translate('Gönderen')}</TableCell>
                  <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{translate('Fatura no')}</TableCell>
                  <TableCell align="right">{translate('Tutar')}</TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{translate('Ödeme')}</TableCell>
                  <TableCell>{translate('Durum')}</TableCell>
                  <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{translate('Yanıt')}</TableCell>
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {(list.data.items as WithResponse<Incoming>[]).map((i) => (
                  <TableRow key={i.id} hover>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(i.issueDate)}</TableCell>
                    <TableCell>
                      {i.partyId ? (
                        <RouterLink to={partyPath(i.partyId)}>{i.partyName ?? i.senderName}</RouterLink>
                      ) : (
                        i.senderName
                      )}
                      <Typography variant="caption" color="text.secondary" component="div">
                        {translate('VKN')}{' '}{i.senderTaxId} · {translate('{n} kalem', { n: i.lineCount })}
                      </Typography>
                    </TableCell>
                    <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{i.documentNo}</TableCell>
                    <TableCell align="right" sx={NUM}>
                      {fmtRecordedMoney(i.payableAmount, i.currency)}
                    </TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{i.paymentTypeLabel ?? i.paymentMeans ?? '–'}</TableCell>
                    <TableCell>
                      <StatusBadge status={INCOMING_STATUS_BADGE[i.status]} label={translate(INCOMING_STATUS_LABEL[i.status])} />
                      {/* Dar ekranda yanıt durumu durum hücresinde. */}
                      {i.responseStatus && (
                        <Box sx={{ display: { xs: 'block', sm: 'none' }, mt: 0.5 }}>
                          <ResponseBadge i={i} />
                        </Box>
                      )}
                    </TableCell>
                    <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{i.responseStatus ? <ResponseBadge i={i} /> : '–'}</TableCell>
                    <TableCell align="right">
                      <Stack direction={{ xs: 'column', md: 'row' }} spacing={0.5} alignItems="flex-end" justifyContent="flex-end">
                        {canRespond && <ResponseButtons i={i} onAction={setResponseAction} />}
                        <Button size="small" onClick={() => setParam('belge', i.id)} aria-label={translate('{senderName} {documentNo} e-Faturasını aç', { senderName: i.senderName, documentNo: i.documentNo })}>
                          {translate('Aç')}
                        </Button>
                      </Stack>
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
          {translate('Entegratör ayarlarını işletmenin tamamında gider ve kasa yöneten kişi değiştirir.')}
        </Typography>
      )}
      {openId && <IncomingDialog key={openId} id={openId} branches={scope.branches} canConvert={canConvert} canRespond={canRespond} onClose={() => setParam('belge', '')} />}
      {responseAction && <ResponseConfirmDialog action={responseAction} onClose={() => setResponseAction(null)} />}
    </>
  );
}
