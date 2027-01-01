import CheckIcon from '@mui/icons-material/Check';
import TranslateIcon from '@mui/icons-material/Translate';
import {
  Alert, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, Divider, FormControlLabel, FormGroup,
  ListItemIcon, ListItemText, Menu, MenuItem, Snackbar, TextField, Tooltip, Typography,
} from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import type { MyAccess } from '../../api/types';
import {
  COMPLETE_LANGUAGES, currentLanguage, isPanelLanguage, isPartialLanguage, LANGUAGE_NAMES, PANEL_LANGUAGES, type PanelLanguage, rememberedLanguage, setLanguage, useLanguage,
} from '../../i18n';
import { isOwner } from '../../lib/permissions';
import { useSession } from '../../lib/session';

/** Hesapta açık diller; eski sunucu göndermezse eksiksiz diller. Varsayılan her zaman içindedir. */
export function enabledLanguages(access: MyAccess | undefined | null): PanelLanguage[] {
  const list = access?.account.languages?.filter(isPanelLanguage);
  const def = access?.account.defaultLanguage;
  if (!list?.length) return [...COMPLETE_LANGUAGES];
  return PANEL_LANGUAGES.filter((l) => list.includes(l) || l === def);
}

/**
 * Erişim yanıtındaki dili panele uygular. Yanıt gelene kadar bu cihazda son
 * seçilen dil görünür; yanıt gelince sunucudaki seçim geçerlidir.
 */
const targetLanguage = (access: MyAccess | undefined): PanelLanguage | null => (access ? (isPanelLanguage(access.language) ? access.language : 'tr') : rememberedLanguage());
let appliedTarget: string | null = null;
export function usePanelLanguageSync(access: MyAccess | undefined) {
  const target = targetLanguage(access);
  useEffect(() => {
    // Yalnız sunucudaki değer değişince uygula: dil değişince kabuk yeniden
    // kurulur ve bu etki tekrar çalışır; aynı değeri yeniden basmasın.
    if (!target || target === appliedTarget) return;
    appliedTarget = target;
    void setLanguage(target);
  }, [target]);
}

/**
 * İlk açılışta kişinin dilinin sözlüğü beklenir: sayfa önce Türkçe görünmesin,
 * ilk istekler de sunucudan o dilde gelsin. Sözlük yüklenemezse Türkçe açılır.
 */
export function usePanelLanguageReady(access: MyAccess | undefined): boolean {
  const target = targetLanguage(access);
  const [ready, setReady] = useState(!target || target === currentLanguage());
  useEffect(() => {
    if (!ready && target) void setLanguage(target).then(() => setReady(true));
  }, [ready, target]);
  return ready;
}

/** Testler için: oturumlar arasında uygulanan dili unut. */
export function __resetLanguageSync() { appliedTarget = null; }

/** Üst çubuktaki dil seçici. Kişinin seçimi sunucuda (üyeliğinde) saklanır. */
export function LanguageMenu({ access, wide }: { access: MyAccess | undefined; wide?: boolean }) {
  const { t, language } = useLanguage();
  const { api } = useSession();
  const qc = useQueryClient();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [settings, setSettings] = useState(false);
  const [error, setError] = useState('');
  const langs = enabledLanguages(access);

  async function choose(l: PanelLanguage | null) {
    setAnchor(null);
    setError('');
    const next = l ?? (isPanelLanguage(access?.account.defaultLanguage) ? access.account.defaultLanguage : 'tr');
    void setLanguage(next);
    try {
      await api.put('/account/languages/me', { language: l });
      await qc.invalidateQueries({ queryKey: ['access'] });
    } catch {
      setError(t('Dil seçimi kaydedilemedi; bu cihazda geçerli.'));
    }
  }

  const button = wide ? (
    <Button startIcon={<TranslateIcon />} onClick={(e) => setAnchor(e.currentTarget)} aria-haspopup="menu" sx={{ mt: 0.5 }}>
      {t('Dil')} · {LANGUAGE_NAMES[language]}
    </Button>
  ) : (
    <Tooltip title={t('Dil')}>
      <Button color="inherit" size="small" sx={{ minWidth: 38, minHeight: 44 }} onClick={(e) => setAnchor(e.currentTarget)}
        aria-haspopup="menu" aria-expanded={Boolean(anchor)} aria-label={`${t('Dil')} · ${LANGUAGE_NAMES[language]}`}>
        {language.toUpperCase()}
      </Button>
    </Tooltip>
  );

  return (
    <>
      {button}
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}>
        {langs.map((l) => (
          <MenuItem key={l} lang={l} selected={l === language} onClick={() => void choose(l)} aria-current={l === language ? 'true' : undefined}>
            <ListItemText>{LANGUAGE_NAMES[l]}</ListItemText>
            {l === language && <CheckIcon fontSize="small" color="info" sx={{ ml: 2 }} />}
          </MenuItem>
        ))}
        {access?.myLanguage && (
          <MenuItem onClick={() => void choose(null)}>
            <ListItemText secondary={LANGUAGE_NAMES[isPanelLanguage(access.account.defaultLanguage) ? access.account.defaultLanguage : 'tr']}>
              {t('İşletmenin varsayılan dili')}
            </ListItemText>
          </MenuItem>
        )}
        {isOwner(access) && <Divider />}
        {isOwner(access) && (
          <MenuItem onClick={() => { setAnchor(null); setSettings(true); }}>
            <ListItemIcon><TranslateIcon fontSize="small" /></ListItemIcon>
            {t('Dil ayarları')}
          </MenuItem>
        )}
      </Menu>
      <Snackbar open={!!error} autoHideDuration={5000} onClose={() => setError('')} message={error} />
      {settings && access && <LanguageSettingsDialog access={access} onClose={() => setSettings(false)} />}
    </>
  );
}

/** Hesap sahibi: varsayılan dil ve kişilerin seçebileceği diller. */
export function LanguageSettingsDialog({ access, onClose }: { access: MyAccess; onClose(): void }) {
  const { t } = useLanguage();
  const { api } = useSession();
  const qc = useQueryClient();
  const [def, setDef] = useState<PanelLanguage>(isPanelLanguage(access.account.defaultLanguage) ? access.account.defaultLanguage : 'tr');
  const [on, setOn] = useState<PanelLanguage[]>(enabledLanguages(access));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const toggle = (l: PanelLanguage) => setOn((cur) => (cur.includes(l) ? cur.filter((x) => x !== l) : [...cur, l]));

  async function save() {
    setBusy(true);
    setError('');
    try {
      await api.put('/account/languages', { defaultLanguage: def, languages: on });
      await qc.invalidateQueries({ queryKey: ['access'] });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : t('Kaydedilemedi.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs" aria-labelledby="dil-ayarlari-baslik">
      <DialogTitle id="dil-ayarlari-baslik">{t('Dil ayarları')}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {t('Panel, kendi dilini seçmemiş kişilere varsayılan dilde açılır. Kişiler yalnız açık dillerden seçebilir.')}
        </Typography>
        <TextField select fullWidth size="small" label={t('Varsayılan dil')} value={def}
          onChange={(e) => { const v = e.target.value as PanelLanguage; setDef(v); setOn((cur) => (cur.includes(v) ? cur : [...cur, v])); }}
          slotProps={{ select: { native: true } }}>
          {PANEL_LANGUAGES.map((l) => <option key={l} value={l}>{LANGUAGE_NAMES[l]}</option>)}
        </TextField>
        <Typography variant="subtitle2" sx={{ mt: 2.5, mb: 0.5 }}>{t('Açık diller')}</Typography>
        <FormGroup>
          {PANEL_LANGUAGES.map((l) => (
            <FormControlLabel key={l} lang={l}
              control={<Checkbox checked={on.includes(l) || l === def} disabled={l === def} onChange={() => toggle(l)} />}
              label={isPartialLanguage(l) ? `${LANGUAGE_NAMES[l]} *` : LANGUAGE_NAMES[l]} />
          ))}
        </FormGroup>
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 1 }}>
          * {t('Çevirisi sürüyor: menü ve sık kullanılan metinler bu dilde, kalanı İngilizce görünür.')}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          {t('Kapattığınız dili seçmiş kişiler varsayılan dile döner.')}
        </Typography>
        {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={() => void save()} disabled={busy}>{t('Kaydet')}</Button>
      </DialogActions>
    </Dialog>
  );
}
