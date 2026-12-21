/**
 * Satış ekranı ödeme yöntemleri (POS-1): tür, ad ve gün sonu kasa
 * kapanışındaki karşılığı. İlk açılışta Nakit, Kredi kartı ve Yemek kartı
 * sunucuda kendiliğinden oluşur. POS-1b: POS ödeme tipi ve davranış
 * bayrakları (fiş, çekmece, para üstü, entegrasyonsuz kapanış). POS-5:
 * yemek kartı sağlayıcısı, hızlı ödeme ve kısayol tuşu (işletmede tekil),
 * sadakat ve bahşiş izni, yeni türler (cari, sadakat, ödenmez, personel
 * puanı, mobil), Banka QR ve sürükle-bırak sıralama.
 */
import AddIcon from '@mui/icons-material/Add';
import {
  Alert,
  Autocomplete,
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
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { ArchiveToggle, type ArchiveView } from '../../../components/table/ArchiveToggle';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import type { PosPaymentMethodRow, PosPaymentMethodsResponse } from '../../../lib/pos';
import { POS_METHODS_INVALIDATE, usePosPaymentMethods } from '../../../lib/posPanel';
import { MEAL_PROVIDERS, type MethodPos5, PAY_KINDS, payKindText, type PosPayKind, providerText, shortcutOwner, SPECIAL_KIND_HINT, TERMINAL_KEYS, TERMINAL_TEXT } from '../../../lib/posPayments';
import { useAccountMutation } from '../../../lib/queries';
import { BusinessPicker, NoUnits, useNarrow, usePosBusiness } from './common';
import { draggingSx, useSortable } from './Sortable';
import { PAYMENT_SHORTCUTS } from '../../../lib/posD1a';

/** Liste satırı: POS-5 alanları eski sunucuda gelmeyebilir. */
type MethodRow = Omit<PosPaymentMethodRow, 'kind' | 'terminalType'> & MethodPos5 & { kind: string; terminalType?: string };

/** Formdaki bayraklar (POS-1b + POS-5). */
export interface MethodFlags {
  terminalType: string;
  printReceipt: boolean;
  openDrawer: boolean;
  showChangeCalculator: boolean;
  allowCloseWithoutIntegration: boolean;
  provider: string | null;
  fastPayment: boolean;
  shortcutKey: string | null;
  loyaltyAllowed: boolean;
  allowTip: boolean;
}

/** Yeni yöntemde türe göre önerilen bayraklar (sunucudaki hazır yöntemlerle aynı). */
export function defaultFlags(kind: string): MethodFlags {
  const special = kind === 'ACCOUNT' || kind === 'LOYALTY' || kind === 'UNPAID' || kind === 'STAFF_POINTS';
  return {
    terminalType: kind === 'CASH' ? 'CASH' : kind === 'CARD' ? 'CARD' : kind === 'MOBILE' ? 'MOBILE' : 'NONE',
    printReceipt: true,
    openDrawer: kind === 'CASH',
    showChangeCalculator: kind === 'CASH',
    allowCloseWithoutIntegration: true,
    provider: null,
    fastPayment: kind === 'CASH' || kind === 'CARD',
    shortcutKey: null,
    loyaltyAllowed: !special,
    allowTip: kind === 'CASH' || kind === 'CARD',
  };
}

/** Listedeki ayar rozetleri. */
function FlagBadges({ m }: { m: MethodRow }) {
  const badges: { key: string; label: string; status: 'info' | 'ontrack' | 'behind' }[] = [];
  if (m.system) badges.push({ key: 'system', label: 'Sistem', status: 'info' });
  if (m.terminalType && m.terminalType !== 'NONE') badges.push({ key: 't', label: `POS: ${TERMINAL_TEXT[m.terminalType]?.label ?? m.terminalType}`, status: 'info' });
  if (m.provider) badges.push({ key: 'pr', label: providerText(m.provider)!, status: 'info' });
  const key = m.shortcutKey ?? m.shortcut;
  if (key === 'F7') badges.push({ key: 'k', label: 'F7 ödeme ekranına ayrıldı', status: 'behind' });
  else if (key) badges.push({ key: 'k', label: m.shortcutKey ? `Kısayol ${key}` : `Tuş ${key}`, status: 'info' });
  if (m.fastPayment) badges.push({ key: 'f', label: 'Hızlı ödeme', status: 'ontrack' });
  if (m.receiptConfigured === false) badges.push({ key: 'p', label: 'Fiş: genel ayar', status: 'info' });
  else if (m.printReceipt) badges.push({ key: 'p', label: 'Fiş', status: 'ontrack' });
  if (m.openDrawer) badges.push({ key: 'd', label: 'Çekmece', status: 'ontrack' });
  if (m.showChangeCalculator) badges.push({ key: 'c', label: 'Para üstü', status: 'ontrack' });
  if (m.allowTip) badges.push({ key: 'tip', label: 'Bahşiş', status: 'ontrack' });
  if (m.loyaltyAllowed === false) badges.push({ key: 'l', label: 'Sadakatte kapalı', status: 'behind' });
  if (m.allowCloseWithoutIntegration === false) badges.push({ key: 'i', label: 'Cihaz onayı şart', status: 'behind' });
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
  const [params] = useSearchParams();
  const { units, businessId, setBusinessId } = usePosBusiness(params.get('isletme') ?? '');
  const methods = usePosPaymentMethods(businessId);
  const [view, setView] = useState<ArchiveView>('active');
  const [byName, setByName] = useState(false);
  const install = useAccountMutation((api, body: object) => api.post('/pos/payment-methods', { businessId, ...body }), POS_METHODS_INVALIDATE);
  const [editing, setEditing] = useState<MethodRow | 'new' | null>(null);
  const archive = useAccountMutation((api, v: { id: string; archived: boolean }) => api.patch(`/pos/payment-methods/${v.id}`, { archived: v.archived }), POS_METHODS_INVALIDATE);
  const reorder = useAccountMutation((api, ids: string[]) => api.put('/pos/payment-methods/order', { businessId, ids }), POS_METHODS_INVALIDATE);
  const narrow = useNarrow();
  // D1-4: yalnız açık yöntemler sıralanır.
  const all = (methods.data?.methods ?? []) as MethodRow[];
  const active = all.filter((m) => !m.archived).sort((a, b) => a.sortOrder - b.sortOrder);
  const sort = useSortable<MethodRow>({ items: active, getId: (m) => m.id, getLabel: (m) => m.name, onReorder: (ids) => reorder.mutateAsync(ids), disabled: !businessId || view !== 'active' || active.length < 2 });

  if (units.query.isPending) return <Loading />;
  if (units.query.isError) return <ErrorAlert error={units.query.error} />;

  const ordered = view === 'active' ? sort.ordered : all.filter((m) => m.archived);
  const rows = byName ? [...ordered].sort((a, b) => a.name.localeCompare(b.name, 'tr')) : ordered;
  const sortable = !byName && view === 'active' && rows.length > 1;
  const counterpart = (m: MethodRow) => (m.closingLine ? m.closingLine.name : <StatusBadge status="behind" label="Bağlı değil" />);
  const actions = (m: MethodRow) => (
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
  const kindCell = (m: MethodRow) => m.kindLabel || payKindText(m.kind);

  return (
    <>
      <PageHeader
        title="Ödeme yöntemleri"
        subtitle="Satış ekranındaki ödeme düğmeleri. Her yöntem gün sonu kasa kapanışında bir kaleme sayılır; böylece satış ekranı ile kasa sayımı aynı dili konuşur. Sıra, satış ekranındaki düğme sırasıdır."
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
          <Stack data-tour="pos-odeme-arac" direction="row" spacing={1.5} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap alignItems="center">
            <BusinessPicker businesses={units.businesses} value={businessId} onChange={setBusinessId} />
            <Button aria-pressed={byName} onClick={() => setByName(!byName)}>{byName ? 'Kasa sırasına dön' : 'Ada göre sırala'}</Button>
            <ArchiveToggle value={view} onChange={setView} counts={{ active: active.length, archived: all.filter((m) => m.archived).length }} />
          </Stack>
          <ErrorAlert error={methods.error ?? archive.error ?? reorder.error ?? install.error} />
          {methods.data && view === 'active' && <Stack data-tour="pos-odeme-hazir" direction="row" flexWrap="wrap" alignItems="center" gap={1} sx={{ mb: 1 }}>
            <Typography variant="body2">Hazır yöntemler</Typography>
            {Object.entries({ Multinet: 'MULTINET', Sodexo: 'PLUXEE', Ödenmez: null }).map(([name, provider]) => {
              const existing = all.find(m => m.name.toLocaleLowerCase('tr') === name.toLocaleLowerCase('tr'));
              const kind = provider ? 'MEAL_CARD' : 'UNPAID';
              return <Button key={name} size="small" variant="outlined" disabled={!!existing || install.isPending}
                onClick={() => install.mutate({ name, kind, ...defaultFlags(kind), provider, terminalType: provider ? 'MEAL_CARD_APP' : 'NONE' })}>
                {name} · {existing ? existing.archived ? 'Arşivde' : 'Kurulu' : 'Ekle'}
              </Button>;
            })}
          </Stack>}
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
                    {kindCell(m)}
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
                        <TableCell>{kindCell(m)}</TableCell>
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
      {editing && methods.data && businessId && <MethodDialog businessId={businessId} data={methods.data} all={all} method={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function flagsOf(m: MethodRow): MethodFlags {
  const key = m.shortcutKey ?? m.shortcut;
  return {
    terminalType: m.terminalType ?? 'NONE',
    printReceipt: m.receiptConfigured === false || !!m.printReceipt,
    openDrawer: !!m.openDrawer,
    showChangeCalculator: !!m.showChangeCalculator,
    allowCloseWithoutIntegration: m.allowCloseWithoutIntegration !== false,
    provider: m.provider ?? null,
    fastPayment: !!m.fastPayment,
    shortcutKey: key === 'F7' ? null : key ?? null,
    loyaltyAllowed: m.loyaltyAllowed !== false,
    allowTip: !!m.allowTip,
  };
}

function MethodDialog({ businessId, data, all, method, onClose }: { businessId: string; data: PosPaymentMethodsResponse; all: MethodRow[]; method: MethodRow | null; onClose(): void }) {
  const [kind, setKind] = useState<string>(method?.kind ?? 'CARD');
  const [name, setName] = useState(method?.name ?? '');
  const [lineId, setLineId] = useState(method?.closingLine?.id ?? '');
  const [flags, setFlags] = useState<MethodFlags>(() => (method ? flagsOf(method) : defaultFlags('CARD')));
  const [flagsTouched, setFlagsTouched] = useState(false);
  const setFlag = <K extends keyof MethodFlags>(k: K, v: MethodFlags[K]) => {
    setFlagsTouched(true);
    setFlags((f) => ({ ...f, [k]: v }));
  };
  const save = useAccountMutation(
    (api, body: object) => (method ? api.patch(`/pos/payment-methods/${method.id}`, body) : api.post('/pos/payment-methods', { businessId, ...body })),
    POS_METHODS_INVALIDATE,
  );
  const line = data.closingLines.find((l) => l.id === lineId);
  const keyOwner = shortcutOwner(all, flags.shortcutKey, method?.id);
  const mealish = kind === 'MEAL_CARD' || flags.terminalType === 'MEAL_CARD_APP';
  const special = SPECIAL_KIND_HINT[kind as PosPayKind];
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (keyOwner || !name.trim()) return;
    const changed = flags.shortcutKey !== (method?.shortcutKey ?? method?.shortcut ?? null);
    const { printReceipt, ...otherFlags } = flags;
    const initialPrint = method ? flagsOf(method).printReceipt : true;
    save.mutate({
      kind, name: name.trim(), closingLineId: lineId || null, ...otherFlags,
      ...(printReceipt !== initialPrint ? { printReceipt } : {}),
      ...(changed ? { shortcut: flags.shortcutKey } : {}),
      provider: mealish ? flags.provider?.trim() || null : null,
    }, { onSuccess: onClose });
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
              disabled={method?.system}
              value={kind}
              onChange={(e) => {
                const k = e.target.value;
                setKind(k);
                // Yeni yöntemde, elle değiştirilmediyse türün önerdiği ayarlar gelir.
                if (!method && !flagsTouched) setFlags(defaultFlags(k));
              }}
            >
              {PAY_KINDS.map((k) => (
                <MenuItem key={k} value={k}>
                  {payKindText(k)}
                </MenuItem>
              ))}
            </TextField>
            {special && (
              <Alert severity="info" icon={false}>
                {special}
              </Alert>
            )}
            <TextField label="Ad" disabled={method?.system} error={!name.trim()} value={name} onChange={(e) => setName(e.target.value)} required autoFocus helperText={!name.trim() ? 'Ad zorunludur.' : method?.system ? 'Sistem yönteminin adı değiştirilemez.' : 'Satış ekranındaki düğmede yazar. Örn. Multinet, Sodexo, Havale.'} slotProps={{ htmlInput: { maxLength: 40 } }} />
            {mealish && (
              <Autocomplete
                freeSolo
                options={MEAL_PROVIDERS.map((p) => p.key)}
                getOptionLabel={(o) => providerText(o) ?? o}
                value={flags.provider ?? ''}
                onChange={(_, v) => setFlag('provider', v || null)}
                onInputChange={(_, v, reason) => {
                  if (reason === 'input') setFlag('provider', v || null);
                }}
                renderInput={(params) => <TextField {...params} label="Yemek kartı sağlayıcısı" helperText="Listede yoksa adını yazın. Raporlarda ve kasa kapanışında sağlayıcıya göre ayrılır." slotProps={{ htmlInput: { ...params.inputProps, maxLength: 40 } }} />}
              />
            )}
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
              onChange={(e) => setFlag('terminalType', e.target.value)}
              helperText={TERMINAL_TEXT[flags.terminalType]?.hint}
              slotProps={{ select: { renderValue: (v) => TERMINAL_TEXT[v as string]?.label ?? String(v) } }}
            >
              {TERMINAL_KEYS.map((t) => (
                <MenuItem key={t} value={t}>
                  <ListItemText primary={TERMINAL_TEXT[t].label} secondary={TERMINAL_TEXT[t].hint} slotProps={{ secondary: { sx: { whiteSpace: 'normal' } } }} />
                </MenuItem>
              ))}
            </TextField>
            <Box role="group" aria-label="Ödeme davranışı">
              <FlagSwitch label="Fiş çıktısı" hint="Yazdırma ayarlarında kapanış baskısı açıksa fiş basılır. Birden fazla yöntemle ödemede en az birinin açık olması yeterlidir. Kısmi ödemeler ayrı fiş üretmez." checked={flags.printReceipt} onChange={(v) => setFlag('printReceipt', v)} />
              <FlagSwitch label="Çekmeceyi aç" hint="Ödemeden sonra para çekmecesi açılsın." checked={flags.openDrawer} onChange={(v) => setFlag('openDrawer', v)} />
              <FlagSwitch
                label="Para üstü hesaplayıcı"
                hint={kind === 'CASH' ? 'Satış ekranında alınan tutar sorulur ve para üstü gösterilir. Kapalıysa tam tutar tek dokunuşla alınır.' : 'Yalnız nakit türünde kullanılır.'}
                checked={flags.showChangeCalculator}
                onChange={(v) => setFlag('showChangeCalculator', v)}
              />
              <FlagSwitch
                label="Entegrasyon olmadan kapatılabilsin"
                hint="Bağlı cihaz yoksa ayrı cihazda onaylanan ödeme elle kaydedilebilir. Bağlı cihazın cevabı belirsizse ödeme beklemede kalır."
                checked={flags.allowCloseWithoutIntegration}
                onChange={(v) => setFlag('allowCloseWithoutIntegration', v)}
              />
              <FlagSwitch label="Bahşiş alınabilir" hint="Bu yöntemle ödemede bahşiş eklenebilir (satış ekranı ayarlarında bahşiş açıksa)." checked={flags.allowTip} onChange={(v) => setFlag('allowTip', v)} />
              <FlagSwitch label="Sadakatli adisyonda kullanılabilir" hint="Kapalıysa sadakat üyesi bağlı adisyonda bu yöntem seçilemez (ör. indirimli yemek kartları)." checked={flags.loyaltyAllowed} onChange={(v) => setFlag('loyaltyAllowed', v)} />
            </Box>
            <Box role="group" aria-label="Satış ekranında hız">
              <FlagSwitch
                label="Hızlı ödeme"
                hint="Adisyon panelinde kalanın tamamını alır. Ödeme onayı ve nakit hesaplayıcı ayarları geçerlidir."
                checked={!!flags.fastPayment}
                onChange={(v) => setFlag('fastPayment', v)}
              />
              {(method?.shortcutKey ?? method?.shortcut) === 'F7' && !flags.shortcutKey && (
                <Alert severity="warning">F7 artık ödeme ekranını açıyor. Yeni bir tuş seçmezseniz kaydederken eski kısayol kaldırılacak.</Alert>
              )}
              <TextField
                select
                fullWidth
                label="Kısayol tuşu"
                value={flags.shortcutKey ?? ''}
                onChange={(e) => setFlag('shortcutKey', e.target.value || null)}
                error={!!keyOwner}
                helperText={keyOwner ? `${flags.shortcutKey} tuşu "${keyOwner}" yönteminde kullanılıyor. Başka bir tuş seçin.` : 'Her tuş tek yönteme verilir. F2 aramaya, F4 ve F6 adisyon işlemlerine, F7 ödeme ekranına ayrılmıştır.'}
                sx={{ mt: 1 }}
              >
                <MenuItem value="">Yok</MenuItem>
                {PAYMENT_SHORTCUTS.map((k) => {
                  const owner = shortcutOwner(all, k, method?.id);
                  return (
                    <MenuItem key={k} value={k} disabled={!!owner}>
                      <ListItemText primary={k} secondary={owner ? `${owner} yönteminde` : undefined} />
                    </MenuItem>
                  );
                })}
              </TextField>
            </Box>
            <Alert severity="info" icon={false}>
              Fiş için yazıcı ve kapanış kuralı, çekmece için bağlı bir cihaz gerekir. Para üstü hesaplayıcı, hızlı ödeme, kısayol ve bahşiş satış ekranında geçerlidir.
            </Alert>
            <ErrorAlert error={save.error} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || !name.trim() || !!keyOwner}>
            {method ? 'Kaydet' : 'Ekle'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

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
