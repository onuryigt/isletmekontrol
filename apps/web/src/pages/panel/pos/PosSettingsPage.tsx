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
import { type FormEvent, useEffect, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { fmtDateTime } from '../../../lib/format';
import { type OfflineSettings, type PosSettingsAdmin, ROLE_HINT, ROLE_LABEL, type TerminalProfileAdmin, type TerminalRole, TERMINAL_ROLES } from '../../../lib/posFloor';
import { POS_PATHS, POS_SETTINGS_INVALIDATE, usePosSettings } from '../../../lib/posPanel';
import { useAccountMutation } from '../../../lib/queries';
import { BusinessPicker, NoUnits, usePosBusiness } from './common';
import { useLeaveGuard } from './leaveGuard';
import { LegacyCustomers } from './LegacyCustomers';
import { CatalogResetCard } from './CatalogReset';
import { SettingsEditor } from './SettingsEditor';
import { colorRulesProblem, effectiveOf, type Layer, overrideCount, PROFILE_PRESETS, sameLayer } from './settingsLayers';

const fold = (s: string) => s.trim().toLocaleLowerCase('tr');

export function PosSettingsPage() {
  const [params] = useSearchParams();
  const { units, businessId, setBusinessId } = usePosBusiness(params.get('isletme') ?? '');
  const settings = usePosSettings(businessId);
  const [dirty, setDirty] = useState(false);
  const leave = useLeaveGuard(dirty, 'İşletme ayarlarında kaydedilmemiş değişiklikler var. Çıkarsanız bu değişiklikler kaybolur.');

  if (units.query.isPending) return <Loading />;
  if (units.query.isError) return <ErrorAlert error={units.query.error} />;
  const data = settings.data && settings.data.business.id === businessId ? settings.data : undefined;

  return (
    <>
      <PageHeader title="Ayarlar ve profiller" subtitle="Satış ekranının işletme geneli davranışı ve terminal profilleri (kasa, el terminali, mutfak ekranı)." />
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
            <Loading label="Ayarlar yükleniyor" />
          ) : (
            <Stack spacing={3}>
              <BusinessSettings key={data.business.id} data={data} onDirtyChange={setDirty} />
              <CoveredElsewhere />
              {data.offline && <OfflineCard key={`off-${data.business.id}`} data={data} offline={data.offline} />}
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
      <Typography id="covered-elsewhere" component="h2" fontWeight={700} sx={{ mb: 1 }}>Burada anahtarı olmayan ayarlar</Typography>
      <Stack component="ul" spacing={1} sx={{ m: 0, pl: 2.5 }}>
        <li>
          <Typography variant="body2"><strong>Satışta stok düşümü:</strong> stok tarafında açılıp kapanır; eksi stoka izin, iadede stoka dönüş ve başlangıç tarihiyle birlikte.{' '}
            <RouterLink to="/panel/stok/satis-dusumu">Satış düşümü ayarlarına git</RouterLink></Typography>
        </li>
        <li>
          <Typography variant="body2"><strong>POS cihazı kontrolü:</strong> satış ekranı yalnız panelden eşlenmiş terminalde açılır; eşlenmemiş cihaz sipariş ve ödeme alamaz. Ayrıca kapatılamaz.</Typography>
        </li>
        <li>
          <Typography variant="body2"><strong>Personelin ücretsiz ekstra alması:</strong> ücretsiz ekstra ancak ikram, indirim ya da fiyat düşürme olarak verilebilir; üçü de ayrı rol yetkisine, gerekiyorsa onaya ve açıklamaya bağlıdır (Kurallar ve onaylar). Ayrı bir anahtar gerekmez.</Typography>
        </li>
      </Stack>
    </Card>
  );
}

// ---- İşletme geneli ----

function BusinessSettings({ data, onDirtyChange }: { data: PosSettingsAdmin; onDirtyChange(d: boolean): void }) {
  const ds = useDs();
  const [layer, setLayer] = useState<Layer>(data.settings);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const save = useAccountMutation((api, settings: Layer) => api.put<PosSettingsAdmin>('/pos/settings', { businessId: data.business.id, settings }), POS_SETTINGS_INVALIDATE);
  const dirty = !sameLayer(layer, data.settings);
  const problem = layer.colorRules ? colorRulesProblem(layer.colorRules) : null;
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);
  return (
    <SectionCard
      title="İşletme geneli"
      subtitle={`${data.business.name} işletmesinin bütün terminalleri. Profil ya da terminal kendi ayarını yapmadıkça bu değerler geçer.${data.updatedByName && data.updatedAt ? ` Son değişiklik: ${data.updatedByName}, ${fmtDateTime(data.updatedAt)}.` : ''}`}
    >
      <ErrorAlert error={save.error} />
      {savedAt && !dirty && (
        <Typography role="status" sx={{ fontSize: 13, color: ds.good, mb: 1.5 }}>
          Ayarlar kaydedildi. Terminaller birkaç saniye içinde yeni ayarı alır.
        </Typography>
      )}
      <SettingsEditor layer={layer} inherited={data.defaults} parent="default" keys={data.keys} onChange={setLayer} disabled={save.isPending} />
      <Stack direction="row" spacing={1} justifyContent="flex-end" alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 2, position: 'sticky', bottom: 0, py: 1.5, bgcolor: ds.surface, borderTop: `1px solid ${ds.line}` }}>
        {dirty && <StatusBadge status="behind" label="Kaydedilmemiş değişiklik var" />}
        {problem && <Typography sx={{ fontSize: 13, color: ds.crit }}>{problem}</Typography>}
        <Button disabled={!dirty || save.isPending} onClick={() => setLayer(data.settings)}>
          Vazgeç
        </Button>
        <Button variant="contained" disabled={!dirty || !!problem || save.isPending} onClick={() => save.mutate(layer, { onSuccess: (r) => { setLayer(r.settings); setSavedAt(new Date().toISOString()); } })}>
          Ayarları kaydet
        </Button>
      </Stack>
    </SectionCard>
  );
}

// ---- Çevrimdışı satış (POS-10a/10b) ----

const OFFLINE_FALLBACK: OfflineSettings = { enabled: true, maxMinutes: 240, allowCash: true, cardLater: false, kitchenOnSync: 'ASK' };

function OfflineCard({ data, offline }: { data: PosSettingsAdmin; offline: OfflineSettings }) {
  const ds = useDs();
  const base = { ...OFFLINE_FALLBACK, ...offline };
  const [v, setV] = useState<OfflineSettings>(base);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const save = useAccountMutation((api, body: OfflineSettings) => api.put<PosSettingsAdmin>('/pos/settings', { businessId: data.business.id, offline: body }), POS_SETTINGS_INVALIDATE);
  const dirty = (Object.keys(base) as (keyof OfflineSettings)[]).some((k) => base[k] !== v[k]);
  const minutesBad = !Number.isInteger(v.maxMinutes) || v.maxMinutes < 30 || v.maxMinutes > 720;
  const set = (patch: Partial<OfflineSettings>) => setV((x) => ({ ...x, ...patch }));
  return (
    <SectionCard title="Çevrimdışı satış" subtitle="İnternet kesildiğinde terminallerin ne yapabileceği. Bütün terminallere geçer; kasa bağlantı gelince kuyruğu sunucuya gönderir.">
      <ErrorAlert error={save.error} />
      {savedAt && !dirty && (
        <Typography role="status" sx={{ fontSize: 13, color: ds.good, mb: 1.5 }}>
          Çevrimdışı ayarı kaydedildi.
        </Typography>
      )}
      <Stack spacing={1.5}>
        <FormControlLabel control={<Switch checked={v.enabled} onChange={(e) => set({ enabled: e.target.checked })} />} label="Kesikken satışa devam edilsin (adisyon açma, ürün ekleme)" />
        <TextField
          size="small"
          type="number"
          label="En uzun kesinti (dakika)"
          value={Number.isFinite(v.maxMinutes) ? v.maxMinutes : ''}
          onChange={(e) => set({ maxMinutes: Number.parseInt(e.target.value, 10) })}
          error={minutesBad}
          helperText={minutesBad ? '30 ile 720 dakika arasında olmalı.' : 'Bu süreden uzun kesintide terminal yeni işlem almaz.'}
          disabled={!v.enabled}
          sx={{ maxWidth: 260 }}
          slotProps={{ htmlInput: { min: 30, max: 720, step: 10, inputMode: 'numeric' } }}
        />
        <FormControlLabel disabled={!v.enabled} control={<Switch checked={v.allowCash} onChange={(e) => set({ allowCash: e.target.checked })} />} label="Kesikken nakit ödeme alınsın (para üstü cihazda; adisyon kuyrukta kapanır)" />
        <FormControlLabel disabled={!v.enabled} control={<Switch checked={!!v.cardLater} onChange={(e) => set({ cardLater: e.target.checked })} />} label={'Kesikken kart "sonra eşle" alınsın (bağımsız ödeme cihazından çekilir; panelde eşlenir)'} />
        <TextField select size="small" label="Bağlantı gelince mutfağa gönderme" value={v.kitchenOnSync ?? 'ASK'} onChange={(e) => set({ kitchenOnSync: e.target.value as 'AUTO' | 'ASK' })} disabled={!v.enabled} sx={{ maxWidth: 360 }}>
          <MenuItem value="ASK">Kasiyere sor</MenuItem>
          <MenuItem value="AUTO">Kendiliğinden gönder</MenuItem>
        </TextField>
      </Stack>
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap justifyContent="flex-end" alignItems="center" sx={{ mt: 2 }}>
        {dirty && <StatusBadge status="behind" label="Kaydedilmemiş değişiklik var" />}
        <Button disabled={!dirty || save.isPending} onClick={() => setV(base)}>
          Vazgeç
        </Button>
        <Button variant="contained" disabled={!dirty || minutesBad || save.isPending} onClick={() => save.mutate(v, { onSuccess: (r) => { if (r.offline) setV({ ...OFFLINE_FALLBACK, ...r.offline }); setSavedAt(new Date().toISOString()); } })}>
          Çevrimdışı ayarını kaydet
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
      title="Terminal profilleri"
      subtitle="Profil, terminalin rolünü ve işletmeden farklı ayarlarını taşır. Terminale profil Terminaller sayfasında atanır."
      action={
        <Button variant="outlined" startIcon={<AddIcon />} onClick={() => setEditing({ profile: null })}>
          Profil ekle
        </Button>
      }
    >
      <ErrorAlert error={create.error ?? (archiving ? null : archive.error)} />
      <Box data-tour="pos-ayar-hazir-profil" sx={{ mb: 2 }}>
        <Typography sx={{ fontSize: 13, fontWeight: 600, mb: 0.75 }}>Hazır profiller</Typography>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          {PROFILE_PRESETS.map((p) => {
            const exists = taken.has(fold(p.name));
            return (
              <Button
                key={p.name}
                variant="outlined"
                size="small"
                disabled={exists || create.isPending}
                title={p.hint}
                aria-label={exists ? `${p.name} profili zaten var` : `Hazır profil ekle: ${p.name}`}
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
        <FormControlLabel control={<Switch checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />} label={`Arşivdekileri göster (${archived.length})`} sx={{ mb: 1 }} />
      )}
      {list.length === 0 ? (
        <EmptyState
          title={showArchived ? 'Arşivde profil yok' : 'Henüz profil yok'}
          text={showArchived ? undefined : 'Profilsiz terminaller kasa olarak çalışır ve işletme ayarlarını kullanır. Garson el terminali ya da mutfak ekranı için yukarıdaki hazır profillerden birini ekleyin.'}
        />
      ) : (
        <Stack component="ul" spacing={1.5} aria-label={showArchived ? 'Arşivdeki profiller' : 'Profiller'} sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {list.map((p) => (
            <Card key={p.id} component="li" variant="outlined" aria-label={`Profil ${p.name}`} sx={{ p: 1.5 }}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} justifyContent="space-between" alignItems={{ sm: 'center' }}>
                <Box sx={{ minWidth: 0 }}>
                  <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                    <Typography fontWeight={700}>{p.name}</Typography>
                    <StatusBadge status="ontrack" label={ROLE_LABEL[p.role]} />
                  </Stack>
                  <Typography variant="body2" color="text.secondary">
                    {ROLE_HINT[p.role]}
                  </Typography>
                  <Typography variant="body2" sx={{ color: ds.ink3, fontVariantNumeric: 'tabular-nums' }}>
                    {p.terminalCount ? `${p.terminalCount} terminalde` : 'Terminale atanmadı'} · {overrideCount(p.settings) ? `${overrideCount(p.settings)} ayar işletmeden farklı` : 'İşletme ayarlarını kullanır'}
                  </Typography>
                </Box>
                <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                  {p.archived ? (
                    <Button size="small" disabled={archive.isPending} onClick={() => archive.mutate({ id: p.id, archived: false })} aria-label={`${p.name} profilini arşivden geri al`}>
                      Geri al
                    </Button>
                  ) : (
                    <>
                      <Button size="small" onClick={() => setEditing({ profile: p })} aria-label={`${p.name} profilini düzenle`}>
                        Düzenle
                      </Button>
                      <Button size="small" color="error" onClick={() => { archive.reset(); setArchiving(p); }} aria-label={`${p.name} profilini arşivle`}>
                        Arşivle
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
        Terminale profil atamak ve terminale özel ayar yapmak için <Box component={RouterLink} to={POS_PATHS.terminals} sx={{ color: ds.accent }}>Terminaller</Box> sayfasına gidin.
      </Typography>
      {editing && <ProfileDialog data={data} editing={editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!archiving}
        title="Profili arşivle"
        text={archiving ? `${archiving.name} profili arşivlensin mi? Kullanan terminal varsa önce o terminallerin profilini değiştirin.` : ''}
        confirmLabel="Arşivle"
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
    if (!name.trim() || problem) return;
    save.mutate({ name: name.trim(), role, settings: layer }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth aria-labelledby="pos-profile-title" scroll="paper">
      <form onSubmit={submit} noValidate style={{ display: 'contents' }}>
        <DialogTitle id="pos-profile-title">{p ? `${p.name} profili` : 'Profil ekle'}</DialogTitle>
        <DialogContent dividers>
          <DialogContentText sx={{ mb: 2 }}>Yalnız işletmeden farklı olmasını istediğiniz ayarları değiştirin; değiştirmedikleriniz işletme ayarını izler.</DialogContentText>
          <Stack spacing={2}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField autoFocus label="Profil adı" value={name} onChange={(e) => setName(e.target.value)} required slotProps={{ htmlInput: { maxLength: 40 } }} sx={{ flex: 1 }} />
              <TextField select label="Rol" value={role} onChange={(e) => setRole(e.target.value as TerminalRole)} helperText={ROLE_HINT[role]} sx={{ flex: 1.3 }}>
                {TERMINAL_ROLES.map((r) => (
                  <MenuItem key={r} value={r}>
                    {ROLE_LABEL[r]}
                  </MenuItem>
                ))}
              </TextField>
            </Stack>
            <SettingsEditor layer={layer} inherited={inherited} parent="business" keys={data.keys} onChange={setLayer} disabled={save.isPending} />
            <ErrorAlert error={save.error} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Typography sx={{ flex: 1, fontSize: 13, color: 'text.secondary', px: 1 }}>{overrideCount(layer) ? `${overrideCount(layer)} ayar işletmeden farklı` : 'Bütün ayarlar işletmeden'}</Typography>
          <Button onClick={onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={!name.trim() || !!problem || unchanged || save.isPending}>
            {p ? 'Profili kaydet' : 'Profili ekle'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
