import { Button, Menu, MenuItem, Stack } from '@mui/material';
import { useState } from 'react';
import LanguageIcon from '@mui/icons-material/Language';
import { languageNames, useLanguage } from './terminalLanguage';

export function LanguagePicker({ compact }: { compact?: boolean }) {
  const { language, enabled, choose, t } = useLanguage();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const next = enabled[(enabled.indexOf(language) + 1) % enabled.length];
  if (enabled.length < 2) return null;
  return <Stack direction="row">
    <Button sx={{ minHeight: 48, minWidth: 42 }} onClick={() => choose(next)}>{compact ? next.toUpperCase() : languageNames[next]}</Button>
    {enabled.length > 2 && <Button sx={{ minHeight: 48, minWidth: 42 }} aria-label={t('Dil seç', 'Language')} aria-haspopup="menu" onClick={e => setAnchor(e.currentTarget)}><LanguageIcon /></Button>}
    <Menu open={!!anchor} anchorEl={anchor} onClose={() => setAnchor(null)}>
      {enabled.map(code => <MenuItem key={code} lang={code} sx={{ minHeight: 48 }} selected={code === language} onClick={() => { choose(code); setAnchor(null); }}>{languageNames[code]}</MenuItem>)}
    </Menu>
  </Stack>;
}
