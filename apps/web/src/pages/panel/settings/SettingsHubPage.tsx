/**
 * Ayarlar merkezi (54. aşama): bütün ayarlara tek giriş. Sekmeler ayar
 * gruplarıdır; arama kutusu bütün başlık ve anahtar sözcüklerde arar. Her
 * kart ayarın hangi düzeyde (hesap, işletme, şube) etkili olduğunu yazar ve
 * mevcut sayfasına gider; çalışma saatleri kartı yerinde açılır. Son
 * değişiklikler işlem geçmişinden okunur.
 */
import SearchIcon from '@mui/icons-material/Search';
import {
  Box,
  Button,
  Card,
  CardActions,
  CardContent,
  Chip,
  Grid,
  InputAdornment,
  Link,
  List,
  ListItem,
  ListItemText,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { useMemo, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import type { SettingsOverview } from '../../../api/phase54';
import { EmptyState, ErrorAlert, PageHeader } from '../../../components/common';
import { fmtDateTime } from '../../../lib/format';
import { useSettingsOverview } from '../../../lib/phase54';
import { useAccess } from '../../../lib/session';
import { levelText, searchSettings, SETTINGS_TABS, type SettingsEntry, type SettingsTab, visibleSettings } from './settingsIndex';
import { WorkingHoursDialog } from './WorkingHoursDialog';
import { t as translate } from '../../../i18n';

export function SettingsHubPage() {
  const { data: access } = useAccess();
  const overview = useSettingsOverview();
  const [params, setParams] = useSearchParams();
  const query = params.get('ara') ?? '';
  const entries = useMemo(() => visibleSettings(access), [access]);
  const tabs = SETTINGS_TABS.filter((t) => entries.some((e) => e.tab === t.key));
  const wanted = params.get('sekme') as SettingsTab | null;
  const tab = tabs.find((t) => t.key === wanted)?.key ?? tabs[0]?.key;
  const shown = query.trim() ? searchSettings(query, entries) : entries.filter((e) => e.tab === tab);
  const [hoursFor, setHoursFor] = useState<string | null>(null);

  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  return (
    <Box>
      <PageHeader title={translate('Ayarlar')} subtitle={translate('Bütün ayarlar tek yerde. Bir ayarı adıyla ya da ne işe yaradığıyla arayın.')} />
      <TextField
        data-tour="c-ayarlar-ara"
        fullWidth
        placeholder={translate('Ayar ara (ör. mola, logo, kesim saati, parola)')}
        value={query}
        onChange={(e) => setParam('ara', e.target.value || null)}
        slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchIcon /></InputAdornment> }, htmlInput: { 'aria-label': translate('Ayar ara') } }}
        sx={{ mb: 2, maxWidth: 560 }}
      />
      {!query.trim() && tabs.length > 0 && (
        <Tabs value={tab} onChange={(_, v: string) => setParam('sekme', v)} variant="scrollable" scrollButtons="auto" sx={{ mb: 2 }}>
          {tabs.map((t) => (
            <Tab key={t.key} value={t.key} label={translate(t.label)} />
          ))}
        </Tabs>
      )}
      <ErrorAlert error={overview.error} />
      <Grid container spacing={2}>
        <Grid size={{ xs: 12, lg: 8 }} data-tour="c-ayarlar-kartlar">
          {shown.length === 0 ? (
            <EmptyState title={translate('Eşleşen ayar yok')} text={translate('Başka bir sözcükle arayın.')} />
          ) : (
            <Stack spacing={2}>
              {query.trim() && (
                <Typography color="text.secondary" role="status">
                  {translate('{n} ayar bulundu.', { n: shown.length })}
                </Typography>
              )}
              {shown.map((e) => (
                <SettingCard key={e.id} entry={e} overview={overview.data} searching={!!query.trim()} onHours={setHoursFor} />
              ))}
            </Stack>
          )}
        </Grid>
        <Grid size={{ xs: 12, lg: 4 }} data-tour="c-ayarlar-son">
          <RecentChanges overview={overview.data} />
        </Grid>
      </Grid>
      {hoursFor && <WorkingHoursDialog branchId={hoursFor} onClose={() => setHoursFor(null)} />}
    </Box>
  );
}

function SettingCard({ entry: e, overview, searching, onHours }: { entry: SettingsEntry; overview?: SettingsOverview; searching: boolean; onHours(id: string): void }) {
  const branches = overview?.branches ?? [];
  const count = e.countKey ? overview?.counts[e.countKey] : undefined;
  const tabLabel = SETTINGS_TABS.find((t) => t.key === e.tab)?.label;
  return (
    <Card component="section" aria-label={translate(e.title)}>
      <CardContent>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <Typography variant="h6" component="h2">
            {translate(e.title)}
          </Typography>
          <Chip size="small" variant="outlined" label={levelText(e.level, branches.length, overview?.counts.businesses)} />
          {count !== undefined && <Chip size="small" label={`${count} ${e.countLabel ? translate(e.countLabel) : ''}`.trim()} />}
          {searching && tabLabel && <Chip size="small" variant="outlined" color="primary" label={translate(tabLabel)} />}
        </Stack>
        <Typography color="text.secondary" sx={{ mt: 0.5 }}>
          {translate(e.description)}
        </Typography>
        {e.inline === 'workingHours' && (
          <List dense disablePadding sx={{ mt: 1 }} aria-label={translate('Şubelerin çalışma saatleri')}>
            {branches.map((b) => (
              <ListItem
                key={b.id}
                disableGutters
                secondaryAction={
                  <Button size="small" onClick={() => onHours(b.id)}>
                    {b.workingHoursConfigured ? translate('Saatleri gör') : translate('Saatleri gir')}
                  </Button>
                }
              >
                <ListItemText
                  primary={b.name}
                  secondary={translate('{saatler} · Kesim saati: {kesim}', { saatler: b.workingHoursConfigured ? translate('Haftalık saatler girili') : translate('Saatler girilmedi'), kesim: b.dayCutoffHour === null ? translate('otomatik') : `${String(b.dayCutoffHour).padStart(2, '0')}:00` })}
                />
              </ListItem>
            ))}
            {branches.length === 0 && <Typography color="text.secondary">{translate('Görebildiğiniz şube yok.')}</Typography>}
          </List>
        )}
      </CardContent>
      {!e.inline && (
        <CardActions sx={{ px: 2, pb: 2, pt: 0 }}>
          <Button component={RouterLink} to={e.to} variant="outlined" size="small">
            {translate('Aç')}
          </Button>
        </CardActions>
      )}
    </Card>
  );
}

function RecentChanges({ overview }: { overview?: SettingsOverview }) {
  if (!overview || overview.recentChanges === null) return null;
  return (
    <Card component="section" aria-label={translate('Son ayar değişiklikleri')}>
      <CardContent>
        <Typography variant="h6" component="h2" gutterBottom>
          {translate('Son değişiklikler')}
        </Typography>
        {overview.recentChanges.length === 0 ? (
          <Typography color="text.secondary">{translate('Henüz ayar değişikliği kaydı yok.')}</Typography>
        ) : (
          <List dense disablePadding>
            {overview.recentChanges.map((c) => (
              <ListItem key={c.id} disableGutters>
                <ListItemText primary={c.label} secondary={`${c.actorName ?? translate('Sistem')} · ${fmtDateTime(c.createdAt)}`} />
              </ListItem>
            ))}
          </List>
        )}
        <Link component={RouterLink} to="/panel/islem-gecmisi" variant="body2">
          {translate('Bütün işlem geçmişi')}
        </Link>
      </CardContent>
    </Card>
  );
}
