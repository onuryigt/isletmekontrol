/**
 * Satış ekranı ödeme yöntemleri (POS-1): tür, ad ve gün sonu kasa
 * kapanışındaki karşılığı. İlk açılışta Nakit, Kredi kartı ve Yemek kartı
 * sunucuda kendiliğinden oluşur. POS-1b: POS ödeme tipi ve davranış
 * bayrakları (fiş, çekmece, para üstü, entegrasyonsuz kapanış). D1-4: sıralama
 * (sürükle ya da klavye; satış ekranı bu sırayı izler). D1-10: hızlı ödeme ve
 * kısayol tuşu (F1–F12, tekil).
 */
import AddIcon from '@mui/icons-material/Add';
import {
  Alert,
  Box,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  ListItemText,
  MenuItem,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { type FormEvent, useId, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ArchiveToggle, type ArchiveView } from '../../../components/table/ArchiveToggle';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import {
  PAYMENT_KIND_LABEL,
  type PaymentKind,
  type PaymentMethodFlags,
  type PosPaymentMethodRow,
  type PosPaymentMethodsResponse,
  TERMINAL_TYPE_INFO,
  TERMINAL_TYPES,
  type TerminalType,
} from '../../../lib/pos';
import { POS_METHODS_INVALIDATE, usePosPaymentMethods } from '../../../lib/posPanel';
import { useAccountMutation } from '../../../lib/queries';
import { BusinessPicker, NoUnits, useNarrow, usePosBusiness } from './common';
import { draggingSx, useSortable } from './Sortable';
import { PAYMENT_SHORTCUTS } from '../../../lib/posD1a';

const KINDS = Object.keys(PAYMENT_KIND_LABEL) as PaymentKind[];

/** Yeni yöntemde türe göre önerilen bayraklar (sunucudaki hazır yöntemlerle aynı). */
export function defaultFlags(kind: PaymentKind): PaymentMethodFlags {
  return {
    terminalType: kind === 'CASH' ? 'CASH' : kind === 'CARD' ? 'CARD' : 'NONE',
    printReceipt: kind === 'CARD',
    openDrawer: kind === 'CASH',
    showChangeCalculator: kind === 'CASH',
    allowCloseWithoutIntegration: true,
    fastPayment: false,
    shortcut: null,
  };
}

/** Listedeki ayar rozetleri. */
function FlagBadges({ m }: { m: PosPaymentMethodRow }) {
  const badges: { key: string; label: string; status: 'info' | 'ontrack' | 'behind' }[] = [];
  if (m.terminalType && m.terminalType !== 'NONE') badges.push({ key: 't', label: `POS: ${TERMINAL_TYPE_INFO[m.terminalType].label}`, status: 'info' });
  if (m.printReceipt) badges.push({ key: 'p', label: 'Fiş', status: 'ontrack' });
  if (m.openDrawer) badges.push({ key: 'd', label: 'Çekmece', status: 'ontrack' });
  if (m.showChangeCalculator) badges.push({ key: 'c', label: 'Para üstü', status: 'ontrack' });
  if (m.allowCloseWithoutIntegration === false) badges.push({ key: 'i', label: 'Cihaz onayı şart', status: 'behind' });
  if (m.fastPayment) badges.push({ key: 'f', label: 'Hızlı ödeme', status: 'info' });
  if (m.shortcut) badges.push({ key: 'k', label: `Tuş ${m.shortcut}`, status: 'info' });
  if (!badges.length) return <Typography variant="body2" color="text.secondary">—</Typography>;
  return (
    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap aria-label={`${m.name} ayarları`}>
      {badges.map((b) => (
        <StatusBadge key={b.key} status={b.status} label={b.label} />
      ))}
    </Stack>
  );
}

export function PosPaymentMethodsPage() {
  const { units, businessId, setBusinessId } = usePosBusiness();
  const methods = usePosPaymentMethods(businessId);
  const [view, setView] = useState<ArchiveView>('active');
  const [editing, setEditing] = useState<PosPaymentMethodRow | 'new' | null>(null);
  const archive = useAccountMutation((api, v: { id: string; archived: boolean }) => api.patch(`/pos/payment-methods/${v.id}`, { archived: v.archived }), POS_METHODS_INVALIDATE);
  const narrow = useNarrow();
  // D1-4: sıralama (yalnız açık yöntemler; arşivdekiler sona düşer).
  const reorder = useAccountMutation((api, ids: string[]) => api.put('/pos/payment-methods/order', { businessId, ids }), POS_METHODS_INVALIDATE);
  const activeRows = (methods.data?.methods ?? []).filter((m) => !m.archived);
  const sort = useSortable({
    items: activeRows,
    getId: methodId,
    getLabel: methodName,
    onReorder: (ids) => reorder.mutateAsync(ids),
    disabled: view !== 'active' || !businessId,
  });

  if (units.query.isPending) return <Loading />;
  if (units.query.isError) return <ErrorAlert error={units.query.error} />;

  const all = methods.data?.methods ?? [];
  const rows = view === 'active' ? sort.ordered : all.filter((m) => m.archived);
  const sortable = view === 'active' && rows.length > 1;
  const counterpart = (m: PosPaymentMethodRow) =>
    m.closingLine ? m.closingLine.name : <StatusBadge status="behind" label="Bağlı değil" />;
  const actions = (m: PosPaymentMethodRow) => (
    <Stack direction="row" spacing={0.5} justifyContent={narrow ? 'flex-start' : 'flex-end'}>
      {!m.archived && (
        <Button size="small" onClick={() => setEditing(m)} aria-label={`${m.name} yöntemini düzenle`}>
          Düzenle
        </Button>
      )}
      <Button
        size="small"
        color={m.archived ? 'primary' : 'error'}
        disabled={archive.isPending}
        onClick={() => archive.mutate({ id: m.id, archived: !m.archived })}
        aria-label={m.archived ? `${m.name} yöntemini arşivden geri al` : `${m.name} yöntemini arşivle`}
      >
        {m.archived ? 'Geri al' : 'Arşivle'}
      </Button>
    </Stack>
  );

  return (
    <>
      <PageHeader
        title="Ödeme yöntemleri"
        subtitle="Satış ekranındaki ödeme düğmeleri. Her yöntem gün sonu kasa kapanışında bir kaleme sayılır; böylece satış ekranı ile kasa sayımı aynı dili konuşur."
        action={
          units.businesses.length > 0 && (
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')} disabled={!methods.data}>
              Ödeme yöntemi ekle
            </Button>
          )
        }
      />
      {units.businesses.length === 0 ? (
        <NoUnits />
      ) : (
        <>
          <Stack direction="row" spacing={1.5} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap alignItems="center">
            <BusinessPicker businesses={units.businesses} value={businessId} onChange={setBusinessId} />
            <ArchiveToggle value={view} onChange={setView} counts={{ active: all.filter((m) => !m.archived).length, archived: all.filter((m) => m.archived).length }} />
          </Stack>
          <ErrorAlert error={methods.error ?? archive.error ?? reorder.error} />
          {sortable && (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              Satış ekranındaki düğmeler bu sırayla dizilir; ilk yöntem öne çıkar. Sıralamak için tutamaçtan sürükleyin ya da tutamaca gelip Boşluk ve oklarla taşıyın.
            </Typography>
          )}
          {sortable && sort.live}
          {methods.data && methods.data.closingLines.length === 0 && (
            <Alert severity="info" sx={{ mb: 2 }}>
              Gider ve kasa ayarlarında kasa kapanış kalemi yok. Kalem tanımlayınca ödeme yöntemlerini kasa kapanışına bağlayabilirsiniz.{' '}
              <RouterLink to="/panel/finans/ayarlar">Gider ve kasa ayarları</RouterLink>
            </Alert>
          )}
          {methods.isPending ? (
            <Loading />
          ) : rows.length === 0 ? (
            <EmptyState title={view === 'archived' ? 'Arşivde ödeme yöntemi yok' : 'Açık ödeme yöntemi yok'} text={view === 'archived' ? undefined : 'Satış ekranında ödeme alabilmek için en az bir yöntem ekleyin.'} />
          ) : narrow ? (
            <Stack spacing={1} component="ul" aria-label="Ödeme yöntemleri" sx={{ listStyle: 'none', p: 0, m: 0 }}>
              {rows.map((m) => (
                <Card key={m.id} component="li" variant="outlined" {...(sortable ? sort.rowProps(m) : {})} sx={{ p: 1.5, ...draggingSx }} aria-label={m.name}>
                  <Stack direction="row" spacing={1} alignItems="center">
                    {sortable && sort.handle(m)}
                    <Typography fontWeight={600}>{m.name}</Typography>
                  </Stack>
                  <Typography variant="body2" color="text.secondary">
                    {m.kindLabel || PAYMENT_KIND_LABEL[m.kind]}
                  </Typography>
                  <Typography variant="body2" sx={{ mt: 0.5 }} component="div">
                    Kasadaki karşılık: {counterpart(m)}
                  </Typography>
                  <Box sx={{ mt: 1 }}>
                    <FlagBadges m={m} />
                  </Box>
                  {actions(m)}
                </Card>
              ))}
            </Stack>
          ) : (
            <SectionCard padding={0}>
              <TableContainer>
                <Table size="small" aria-label="Ödeme yöntemleri">
                  <TableHead>
                    <TableRow>
                      {sortable && <TableCell sx={{ width: 48 }} aria-label="Sıra" />}
                      <TableCell>Ad</TableCell>
                      <TableCell>Tür</TableCell>
                      <TableCell>Kasadaki karşılık</TableCell>
                      <TableCell>Ayarlar</TableCell>
                      <TableCell align="right">İşlemler</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {rows.map((m) => (
                      <TableRow key={m.id} {...(sortable ? sort.rowProps(m) : {})} sx={draggingSx}>
                        {sortable && <TableCell sx={{ width: 48, pr: 0 }}>{sort.handle(m)}</TableCell>}
                        <TableCell sx={{ fontWeight: 600 }}>{m.name}</TableCell>
                        <TableCell>{m.kindLabel || PAYMENT_KIND_LABEL[m.kind]}</TableCell>
                        <TableCell>{counterpart(m)}</TableCell>
                        <TableCell>
                          <FlagBadges m={m} />
                        </TableCell>
                        <TableCell align="right">{actions(m)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </SectionCard>
          )}
        </>
      )}
      {editing && methods.data && businessId && <MethodDialog businessId={businessId} data={methods.data} method={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function MethodDialog({ businessId, data, method, onClose }: { businessId: string; data: PosPaymentMethodsResponse; method: PosPaymentMethodRow | null; onClose(): void }) {
  const [kind, setKind] = useState<PaymentKind>(method?.kind ?? 'CARD');
  const [name, setName] = useState(method?.name ?? '');
  const [lineId, setLineId] = useState(method?.closingLine?.id ?? '');
  const [flags, setFlags] = useState<PaymentMethodFlags>(() =>
    method
      ? {
          terminalType: method.terminalType ?? 'NONE',
          printReceipt: !!method.printReceipt,
          openDrawer: !!method.openDrawer,
          showChangeCalculator: !!method.showChangeCalculator,
          allowCloseWithoutIntegration: method.allowCloseWithoutIntegration !== false,
          fastPayment: !!method.fastPayment,
          shortcut: method.shortcut ?? null,
        }
      : defaultFlags('CARD'),
  );
  const [flagsTouched, setFlagsTouched] = useState(false);
  const setFlag = <K extends keyof PaymentMethodFlags>(k: K, v: PaymentMethodFlags[K]) => {
    setFlagsTouched(true);
    setFlags((f) => ({ ...f, [k]: v }));
  };
  const save = useAccountMutation(
    (api, body: object) => (method ? api.patch(`/pos/payment-methods/${method.id}`, body) : api.post('/pos/payment-methods', { businessId, ...body })),
    POS_METHODS_INVALIDATE,
  );
  const line = data.closingLines.find((l) => l.id === lineId);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    // D1-10 alanları yalnız değiştiyse gider (eski sunucu ve kayıtlar etkilenmesin).
    const { fastPayment, shortcut, ...rest } = flags;
    const speed = {
      ...(!!fastPayment !== !!method?.fastPayment ? { fastPayment: !!fastPayment } : {}),
      ...((shortcut ?? null) !== (method?.shortcut ?? null) ? { shortcut: shortcut ?? null } : {}),
    };
    save.mutate({ kind, name: name.trim(), closingLineId: lineId || null, ...rest, ...speed }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth aria-labelledby="pos-method-title">
      <form onSubmit={submit} noValidate>
        <DialogTitle id="pos-method-title">{method ? 'Ödeme yöntemini düzenle' : 'Ödeme yöntemi ekle'}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              select
              label="Tür"
              value={kind}
              onChange={(e) => {
                const k = e.target.value as PaymentKind;
                setKind(k);
                // Yeni yöntemde, elle değiştirilmediyse türün önerdiği ayarlar gelir.
                if (!method && !flagsTouched) setFlags(defaultFlags(k));
              }}
            >
              {KINDS.map((k) => (
                <MenuItem key={k} value={k}>
                  {PAYMENT_KIND_LABEL[k]}
                </MenuItem>
              ))}
            </TextField>
            <TextField label="Ad" value={name} onChange={(e) => setName(e.target.value)} required autoFocus helperText="Satış ekranındaki düğmede yazar. Örn. Multinet, Sodexo, Havale." slotProps={{ htmlInput: { maxLength: 40 } }} />
            <TextField select label="Kasa kapanış kalemi" value={lineId} onChange={(e) => setLineId(e.target.value)} helperText="Gün sonu kasa kapanışında bu yöntemle alınan ödemeler hangi kaleme sayılsın.">
              <MenuItem value="">Bağlama</MenuItem>
              {data.closingLines.map((l) => (
                <MenuItem key={l.id} value={l.id}>
                  {l.name}
                </MenuItem>
              ))}
            </TextField>
            {line && !line.matchesAll && name.trim() && (
              <Alert severity="info">
                "{line.name}" kalemi yalnız belirli ödeme adlarını sayıyor. Kaydedince "{name.trim()}" adı bu kalemin eşleşen adlarına eklenir.
              </Alert>
            )}
            <TextField
              select
              label="POS ödeme tipi"
              value={flags.terminalType}
              onChange={(e) => setFlag('terminalType', e.target.value as TerminalType)}
              helperText={TERMINAL_TYPE_INFO[flags.terminalType].hint}
              slotProps={{ select: { renderValue: (v) => TERMINAL_TYPE_INFO[v as TerminalType].label } }}
            >
              {TERMINAL_TYPES.map((t) => (
                <MenuItem key={t} value={t}>
                  <ListItemText primary={TERMINAL_TYPE_INFO[t].label} secondary={TERMINAL_TYPE_INFO[t].hint} slotProps={{ secondary: { sx: { whiteSpace: 'normal' } } }} />
                </MenuItem>
              ))}
            </TextField>
            <Box role="group" aria-label="Ödeme davranışı">
              <FlagSwitch label="Fiş çıktısı" hint="Ödemeden sonra fiş yazdırılsın." checked={flags.printReceipt} onChange={(v) => setFlag('printReceipt', v)} />
              <FlagSwitch label="Çekmeceyi aç" hint="Ödemeden sonra para çekmecesi açılsın." checked={flags.openDrawer} onChange={(v) => setFlag('openDrawer', v)} />
              <FlagSwitch
                label="Para üstü hesaplayıcı"
                hint={kind === 'CASH' ? 'Satış ekranında alınan tutar sorulur ve para üstü gösterilir. Kapalıysa tam tutar tek dokunuşla alınır.' : 'Yalnız nakit türünde kullanılır.'}
                checked={flags.showChangeCalculator}
                onChange={(v) => setFlag('showChangeCalculator', v)}
              />
              <FlagSwitch
                label="Entegrasyon olmadan kapatılabilsin"
                hint="POS cihazı bağlı değilse ya da yanıt vermezse kasiyer adisyonu yine de kapatabilir. Kapalıysa cihaz onayı beklenir."
                checked={flags.allowCloseWithoutIntegration}
                onChange={(v) => setFlag('allowCloseWithoutIntegration', v)}
              />
            </Box>
            <Box role="group" aria-label="Satış ekranında hız">
              <FlagSwitch
                label="Hızlı ödeme"
                hint="Adisyon panelinde bu yöntemin düğmesi tutarın tamamını tek dokunuşla kapatır; onay penceresi açılmaz."
                checked={!!flags.fastPayment}
                onChange={(v) => setFlag('fastPayment', v)}
              />
              <TextField
                select
                fullWidth
                label="Kısayol tuşu"
                value={flags.shortcut ?? ''}
                onChange={(e) => setFlag('shortcut', e.target.value || null)}
                helperText="Satış ekranında bu tuş yöntemi seçer. Bir tuş tek yönteme verilebilir; F2 aramaya, F4 ve F6 adisyon işlemlerine ayrılmıştır."
                sx={{ mt: 1 }}
              >
                <MenuItem value="">Yok</MenuItem>
                {PAYMENT_SHORTCUTS.map((k) => {
                  const owner = data.methods.find((x) => !x.archived && x.shortcut === k && x.id !== method?.id);
                  return (
                    <MenuItem key={k} value={k} disabled={!!owner}>
                      <ListItemText primary={k} secondary={owner ? `${owner.name} yönteminde` : undefined} />
                    </MenuItem>
                  );
                })}
              </TextField>
            </Box>
            <Alert severity="info" icon={false}>
              Fiş çıktısı, çekmece ve POS cihazına gönderim, cihaz bağlantıları geldiğinde çalışmaya başlar; ayarlarınız şimdiden kaydedilir. Para üstü hesaplayıcı satış ekranında hemen geçerlidir.
            </Alert>
            <ErrorAlert error={save.error} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || !name.trim()}>
            {method ? 'Kaydet' : 'Ekle'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

const methodId = (m: PosPaymentMethodRow) => m.id;
const methodName = (m: PosPaymentMethodRow) => m.name;

function FlagSwitch({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange(v: boolean): void }) {
  const hintId = useId();
  return (
    <Box sx={{ py: 0.5 }}>
      <FormControlLabel control={<Switch checked={checked} onChange={(e) => onChange(e.target.checked)} slotProps={{ input: { 'aria-describedby': hintId } }} />} label={label} />
      <Typography id={hintId} variant="body2" color="text.secondary" sx={{ pl: 6.5, mt: -0.5 }}>
        {hint}
      </Typography>
    </Box>
  );
}
