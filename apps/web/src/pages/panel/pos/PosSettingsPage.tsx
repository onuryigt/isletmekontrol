/**
 * Satış ekranı ayarları ve terminal profilleri (POS-3). Ayarlar katmanlıdır:
 * varsayılan → işletme → profil → terminal. Her katman yalnız değiştirdiği
 * ayarları saklar; işletmede değişen ayar, profilde ya da terminalde
 * ezilmemiş her terminale geçer. Profil terminalin rolünü de belirler
 * (kasa, el terminali, mutfak ekranı…).
 * POS-10a/10b: işletmenin çevrimdışı satış ayarı (ayrı kart; katmansız).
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
  DialogContentText,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { fmtDateTime } from '../../../lib/format';
import { type OfflineSettings, type PosSettingsAdmin, ROLE_HINT, ROLE_LABEL, type TerminalProfileAdmin, type TerminalRole, TERMINAL_ROLES, TILL_OFFLINE_OPS } from '../../../lib/posFloor';
import { POS_PATHS, POS_SETTINGS_INVALIDATE, usePosPaymentMethods, usePosSettings } from '../../../lib/posPanel';
import { useAccountMutation } from '../../../lib/queries';
import { BusinessPicker, NoUnits, usePosBusiness } from './common';
import { useLeaveGuard } from './leaveGuard';
import { LegacyCustomers } from './LegacyCustomers';
import { CatalogResetCard } from './CatalogReset';
import { PayButtonsEditor, buttonProblem } from './PayButtonsEditor';
import { TillLinksEditor } from './TillLinksEditor';
import { tillLinksProblem } from '../../../lib/tillLinks';
import { SettingsEditor, useTipDraft } from './SettingsEditor';
import { businessBody, cleanOrderTypes, colorRulesProblem, orderTypesProblem, effectiveOf, type Layer, overrideCount, PROFILE_PRESETS, sameLayer } from './settingsLayers';
import { t } from '../../../i18n';
import { mark, richText } from './richText';

const fold = (s: string) => s.trim().toLocaleLowerCase('tr');

export function PosSettingsPage() {
  const [params] = useSearchParams();
  const { units, businessId, setBusinessId } = usePosBusiness(params.get('isletme') ?? '');
  const settings = usePosSettings(businessId);
  const [dirty, setDirty] = useState(false);
  const leave = useLeaveGuard(dirty, t('İşletme ayarlarında kaydedilmemiş değişiklikler var. Çıkarsanız bu değişiklikler kaybolur.'));

  if (units.query.isPending) return <Loading />;
  if (units.query.isError) return <ErrorAlert error={units.query.error} />;
  const data = settings.data && settings.data.business.id === businessId ? settings.data : undefined;

  return (
    <>
      <PageHeader title={t('Ayarlar ve profiller')} subtitle={t('Satış ekranının işletme geneli davranışı ve terminal profilleri (kasa, el terminali, mutfak ekranı).')} />
      {!businessId ? (
        <NoUnits />
      ) : (
        <>
          <Stack direction="row" spacing={1.5} sx={{ mb: 2 }}>
            <BusinessPicker businesses={units.businesses} value={businessId} onChange={(id) => leave.guard(() => setBusinessId(id))} />
          </Stack>
          {settings.isError ? (
            <ErrorAlert error={settings.error} />
          ) : !data ? (
            <Loading label={t('Ayarlar yükleniyor')} />
          ) : (
            <Stack spacing={3}>
              <BusinessSettings key={data.business.id} data={data} onDirtyChange={setDirty} />
              <CoveredElsewhere />
              {data.offline && <OfflineCard key={`off-${data.business.id}-${typeof data.offline.moveTable}-${typeof data.offline.allowOps}`} data={data} offline={data.offline} />}
              <Profiles data={data} />
              <LegacyCustomers branches={units.branches.filter(b => b.businessId === businessId)} />
              <CatalogResetCard businessId={businessId} />
            </Stack>
          )}
        </>
      )}
      {leave.dialog}
    </>
  );
}

// ---- Başka yerde karşılanan ayarlar ----

/** Ayrı anahtar beklenen ama bizde başka bir düzenle karşılanan ayarlar; arayan kişi nereye bakacağını bilsin. */
export function CoveredElsewhere() {
  return (
    <Card variant="outlined" component="section" aria-labelledby="covered-elsewhere" sx={{ p: 2 }}>
      <Typography id="covered-elsewhere" component="h2" fontWeight={700} sx={{ mb: 1 }}>{t('Burada anahtarı olmayan ayarlar')}</Typography>
      <Stack component="ul" spacing={1} sx={{ m: 0, pl: 2.5 }}>
        <li>
          <Typography variant="body2"><strong>{t('Satışta stok düşümü:')}</strong>{' '}{t('stok tarafında açılıp kapanır; eksi stoka izin, iadede stoka dönüş ve başlangıç tarihiyle birlikte.')}{' '}
            <RouterLink to="/panel/stok/satis-dusumu">{t('Satış düşümü ayarlarına git')}</RouterLink></Typography>
        </li>
        <li>
          <Typography variant="body2"><strong>{t('POS cihazı kontrolü:')}</strong>{' '}{t('satış ekranı yalnız panelden eşlenmiş terminalde açılır; eşlenmemiş cihaz sipariş ve ödeme alamaz. Ayrıca kapatılamaz.')}</Typography>
        </li>
        <li>
          <Typography variant="body2"><strong>{t('Personelin ücretsiz ekstra alması:')}</strong>{' '}{t('ücretsiz ekstra ancak ikram, indirim ya da fiyat düşürme olarak verilebilir; üçü de ayrı rol yetkisine, gerekiyorsa onaya ve açıklamaya bağlıdır (Kurallar ve onaylar). Ayrı bir anahtar gerekmez.')}</Typography>
        </li>
      </Stack>
    </Card>
  );
}

// ---- İşletme geneli ----

function BusinessSettings({ data, onDirtyChange }: { data: PosSettingsAdmin; onDirtyChange(d: boolean): void }) {
  const [params] = useSearchParams();
  const editor = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (params.get('ayar') !== 'waiterCalls' || params.get('isletme') !== data.business.id) return;
    const input = editor.current?.querySelector<HTMLInputElement>('[data-setting="waiterCalls"] input');
    input?.focus({ preventScroll: true });
    input?.scrollIntoView?.({ block: 'center' });
  }, [params, data.business.id]);
  const ds = useDs();
  const tips = useTipDraft();
  const [invalidNumber, setInvalidNumber] = useState<string>();
  const [layer, setLayer] = useState<Layer>(data.settings);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const save = useAccountMutation((api, settings: Layer) => api.put<PosSettingsAdmin>('/pos/settings', { businessId: data.business.id, settings: businessBody(settings, data.settings) }), POS_SETTINGS_INVALIDATE);
  const saving = useRef(false);
  function saveSettings() {
    if (invalidNumber !== undefined || saving.current || save.isPending) return;
    saving.current = true;
    save.mutate(layer, {
      onSuccess: r => { tips.setText(undefined); setLayer(r.settings); setSavedAt(new Date().toISOString()); },
      onSettled: () => { saving.current = false; },
    });
  }
  const dirty = invalidNumber !== undefined || !!tips.problem || !sameLayer(layer, data.settings);
  const nextNames = cleanOrderTypes(layer.orderTypes ?? []);
  const removed = data.settings.orderTypes?.filter(name => !nextNames.includes(name)) ?? [];
  const checkButtons = !!layer.payButtons?.length && !sameLayer({ payButtons: layer.payButtons }, { payButtons: data.settings.payButtons });
  const methods = usePosPaymentMethods(checkButtons ? data.business.id : undefined);
  const buttonError = checkButtons && methods.isError ? t('Ödeme yöntemleri yüklenemedi.')
    : buttonProblem(layer.payButtons, checkButtons ? methods.data?.methods : undefined);
  const problem = buttonError ?? tillLinksProblem(layer.tillLinks) ?? orderTypesProblem(layer.orderTypes) ?? (layer.colorRules ? colorRulesProblem(layer.colorRules) : null);
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);
  return (
    <SectionCard
      title={t('İşletme geneli')}
      subtitle={t('{isletme} işletmesinin bütün terminalleri. Profil ya da terminal kendi ayarını yapmadıkça bu değerler geçer.', { isletme: data.business.name }) + (data.updatedByName && data.updatedAt ? t(' Son değişiklik: {kisi}, {tarih}.', { kisi: data.updatedByName, tarih: fmtDateTime(data.updatedAt) }) : '')}
    >
      <ErrorAlert error={save.error} />
      {savedAt && !dirty && (
        <Typography role="status" sx={{ fontSize: 13, color: ds.good, mb: 1.5 }}>
          {t('Ayarlar kaydedildi. Terminaller birkaç saniye içinde yeni ayarı alır.')}
        </Typography>
      )}
      <div ref={editor}>
        <SettingsEditor numberDraft={{ invalid: invalidNumber, setInvalid: setInvalidNumber }} tips={tips} layer={layer} inherited={data.defaults} parent="default" keys={data.keys} onChange={setLayer} disabled={save.isPending} />
        {data.keys.includes('payButtons') && <PayButtonsEditor businessId={data.business.id} buttons={layer.payButtons ?? []} choices={data.payButtonFor}
          disabled={save.isPending} onChange={payButtons => setLayer(prev => ({ ...prev, payButtons }))} />}
        {data.keys.includes('tillLinks') && <TillLinksEditor links={layer.tillLinks ?? []} screens={data.tillLinkFor?.screens} disabled={save.isPending} onChange={tillLinks => setLayer(prev => ({ ...prev, tillLinks }))} />}
      </div>
      <Stack direction="row" spacing={1} justifyContent="flex-end" alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 2, position: 'sticky', bottom: 0, py: 1.5, bgcolor: ds.surface, borderTop: `1px solid ${ds.line}` }}>
        {dirty && <StatusBadge status="behind" label={t('Kaydedilmemiş değişiklik var')} />}
        {problem && <Typography sx={{ fontSize: 13, color: ds.crit }}>{problem}</Typography>}
        {dirty && removed.length > 0 && (
          <Alert severity="warning" sx={{ width: '100%', overflowWrap: 'anywhere' }}>
            {t('Kaydederseniz şu adlara bağlı fiyatlar ve kampanyalar yeni adlara aktarılmaz: {adlar}.', { adlar: removed.join(', ') })}
          </Alert>
        )}
        <Button disabled={!dirty || save.isPending} onClick={() => { tips.setText(undefined); setInvalidNumber(undefined); setLayer(data.settings); }}>
          {t('Vazgeç')}
        </Button>
        <Button variant="contained" disabled={!dirty || invalidNumber !== undefined || !!problem || !!tips.problem || (checkButtons && !methods.data) || save.isPending} onClick={saveSettings}>
          {t('Ayarları kaydet')}
        </Button>
      </Stack>
    </SectionCard>
  );
}

// ---- Çevrimdışı satış (POS-10a/10b) ----

const OFFLINE_FALLBACK: OfflineSettings = { enabled: true, maxMinutes: 240, allowCash: true, cardLater: false, kitchenOnSync: 'ASK' };

function OfflineCard({ data, offline }: { data: PosSettingsAdmin; offline: OfflineSettings }) {
  const ds = useDs();
  const { moveTable, allowOps, ...rest } = offline;
  const opsKnown = TILL_OFFLINE_OPS.ready && typeof allowOps === 'boolean';
  const base = { ...OFFLINE_FALLBACK, ...rest, ...(typeof moveTable === 'boolean' ? { moveTable } : {}), ...(opsKnown ? { allowOps } : {}) };
  const [v, setV] = useState<OfflineSettings>(base);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const save = useAccountMutation((api, body: OfflineSettings) => api.put<PosSettingsAdmin>('/pos/settings', { businessId: data.business.id, offline: body }), POS_SETTINGS_INVALIDATE);
  const dirty = (Object.keys(base) as (keyof OfflineSettings)[]).some((k) => base[k] !== v[k]);
  const minutesBad = !Number.isInteger(v.maxMinutes) || v.maxMinutes < 30 || v.maxMinutes > 720;
  const set = (patch: Partial<OfflineSettings>) => setV((x) => ({ ...x, ...patch }));
  return (
    <SectionCard title={t('Çevrimdışı satış')} subtitle={t('İnternet kesildiğinde terminallerin ne yapabileceği. Bütün terminallere geçer; kasa bağlantı gelince kuyruğu sunucuya gönderir.')}>
      <ErrorAlert error={save.error} />
      {savedAt && !dirty && (
        <Typography role="status" sx={{ fontSize: 13, color: ds.good, mb: 1.5 }}>
          {t('Çevrimdışı ayarı kaydedildi.')}
        </Typography>
      )}
      <Stack spacing={1.5}>
        <FormControlLabel control={<Switch checked={v.enabled} onChange={(e) => set({ enabled: e.target.checked })} />} label={t('Kesikken satışa devam edilsin (adisyon açma, ürün ekleme)')} />
        <TextField
          size="small"
          type="number"
          label={t('En uzun kesinti (dakika)')}
          value={Number.isFinite(v.maxMinutes) ? v.maxMinutes : ''}
          onChange={(e) => set({ maxMinutes: Number.parseInt(e.target.value, 10) })}
          error={minutesBad}
          helperText={minutesBad ? t('30 ile 720 dakika arasında olmalı.') : t('Bu süreden uzun kesintide terminal yeni işlem almaz.')}
          disabled={!v.enabled}
          sx={{ maxWidth: 260 }}
          slotProps={{ htmlInput: { min: 30, max: 720, step: 10, inputMode: 'numeric' } }}
        />
        {typeof moveTable === 'boolean' && (
          <Box>
            <FormControlLabel disabled={!v.enabled || save.isPending}
              control={<Switch checked={v.moveTable === true} onChange={(e) => set({ moveTable: e.target.checked })} />}
              label={t('Kesintide masa taşımaya izin ver')} />
            <Typography variant="body2" color="text.secondary">
              {t('Yalnızca onaysız taşıma yetkisi olan çalışanlar kullanabilir. Birden fazla kasa varsa ana kasaya bağlantı gerekir.')}
            </Typography>
          </Box>
        )}
        {opsKnown && (
          <Box>
            <FormControlLabel disabled={!v.enabled || save.isPending}
              control={<Switch checked={v.allowOps === true} onChange={(e) => set({ allowOps: e.target.checked })} />}
              label={t('Kesintide indirim, ikram, iptal ve zayiye izin ver')} />
            <Typography variant="body2" color="text.secondary">
              {t('Yetki, onay kuralı ve günlük sınır aynen geçerlidir. Bağlantı gelince sunucu tutarı yeniden hesaplar; farklı çıkarsa ya da onay gerekiyorsa kasada karar sorulur.')}{' '}
              {t('Ana kasa kurulu şubede ikinci kasa bu işlemleri ana kasa üzerinden yapar.')}
            </Typography>
          </Box>
        )}
        <FormControlLabel disabled={!v.enabled} control={<Switch checked={v.allowCash} onChange={(e) => set({ allowCash: e.target.checked })} />} label={t('Kesikken nakit ödeme alınsın (para üstü cihazda; adisyon kuyrukta kapanır)')} />
        <FormControlLabel disabled={!v.enabled} control={<Switch checked={!!v.cardLater} onChange={(e) => set({ cardLater: e.target.checked })} />} label={t('Kesikken kart "sonra eşle" alınsın (bağımsız ödeme cihazından çekilir; panelde eşlenir)')} />
        <TextField select size="small" label={t('Bağlantı gelince mutfağa gönderme')} value={v.kitchenOnSync ?? 'ASK'} onChange={(e) => set({ kitchenOnSync: e.target.value as 'AUTO' | 'ASK' })} disabled={!v.enabled} sx={{ maxWidth: 360 }}>
          <MenuItem value="ASK">{t('Kasiyere sor')}</MenuItem>
          <MenuItem value="AUTO">{t('Kendiliğinden gönder')}</MenuItem>
        </TextField>
      </Stack>
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap justifyContent="flex-end" alignItems="center" sx={{ mt: 2 }}>
        {dirty && <StatusBadge status="behind" label={t('Kaydedilmemiş değişiklik var')} />}
        <Button disabled={!dirty || save.isPending} onClick={() => setV(base)}>
          {t('Vazgeç')}
        </Button>
        <Button variant="contained" disabled={!dirty || minutesBad || save.isPending} onClick={() => save.mutate(v, { onSuccess: (r) => { if (r.offline) setV({ ...OFFLINE_FALLBACK, ...r.offline }); setSavedAt(new Date().toISOString()); } })}>
          {t('Çevrimdışı ayarını kaydet')}
        </Button>
      </Stack>
    </SectionCard>
  );
}

// ---- Profiller ----

type Editing = { profile: TerminalProfileAdmin | null; preset?: { name: string; role: TerminalRole; settings: Layer } };

function Profiles({ data }: { data: PosSettingsAdmin }) {
  const ds = useDs();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [archiving, setArchiving] = useState<TerminalProfileAdmin | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const create = useAccountMutation((api, body: object) => api.post<TerminalProfileAdmin>('/pos/terminal-profiles', body), POS_SETTINGS_INVALIDATE);
  const archive = useAccountMutation((api, v: { id: string; archived: boolean }) => api.patch<TerminalProfileAdmin>(`/pos/terminal-profiles/${v.id}`, { archived: v.archived }), POS_SETTINGS_INVALIDATE);
  const live = data.profiles.filter((p) => !p.archived);
  const archived = data.profiles.filter((p) => p.archived);
  const taken = new Set(live.map((p) => fold(p.name)));
  const list = showArchived ? archived : live;
  return (
    <SectionCard
      title={t('Terminal profilleri')}
      subtitle={t('Profil, terminalin rolünü ve işletmeden farklı ayarlarını taşır. Terminale profil Terminaller sayfasında atanır.')}
      action={
        <Button variant="outlined" startIcon={<AddIcon />} onClick={() => setEditing({ profile: null })}>
          {t('Profil ekle')}
        </Button>
      }
    >
      <ErrorAlert error={create.error ?? (archiving ? null : archive.error)} />
      <Box data-tour="pos-ayar-hazir-profil" sx={{ mb: 2 }}>
        <Typography sx={{ fontSize: 13, fontWeight: 600, mb: 0.75 }}>{t('Hazır profiller')}</Typography>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          {PROFILE_PRESETS.map((p) => {
            const exists = taken.has(fold(p.name));
            return (
              <Button
                key={p.name}
                variant="outlined"
                size="small"
                disabled={exists || create.isPending}
                title={t(p.hint)}
                aria-label={exists ? t('{name} profili zaten var', { name: p.name }) : t('Hazır profil ekle: {name}', { name: p.name })}
                onClick={() => create.mutate({ businessId: data.business.id, name: p.name, role: p.role, settings: p.settings })}
              >
                {p.name}
                <Box component="span" sx={{ ml: 0.75, color: ds.ink3, fontWeight: 400 }}>
                  {ROLE_LABEL[p.role].split(' (')[0]}
                </Box>
              </Button>
            );
          })}
        </Stack>
      </Box>
      {archived.length > 0 && (
        <FormControlLabel control={<Switch checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />} label={t('Arşivdekileri göster ({n})', { n: archived.length })} sx={{ mb: 1 }} />
      )}
      {list.length === 0 ? (
        <EmptyState
          title={showArchived ? t('Arşivde profil yok') : t('Henüz profil yok')}
          text={showArchived ? undefined : t('Profilsiz terminaller kasa olarak çalışır ve işletme ayarlarını kullanır. Garson el terminali ya da mutfak ekranı için yukarıdaki hazır profillerden birini ekleyin.')}
        />
      ) : (
        <Stack component="ul" spacing={1.5} aria-label={showArchived ? t('Arşivdeki profiller') : t('Profiller')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {list.map((p) => (
            <Card key={p.id} component="li" variant="outlined" aria-label={t('Profil {name}', { name: p.name })} sx={{ p: 1.5 }}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} justifyContent="space-between" alignItems={{ sm: 'center' }}>
                <Box sx={{ minWidth: 0 }}>
                  <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                    <Typography fontWeight={700}>{p.name}</Typography>
                    <StatusBadge status="ontrack" label={t(ROLE_LABEL[p.role])} />
                  </Stack>
                  <Typography variant="body2" color="text.secondary">
                    {t(ROLE_HINT[p.role])}
                  </Typography>
                  <Typography variant="body2" sx={{ color: ds.ink3, fontVariantNumeric: 'tabular-nums' }}>
                    {p.terminalCount ? t('{n} terminalde', { n: p.terminalCount }) : t('Terminale atanmadı')} · {overrideCount(p.settings) ? t('{overrideCount} ayar işletmeden farklı', { overrideCount: overrideCount(p.settings) }) : t('İşletme ayarlarını kullanır')}
                  </Typography>
                </Box>
                <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                  {p.archived ? (
                    <Button size="small" disabled={archive.isPending} onClick={() => archive.mutate({ id: p.id, archived: false })} aria-label={t('{name} profilini arşivden geri al', { name: p.name })}>
                      {t('Geri al|arşiv')}
                    </Button>
                  ) : (
                    <>
                      <Button size="small" onClick={() => setEditing({ profile: p })} aria-label={t('{name} profilini düzenle', { name: p.name })}>
                        {t('Düzenle')}
                      </Button>
                      <Button size="small" color="error" onClick={() => { archive.reset(); setArchiving(p); }} aria-label={t('{name} profilini arşivle', { name: p.name })}>
                        {t('Arşivle')}
                      </Button>
                    </>
                  )}
                </Stack>
              </Stack>
            </Card>
          ))}
        </Stack>
      )}
      <Typography sx={{ fontSize: 12, color: ds.ink3, mt: 1.5 }}>
        {richText(t('Terminale profil atamak ve terminale özel ayar yapmak için {sayfa} sayfasına gidin.', { sayfa: mark('sayfa') }), { sayfa: <Box component={RouterLink} to={POS_PATHS.terminals} sx={{ color: ds.accent }}>{t('Terminaller')}</Box> })}
      </Typography>
      {editing && <ProfileDialog data={data} editing={editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!archiving}
        title={t('Profili arşivle')}
        text={archiving ? t('{name} profili arşivlensin mi? Kullanan terminal varsa önce o terminallerin profilini değiştirin.', { name: archiving.name }) : ''}
        confirmLabel={t('Arşivle')}
        danger
        busy={archive.isPending}
        error={archive.error}
        onClose={() => setArchiving(null)}
        onConfirm={() => archiving && archive.mutate({ id: archiving.id, archived: true }, { onSuccess: () => setArchiving(null) })}
      />
    </SectionCard>
  );
}

function ProfileDialog({ data, editing, onClose }: { data: PosSettingsAdmin; editing: Editing; onClose(): void }) {
  const p = editing.profile;
  const [name, setName] = useState(p?.name ?? editing.preset?.name ?? '');
  const [role, setRole] = useState<TerminalRole>(p?.role ?? editing.preset?.role ?? 'CASHIER');
  const tips = useTipDraft();
  const [layer, setLayer] = useState<Layer>(p?.settings ?? editing.preset?.settings ?? {});
  const save = useAccountMutation(
    (api, body: { name: string; role: TerminalRole; settings: Layer }) =>
      p ? api.patch<TerminalProfileAdmin>(`/pos/terminal-profiles/${p.id}`, body) : api.post<TerminalProfileAdmin>('/pos/terminal-profiles', { businessId: data.business.id, ...body }),
    POS_SETTINGS_INVALIDATE,
  );
  const inherited = effectiveOf(data.defaults, data.settings);
  const problem = layer.colorRules ? colorRulesProblem(layer.colorRules) : null;
  const unchanged = !!p && p.name === name.trim() && p.role === role && sameLayer(layer, p.settings);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || problem || tips.problem) return;
    save.mutate({ name: name.trim(), role, settings: layer }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth aria-labelledby="pos-profile-title" scroll="paper">
      <form onSubmit={submit} noValidate style={{ display: 'contents' }}>
        <DialogTitle id="pos-profile-title">{p ? t('{ad} profili', { ad: p.name }) : t('Profil ekle')}</DialogTitle>
        <DialogContent dividers>
          <DialogContentText sx={{ mb: 2 }}>{t('Yalnız işletmeden farklı olmasını istediğiniz ayarları değiştirin; değiştirmedikleriniz işletme ayarını izler.')}</DialogContentText>
          <Stack spacing={2}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField autoFocus label={t('Profil adı')} value={name} onChange={(e) => setName(e.target.value)} required slotProps={{ htmlInput: { maxLength: 40 } }} sx={{ flex: 1 }} />
              <TextField select label={t('Rol')} value={role} onChange={(e) => setRole(e.target.value as TerminalRole)} helperText={t(ROLE_HINT[role])} sx={{ flex: 1.3 }}>
                {TERMINAL_ROLES.map((r) => (
                  <MenuItem key={r} value={r}>
                    {t(ROLE_LABEL[r])}
                  </MenuItem>
                ))}
              </TextField>
            </Stack>
            <SettingsEditor profileRole={role} tips={tips} layer={layer} inherited={inherited} parent="business" keys={data.keys} onChange={setLayer} disabled={save.isPending} />
            <ErrorAlert error={save.error} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Typography sx={{ flex: 1, fontSize: 13, color: 'text.secondary', px: 1 }}>{overrideCount(layer) ? t('{overrideCount} ayar işletmeden farklı', { overrideCount: overrideCount(layer) }) : t('Bütün ayarlar işletmeden')}</Typography>
          <Button onClick={onClose}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={!name.trim() || !!problem || !!tips.problem || unchanged || save.isPending}>
            {p ? t('Profili kaydet') : t('Profili ekle')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
