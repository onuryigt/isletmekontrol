/** Sesle yazarken konuşulacak dilin seçimi. */
import TranslateIcon from '@mui/icons-material/Translate';
import { Button, Menu, MenuItem } from '@mui/material';
import { useState } from 'react';

import { currentLocale, t } from '../../i18n';
import { savedSpeechLanguage, saveSpeechLanguage, SPEECH_LANGUAGES, speechLanguageName } from './speechLanguage';

export function SpeechLanguageButton({ disabled, onChange }: { disabled?: boolean; onChange?: () => void }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [value, setValue] = useState(savedSpeechLanguage);
  const pick = (code: string) => {
    saveSpeechLanguage(code);
    setValue(code);
    setAnchor(null);
    onChange?.();
  };
  const rows = Object.keys(SPEECH_LANGUAGES)
    .map((code) => ({ code, name: speechLanguageName(code) }))
    .sort((a, b) => a.name.localeCompare(b.name, currentLocale()));
  return (
    <>
      <Button type="button" size="small" color="inherit" startIcon={<TranslateIcon />} sx={{ minHeight: 44 }} disabled={disabled}
        aria-haspopup="menu" aria-expanded={!!anchor} onClick={(e) => setAnchor(e.currentTarget)}>
        {t('Konuşma dili: {dil}', { dil: value ? speechLanguageName(value) : t('Panelin dili') })}
      </Button>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} slotProps={{ list: { 'aria-label': t('Konuşma dili') }, paper: { sx: { maxHeight: 360 } } }}>
        <MenuItem selected={!value} sx={{ minHeight: 44 }} onClick={() => pick('')}>{t('Panelin dili')}</MenuItem>
        {rows.map((r) => (
          <MenuItem key={r.code} selected={value === r.code} sx={{ minHeight: 44 }} onClick={() => pick(r.code)}>{r.name}</MenuItem>
        ))}
      </Menu>
    </>
  );
}
