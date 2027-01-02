/**
 * Gider ve kasa ayarları: şubelerin kapanış ayarları (zorunluluk,
 * hatırlatma saati, kabul edilen fark, gün sonu e-postası), kasa
 * kapanışındaki ödeme kalemleri ve gider kategorileri. Kalem ve kategoriler
 * silinmez, arşivlenir: geçmiş kayıtlar bozulmaz. Sekme, işletme ve arşiv
 * görünümü adres çubuğunda durur (57. aşama): ?sekme=kalemler&arsiv=1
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
import { useSearchParams } from 'react-router-dom';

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
import { t as translate } from '../../../i18n';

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
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) return setError(translate('Hatırlatma saati 0 ile 23 arasında olmalı.'));
    if (!Number.isInteger(stale) || stale < 1 || stale > 168) return setError(translate('Veri tazeliği süresi 1 ile 168 saat arasında olmalı.'));
    if (tol === null) return setError(translate('Kabul edilen fark geçerli bir tutar olmalı.'));
    setError(null);
    save.mutate({ closingRequired, dailyEmailEnabled, reminderHour: hour, staleAfterHours: stale, closingTolerance: tol }, { onSuccess: () => setSaved(true) });
  };
  return (
    <SectionCard title={s.branchName} subtitle={s.businessName} padding={2}>
      <Stack spacing={2}>
        <FormControlLabel
          control={<Switch checked={closingRequired} onChange={(e) => setClosingRequired(e.target.checked)} disabled={!s.canManage} />}
          label={translate('Her gün kasa kapanışı beklenir (girilmeyen gün eksik sayılır ve hatırlatılır)')}
        />
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          <TextField
            size="small"
            label={translate('Hatırlatma saati')}
            value={reminderHour}
            onChange={(e) => setReminderHour(e.target.value)}
            disabled={!s.canManage}
            fullWidth
            helperText={translate('Ertesi gün bu saatte, dünün kapanışı girilmediyse bildirim gider (0–23).')}
            slotProps={{ htmlInput: { inputMode: 'numeric' } }}
          />
          <TextField
            size="small"
            label={translate('Satış verisi kaç saat eskiyse uyarılsın')}
            value={staleAfterHours}
            onChange={(e) => setStaleAfterHours(e.target.value)}
            disabled={!s.canManage}
            fullWidth
            helperText={translate('Kasa bağlantısından bu süredir veri gelmediyse kapanışta uyarı çıkar.')}
            slotProps={{ htmlInput: { inputMode: 'numeric' } }}
          />
          <MoneyField label={translate('Kabul edilen kasa farkı')} value={tolerance} onChange={setTolerance} disabled={!s.canManage} fullWidth helperText={translate('Bu tutara kadar fark sorun sayılmaz.')} />
        </Stack>
        <FormControlLabel
          control={<Switch checked={dailyEmailEnabled} onChange={(e) => setDailyEmailEnabled(e.target.checked)} disabled={!s.canManage} />}
          label={translate('Kapanış gönderilince gün sonu özetini e-postayla gönder (finans görüntüleme yetkisi olan, e-postası doğrulanmış kişilere)')}
        />
        {error && <Alert severity="error">{error}</Alert>}
        {saved && <Alert severity="success">{translate('Ayarlar kaydedildi.')}</Alert>}
        <ErrorAlert error={save.error} />
        {s.canManage && (
          <Box>
            <Button variant="contained" onClick={submit} disabled={save.isPending} aria-label={translate('{branchName} ayarlarını kaydet', { branchName: s.branchName })}>
              {translate('Kaydet')}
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
    <Dialog open onClose={props.busy ? undefined : props.onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{props.title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField size="small" label={props.label} value={name} onChange={(e) => setName(e.target.value)} fullWidth autoFocus slotProps={{ htmlInput: { maxLength: 60 } }} />
          {props.extra && <TextField size="small" label={props.extra.label} value={extra} onChange={(e) => setExtra(e.target.value)} fullWidth helperText={props.extra.helper} />}
          <ErrorAlert error={props.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose} disabled={props.busy}>{translate('Vazgeç')}</Button>
        <Button variant="contained" disabled={!name.trim() || props.busy} onClick={() => props.onSave(name.trim(), extra)}>
          {translate('Kaydet')}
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
          {archived ? translate(' (arşivli)') : ''}
        </Typography>
        {detail && (
          <Typography variant="body2" color="text.secondary">
            {detail}
          </Typography>
        )}
      </Box>
      {canManage && !archived && (
        <Button size="small" onClick={onEdit} aria-label={translate('{name}: düzenle', { name })}>
          {translate('Düzenle')}
        </Button>
      )}
      {canManage && onToggle && (
        <Button size="small" onClick={onToggle} disabled={busy} aria-label={`${name}: ${archived ? translate('geri al|arşiv') : translate('arşivle')}`}>
          {archived ? translate('Geri al|arşiv') : translate('Arşivle')}
        </Button>
      )}
    </Stack>
  );
}

/** Arşivlenen kaydı hemen geri almak için kısa uyarı. */
function UndoArchive({ name, busy, onUndo, onClose }: { name: string; busy: boolean; onUndo(): void; onClose(): void }) {
  return (
    <Alert
      severity="success"
      onClose={onClose}
      action={
        <Button color="inherit" size="small" onClick={onUndo} disabled={busy}>
          {translate('Geri al')}
        </Button>
      }
      sx={{ mb: 1 }}
    >
      {translate('{ad} arşivlendi.', { ad: name })}
    </Alert>
  );
}

/** Kullanımdaki kayıt yokken ya da arşiv boşken tek satırlık bilgi. */
function EmptyLine({ archive, count }: { archive: boolean; count: number }) {
  return (
    <Typography color="text.secondary" sx={{ py: 1 }}>
      {archive ? translate('Arşivde kayıt yok.') : count ? translate('Kullanımda kayıt yok; hepsi arşivde.') : translate('Henüz kayıt yok.')}
    </Typography>
  );
}

function Categories({ businessId, archive }: { businessId: string; archive: boolean }) {
  const list = useFinanceCategories(businessId, true);
  const [undo, setUndo] = useState<FinanceCategory | null>(null);
  const [editing, setEditing] = useState<FinanceCategory | 'new' | null>(null);
  const save = useAccountMutation(
    (api, v: { id?: string; name: string }) => (v.id ? api.patch(`/finance/categories/${v.id}`, { name: v.name }) : api.post('/finance/categories', { businessId, name: v.name })),
    SETTINGS_INVALIDATE,
  );
  const toggle = useAccountMutation((api, c: FinanceCategory) => api.post(`/finance/categories/${c.id}/${c.archivedAt ? 'restore' : 'archive'}`), SETTINGS_INVALIDATE);
  const data = list.data;
  const rows = (data?.items ?? []).filter((c) => !!c.archivedAt === archive);
  const flip = (c: FinanceCategory) => toggle.mutate(c, { onSuccess: () => setUndo(c.archivedAt ? null : c) });
  return (
    <SectionCard
      title={translate('Gider kategorileri')}
      subtitle={translate('Arşivlenen kategori yeni giderde seçilemez; eski giderlerde görünmeye devam eder.')}
      action={
        data?.canManage &&
        !archive && (
          <Button size="small" variant="outlined" onClick={() => setEditing('new')}>
            {translate('Kategori ekle')}
          </Button>
        )
      }
    >
      {list.isPending && <Loading rows={2} />}
      <ErrorAlert error={list.error ?? toggle.error} />
      {undo && !archive && <UndoArchive name={undo.name} busy={toggle.isPending} onClose={() => setUndo(null)} onUndo={() => toggle.mutate({ ...undo, archivedAt: new Date().toISOString() }, { onSuccess: () => setUndo(null) })} />}
      {data && rows.length === 0 && <EmptyLine archive={archive} count={data.items.length} />}
      {data &&
        rows.map((c) => <ItemRow key={c.id} name={c.name} archived={!!c.archivedAt} canManage={data.canManage} busy={toggle.isPending} onEdit={() => setEditing(c)} onToggle={() => flip(c)} />)}
      {data && !data.canManage && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {translate('Kategorileri, işletmenin tamamında gider yönetme yetkisi olanlar değiştirebilir.')}
        </Typography>
      )}
      {editing && (
        <NameDialog
          title={editing === 'new' ? translate('Kategori ekle') : translate('Kategoriyi yeniden adlandır')}
          label={translate('Kategori adı')}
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

function PaymentLines({ businessId, archive }: { businessId: string; archive: boolean }) {
  const meta = useFinanceMeta();
  const list = useFinancePaymentLines(businessId, true);
  const [undo, setUndo] = useState<FinancePaymentLine | null>(null);
  const [editing, setEditing] = useState<FinancePaymentLine | 'new' | null>(null);
  const [kind, setKind] = useState<LineKind>('CARD');
  const save = useAccountMutation(
    (api, v: { id?: string; name: string; labelMatch: string[] }) =>
      v.id ? api.patch(`/finance/payment-lines/${v.id}`, { name: v.name, labelMatch: v.labelMatch }) : api.post('/finance/payment-lines', { businessId, name: v.name, kind, labelMatch: v.labelMatch }),
    SETTINGS_INVALIDATE,
  );
  const toggle = useAccountMutation((api, l: FinancePaymentLine) => api.post(`/finance/payment-lines/${l.id}/${l.archivedAt ? 'restore' : 'archive'}`), SETTINGS_INVALIDATE);
  const data = list.data;
  const rows = (data?.items ?? []).filter((l) => !!l.archivedAt === archive);
  const flip = (l: FinancePaymentLine) => toggle.mutate(l, { onSuccess: () => setUndo(l.archivedAt ? null : l) });
  return (
    <SectionCard
      title={translate('Kasa kapanışındaki ödeme kalemleri')}
      subtitle={translate('Kapanış formunda beyan edilen satırlar. Kasadan gelen ödeme adları kalemle eşleşirse sistem tutarı o kaleme yazılır.')}
      action={
        data?.canManage &&
        !archive && (
          <Stack direction="row" spacing={1}>
            <TextField select size="small" label={translate('Tür')} value={kind} onChange={(e) => setKind(e.target.value as LineKind)} sx={{ minWidth: 150 }}>
              {(meta.data?.lineKinds ?? []).filter((k) => k.key !== 'CASH').map((k) => (
                <MenuItem key={k.key} value={k.key}>
                  {k.label}
                </MenuItem>
              ))}
            </TextField>
            <Button size="small" variant="outlined" onClick={() => setEditing('new')}>
              {translate('Kalem ekle')}
            </Button>
          </Stack>
        )
      }
    >
      {list.isPending && <Loading rows={2} />}
      <ErrorAlert error={list.error ?? toggle.error} />
      {undo && !archive && <UndoArchive name={undo.name} busy={toggle.isPending} onClose={() => setUndo(null)} onUndo={() => toggle.mutate({ ...undo, archivedAt: new Date().toISOString() }, { onSuccess: () => setUndo(null) })} />}
      {data && rows.length === 0 && <EmptyLine archive={archive} count={data.items.length} />}
      {rows.map((l) => (
        <ItemRow
          key={l.id}
          name={l.name}
          detail={[l.kindLabel, l.labelMatch.length ? translate('Kasadaki adlar: {liste}', { liste: l.labelMatch.join(', ') }) : null].filter(Boolean).join(' · ')}
          archived={!!l.archivedAt}
          canManage={!!data?.canManage}
          busy={toggle.isPending}
          onEdit={() => setEditing(l)}
          onToggle={l.kind === 'CASH' ? undefined : () => flip(l)}
        />
      ))}
      {data && !data.canManage && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {translate('Ödeme kalemlerini, işletmenin tamamında gider yönetme yetkisi olanlar değiştirebilir.')}
        </Typography>
      )}
      {editing && (
        <NameDialog
          title={editing === 'new' ? translate('Ödeme kalemi ekle') : translate('Ödeme kalemini düzenle')}
          label={translate('Kalem adı')}
          initial={editing === 'new' ? '' : editing.name}
          extra={{
            label: translate('Kasadaki ödeme adları'),
            initial: editing === 'new' ? '' : editing.labelMatch.join(', '),
            helper: translate('Virgülle ayırın (ör. Getir, Yemeksepeti). Kasadan bu adlarla gelen ödemeler bu kaleme yazılır.'),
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

type SettingsTab = 'branches' | 'lists';

export function FinanceSettingsPage() {
  const settings = useFinanceBranches();
  const [search, setSearch] = useSearchParams();
  const tab: SettingsTab = search.get('sekme') === 'kalemler' ? 'lists' : 'branches';
  const archive = tab === 'lists' && search.get('arsiv') === '1';
  const items = settings.data?.items ?? [];
  const businesses = [...new Map(items.map((b) => [b.businessId, b.businessName])).entries()];
  const businessId = search.get('isletme') ?? '';
  const business = businesses.some(([id]) => id === businessId) ? businessId : (businesses[0]?.[0] ?? '');
  const categories = useFinanceCategories(business, true, tab === 'lists');
  const lines = useFinancePaymentLines(business, true, tab === 'lists');
  const archivedCount = (categories.data?.items ?? []).filter((c) => c.archivedAt).length + (lines.data?.items ?? []).filter((l) => l.archivedAt).length;
  const activeCount = (categories.data?.items.length ?? 0) + (lines.data?.items.length ?? 0) - archivedCount;
  const put = (patch: Record<string, string | null>) =>
    setSearch(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(patch)) {
          if (v) next.set(k, v);
          else next.delete(k);
        }
        return next;
      },
      { replace: true },
    );
  return (
    <>
      <PageHeader title={translate('Gider ve kasa ayarları')} subtitle={translate('Şubelerin kapanış ayarları, ödeme kalemleri ve gider kategorileri.')} />
      <Tabs value={tab} onChange={(_, v: SettingsTab) => put({ sekme: v === 'lists' ? 'kalemler' : null, arsiv: null })} sx={{ mb: 2 }} aria-label={translate('Ayar grubu')}>
        <Tab value="branches" label={translate('Şube ayarları')} />
        <Tab value="lists" label={translate('Kalemler ve kategoriler')} />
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
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }}>
            {businesses.length > 1 && (
              <TextField select size="small" label={translate('İşletme')} value={business} onChange={(e) => put({ isletme: e.target.value })} sx={{ minWidth: 240, maxWidth: 320 }}>
                {businesses.map(([id, name]) => (
                  <MenuItem key={id} value={id}>
                    {name}
                  </MenuItem>
                ))}
              </TextField>
            )}
            <Tabs value={archive ? 'archive' : 'active'} onChange={(_, v: string) => put({ arsiv: v === 'archive' ? '1' : null })} aria-label={translate('Kayıt görünümü')}>
              <Tab value="active" label={categories.data && lines.data ? translate('Kullanımda ({activeCount})', { activeCount }) : translate('Kullanımda')} />
              <Tab value="archive" label={categories.data && lines.data ? translate('Arşiv ({archivedCount})', { archivedCount }) : translate('Arşiv')} />
            </Tabs>
          </Stack>
          {archive && (
            <Typography variant="body2" color="text.secondary">
              {translate('Arşivdeki kalem ve kategoriler yeni kayıtlarda seçilemez; eski kayıtlarda görünmeye devam eder. Geri alınca yeniden seçilebilir.')}
            </Typography>
          )}
          <PaymentLines key={`kalem-${business}`} businessId={business} archive={archive} />
          <Categories key={`kategori-${business}`} businessId={business} archive={archive} />
        </Stack>
      )}
    </>
  );
}
