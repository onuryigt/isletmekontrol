/**
 * Gider ve kasa ayarları: şubelerin kapanış ayarları (zorunluluk,
 * hatırlatma saati, kabul edilen fark, gün sonu e-postası), kasa
 * kapanışındaki ödeme kalemleri ve gider kategorileri. Kalem ve kategoriler
 * silinmez, arşivlenir: geçmiş kayıtlar bozulmaz.
 */
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Stack,
  Switch,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { useState } from 'react';

import { ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { SectionCard } from '../../../components/ui';
import {
  type FinanceBranchSetting,
  type FinanceCategory,
  type FinancePaymentLine,
  kurusOf,
  type LineKind,
  tlInput,
  useFinanceBranches,
  useFinanceCategories,
  useFinanceMeta,
  useFinancePaymentLines,
} from '../../../lib/finance';
import { useAccountMutation } from '../../../lib/queries';
import { MoneyField } from './common';

const SETTINGS_INVALIDATE = ['finance-branch-settings', 'finance-categories', 'finance-payment-lines', 'finance-closings', 'finance-closing-form', 'finance-expenses'];

function BranchCard({ s }: { s: FinanceBranchSetting }) {
  const [closingRequired, setClosingRequired] = useState(s.closingRequired);
  const [dailyEmailEnabled, setDailyEmailEnabled] = useState(s.dailyEmailEnabled);
  const [reminderHour, setReminderHour] = useState(String(s.reminderHour));
  const [staleAfterHours, setStaleAfterHours] = useState(String(s.staleAfterHours));
  const [tolerance, setTolerance] = useState(tlInput(s.closingTolerance));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const save = useAccountMutation((api, body: Record<string, unknown>) => api.put(`/finance/branch-settings/${s.branchId}`, body), SETTINGS_INVALIDATE);
  const submit = () => {
    const hour = Number(reminderHour);
    const stale = Number(staleAfterHours);
    const tol = kurusOf(tolerance);
    setSaved(false);
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) return setError('Hatırlatma saati 0 ile 23 arasında olmalı.');
    if (!Number.isInteger(stale) || stale < 1 || stale > 168) return setError('Veri tazeliği süresi 1 ile 168 saat arasında olmalı.');
    if (tol === null) return setError('Kabul edilen fark geçerli bir tutar olmalı.');
    setError(null);
    save.mutate({ closingRequired, dailyEmailEnabled, reminderHour: hour, staleAfterHours: stale, closingTolerance: tol }, { onSuccess: () => setSaved(true) });
  };
  return (
    <SectionCard title={s.branchName} subtitle={s.businessName} padding={2}>
      <Stack spacing={2}>
        <FormControlLabel
          control={<Switch checked={closingRequired} onChange={(e) => setClosingRequired(e.target.checked)} disabled={!s.canManage} />}
          label="Her gün kasa kapanışı beklenir (girilmeyen gün eksik sayılır ve hatırlatılır)"
        />
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          <TextField
            size="small"
            label="Hatırlatma saati"
            value={reminderHour}
            onChange={(e) => setReminderHour(e.target.value)}
            disabled={!s.canManage}
            fullWidth
            helperText="Ertesi gün bu saatte, dünün kapanışı girilmediyse bildirim gider (0–23)."
            slotProps={{ htmlInput: { inputMode: 'numeric' } }}
          />
          <TextField
            size="small"
            label="Satış verisi kaç saat eskiyse uyarılsın"
            value={staleAfterHours}
            onChange={(e) => setStaleAfterHours(e.target.value)}
            disabled={!s.canManage}
            fullWidth
            helperText="Kasa bağlantısından bu süredir veri gelmediyse kapanışta uyarı çıkar."
            slotProps={{ htmlInput: { inputMode: 'numeric' } }}
          />
          <MoneyField label="Kabul edilen kasa farkı" value={tolerance} onChange={setTolerance} disabled={!s.canManage} fullWidth helperText="Bu tutara kadar fark sorun sayılmaz." />
        </Stack>
        <FormControlLabel
          control={<Switch checked={dailyEmailEnabled} onChange={(e) => setDailyEmailEnabled(e.target.checked)} disabled={!s.canManage} />}
          label="Kapanış gönderilince gün sonu özetini e-postayla gönder (finans görüntüleme yetkisi olan, e-postası doğrulanmış kişilere)"
        />
        {error && <Alert severity="error">{error}</Alert>}
        {saved && <Alert severity="success">Ayarlar kaydedildi.</Alert>}
        <ErrorAlert error={save.error} />
        {s.canManage && (
          <Box>
            <Button variant="contained" onClick={submit} disabled={save.isPending} aria-label={`${s.branchName} ayarlarını kaydet`}>
              Kaydet
            </Button>
          </Box>
        )}
      </Stack>
    </SectionCard>
  );
}

function NameDialog(props: { title: string; initial: string; label: string; extra?: { label: string; initial: string; helper: string }; busy: boolean; error: unknown; onSave(name: string, extra: string): void; onClose(): void }) {
  const [name, setName] = useState(props.initial);
  const [extra, setExtra] = useState(props.extra?.initial ?? '');
  return (
    <Dialog open onClose={props.onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{props.title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField size="small" label={props.label} value={name} onChange={(e) => setName(e.target.value)} fullWidth autoFocus slotProps={{ htmlInput: { maxLength: 60 } }} />
          {props.extra && <TextField size="small" label={props.extra.label} value={extra} onChange={(e) => setExtra(e.target.value)} fullWidth helperText={props.extra.helper} />}
          <ErrorAlert error={props.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose}>Vazgeç</Button>
        <Button variant="contained" disabled={!name.trim() || props.busy} onClick={() => props.onSave(name.trim(), extra)}>
          Kaydet
        </Button>
      </DialogActions>
    </Dialog>
  );
}

const splitLabels = (text: string) =>
  text
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

function ItemRow({ name, detail, archived, canManage, onEdit, onToggle, busy }: { name: string; detail?: string; archived: boolean; canManage: boolean; onEdit(): void; onToggle?: () => void; busy: boolean }) {
  return (
    <Stack direction="row" alignItems="center" spacing={1} sx={{ py: 0.75 }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography color={archived ? 'text.secondary' : undefined}>
          {name}
          {archived ? ' (arşivli)' : ''}
        </Typography>
        {detail && (
          <Typography variant="body2" color="text.secondary">
            {detail}
          </Typography>
        )}
      </Box>
      {canManage && !archived && (
        <Button size="small" onClick={onEdit} aria-label={`${name}: düzenle`}>
          Düzenle
        </Button>
      )}
      {canManage && onToggle && (
        <Button size="small" onClick={onToggle} disabled={busy} aria-label={`${name}: ${archived ? 'geri al' : 'arşivle'}`}>
          {archived ? 'Geri al' : 'Arşivle'}
        </Button>
      )}
    </Stack>
  );
}

function Categories({ businessId }: { businessId: string }) {
  const list = useFinanceCategories(businessId, true);
  const [editing, setEditing] = useState<FinanceCategory | 'new' | null>(null);
  const save = useAccountMutation(
    (api, v: { id?: string; name: string }) => (v.id ? api.patch(`/finance/categories/${v.id}`, { name: v.name }) : api.post('/finance/categories', { businessId, name: v.name })),
    SETTINGS_INVALIDATE,
  );
  const toggle = useAccountMutation((api, c: FinanceCategory) => api.post(`/finance/categories/${c.id}/${c.archivedAt ? 'restore' : 'archive'}`), SETTINGS_INVALIDATE);
  const data = list.data;
  return (
    <SectionCard
      title="Gider kategorileri"
      subtitle="Arşivlenen kategori yeni giderde seçilemez; eski giderlerde görünmeye devam eder."
      action={
        data?.canManage && (
          <Button size="small" variant="outlined" onClick={() => setEditing('new')}>
            Kategori ekle
          </Button>
        )
      }
    >
      {list.isPending && <Loading rows={2} />}
      <ErrorAlert error={list.error ?? toggle.error} />
      {data?.items.map((c) => (
        <ItemRow key={c.id} name={c.name} archived={!!c.archivedAt} canManage={data.canManage} busy={toggle.isPending} onEdit={() => setEditing(c)} onToggle={() => toggle.mutate(c)} />
      ))}
      {data && !data.canManage && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          Kategorileri, işletmenin tamamında gider yönetme yetkisi olanlar değiştirebilir.
        </Typography>
      )}
      {editing && (
        <NameDialog
          title={editing === 'new' ? 'Kategori ekle' : 'Kategoriyi yeniden adlandır'}
          label="Kategori adı"
          initial={editing === 'new' ? '' : editing.name}
          busy={save.isPending}
          error={save.error}
          onClose={() => {
            save.reset();
            setEditing(null);
          }}
          onSave={(name) => save.mutate({ id: editing === 'new' ? undefined : editing.id, name }, { onSuccess: () => setEditing(null) })}
        />
      )}
    </SectionCard>
  );
}

function PaymentLines({ businessId }: { businessId: string }) {
  const meta = useFinanceMeta();
  const list = useFinancePaymentLines(businessId, true);
  const [editing, setEditing] = useState<FinancePaymentLine | 'new' | null>(null);
  const [kind, setKind] = useState<LineKind>('CARD');
  const save = useAccountMutation(
    (api, v: { id?: string; name: string; labelMatch: string[] }) =>
      v.id ? api.patch(`/finance/payment-lines/${v.id}`, { name: v.name, labelMatch: v.labelMatch }) : api.post('/finance/payment-lines', { businessId, name: v.name, kind, labelMatch: v.labelMatch }),
    SETTINGS_INVALIDATE,
  );
  const toggle = useAccountMutation((api, l: FinancePaymentLine) => api.post(`/finance/payment-lines/${l.id}/${l.archivedAt ? 'restore' : 'archive'}`), SETTINGS_INVALIDATE);
  const data = list.data;
  return (
    <SectionCard
      title="Kasa kapanışındaki ödeme kalemleri"
      subtitle="Kapanış formunda beyan edilen satırlar. Kasadan gelen ödeme adları kalemle eşleşirse sistem tutarı o kaleme yazılır."
      action={
        data?.canManage && (
          <Stack direction="row" spacing={1}>
            <TextField select size="small" label="Tür" value={kind} onChange={(e) => setKind(e.target.value as LineKind)} sx={{ minWidth: 150 }}>
              {(meta.data?.lineKinds ?? []).filter((k) => k.key !== 'CASH').map((k) => (
                <MenuItem key={k.key} value={k.key}>
                  {k.label}
                </MenuItem>
              ))}
            </TextField>
            <Button size="small" variant="outlined" onClick={() => setEditing('new')}>
              Kalem ekle
            </Button>
          </Stack>
        )
      }
    >
      {list.isPending && <Loading rows={2} />}
      <ErrorAlert error={list.error ?? toggle.error} />
      {data?.items.map((l) => (
        <ItemRow
          key={l.id}
          name={l.name}
          detail={[l.kindLabel, l.labelMatch.length ? `Kasadaki adlar: ${l.labelMatch.join(', ')}` : null].filter(Boolean).join(' · ')}
          archived={!!l.archivedAt}
          canManage={data.canManage}
          busy={toggle.isPending}
          onEdit={() => setEditing(l)}
          onToggle={l.kind === 'CASH' ? undefined : () => toggle.mutate(l)}
        />
      ))}
      {data && !data.canManage && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          Ödeme kalemlerini, işletmenin tamamında gider yönetme yetkisi olanlar değiştirebilir.
        </Typography>
      )}
      {editing && (
        <NameDialog
          title={editing === 'new' ? 'Ödeme kalemi ekle' : 'Ödeme kalemini düzenle'}
          label="Kalem adı"
          initial={editing === 'new' ? '' : editing.name}
          extra={{
            label: 'Kasadaki ödeme adları',
            initial: editing === 'new' ? '' : editing.labelMatch.join(', '),
            helper: 'Virgülle ayırın (ör. Getir, Yemeksepeti). Kasadan bu adlarla gelen ödemeler bu kaleme yazılır.',
          }}
          busy={save.isPending}
          error={save.error}
          onClose={() => {
            save.reset();
            setEditing(null);
          }}
          onSave={(name, extra) => save.mutate({ id: editing === 'new' ? undefined : editing.id, name, labelMatch: splitLabels(extra) }, { onSuccess: () => setEditing(null) })}
        />
      )}
    </SectionCard>
  );
}

export function FinanceSettingsPage() {
  const settings = useFinanceBranches();
  const [tab, setTab] = useState<'branches' | 'lists'>('branches');
  const items = settings.data?.items ?? [];
  const businesses = [...new Map(items.map((b) => [b.businessId, b.businessName])).entries()];
  const [businessId, setBusinessId] = useState('');
  const business = businesses.some(([id]) => id === businessId) ? businessId : (businesses[0]?.[0] ?? '');
  return (
    <>
      <PageHeader title="Gider ve kasa ayarları" subtitle="Şubelerin kapanış ayarları, ödeme kalemleri ve gider kategorileri." />
      <Tabs value={tab} onChange={(_, v: 'branches' | 'lists') => setTab(v)} sx={{ mb: 2 }} aria-label="Ayar grubu">
        <Tab value="branches" label="Şube ayarları" />
        <Tab value="lists" label="Kalemler ve kategoriler" />
      </Tabs>
      {settings.isPending && <Loading />}
      <ErrorAlert error={settings.error} />
      {tab === 'branches' && (
        <Stack spacing={2}>
          {items.map((s) => (
            <BranchCard key={s.branchId} s={s} />
          ))}
        </Stack>
      )}
      {tab === 'lists' && business && (
        <Stack spacing={2}>
          {businesses.length > 1 && (
            <TextField select size="small" label="İşletme" value={business} onChange={(e) => setBusinessId(e.target.value)} sx={{ maxWidth: 320 }}>
              {businesses.map(([id, name]) => (
                <MenuItem key={id} value={id}>
                  {name}
                </MenuItem>
              ))}
            </TextField>
          )}
          <PaymentLines key={`kalem-${business}`} businessId={business} />
          <Categories key={`kategori-${business}`} businessId={business} />
        </Stack>
      )}
    </>
  );
}
