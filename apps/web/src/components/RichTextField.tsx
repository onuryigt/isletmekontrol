/**
 * Küçük yazı düzenleyici: başlık, kalın, eğik, altı çizili, liste, alıntı ve bağlantı. Yapıştırılan metin biçimsiz girer.
 * HTML'i sunucu temizler (yalnız izinli etiketler kalır); alan açılışta kayıtlı, temizlenmiş metni gösterir.
 */
import FormatBoldIcon from '@mui/icons-material/FormatBold';
import FormatItalicIcon from '@mui/icons-material/FormatItalic';
import FormatListBulletedIcon from '@mui/icons-material/FormatListBulleted';
import FormatListNumberedIcon from '@mui/icons-material/FormatListNumbered';
import FormatQuoteIcon from '@mui/icons-material/FormatQuote';
import FormatUnderlinedIcon from '@mui/icons-material/FormatUnderlined';
import LinkIcon from '@mui/icons-material/Link';
import LinkOffIcon from '@mui/icons-material/LinkOff';
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormHelperText, IconButton, Stack, TextField, Typography } from '@mui/material';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';

import { t } from '../i18n';

/** Tarayıcı listeyi paragrafın içine koyabilir; HTML yeniden okununca boş paragraf kalır, o atılır (bilinçli boş satırda `br` vardır). */
const tidy = (html: string) => {
  const body = new DOMParser().parseFromString(html, 'text/html').body;
  for (const p of body.querySelectorAll('p')) if (!p.hasChildNodes()) p.remove();
  return body.innerHTML;
};
const LINK = /^(https:\/\/[^\s]+|\/[^\s/][^\s]*)$/;

export function RichTextField({ label, initial, onChange, helperText, error }: { label: string; initial: string; onChange(html: string): void; helperText?: ReactNode; error?: boolean }) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const range = useRef<Range | null>(null);
  const [link, setLink] = useState<string | null>(null);
  // Tarayıcının düzenlediği alanı React yeniden çizmez: metin yalnız açılışta yazılır, imleç kaymaz.
  const first = useRef(initial);
  useEffect(() => {
    if (box.current) box.current.innerHTML = first.current;
  }, []);
  const report = () => onChange(tidy(box.current?.innerHTML ?? ''));
  const run = (command: string, value?: string) => {
    box.current?.focus();
    document.execCommand('defaultParagraphSeparator', false, 'p');
    document.execCommand(command, false, value);
    report();
  };
  const block = (tag: string) => run('formatBlock', String(document.queryCommandValue('formatBlock')).toLowerCase() === tag ? 'p' : tag);
  const openLink = () => {
    const s = window.getSelection();
    range.current = s && s.rangeCount && box.current?.contains(s.anchorNode) ? s.getRangeAt(0).cloneRange() : null;
    setLink('https://');
  };
  const addLink = () => {
    const url = link!.trim();
    setLink(null);
    box.current?.focus();
    const s = window.getSelection();
    if (range.current && s) {
      s.removeAllRanges();
      s.addRange(range.current);
    }
    // Yazı seçilmediyse adresin kendisi yazılır.
    if (!s || s.isCollapsed) run('insertHTML', `<a href="${url.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}">${url.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</a>`);
    else run('createLink', url);
  };
  const tools: [string, ReactNode, () => void][] = [
    [t('Başlık'), <Typography key="h2" component="span" fontWeight={700}>H1</Typography>, () => block('h2')],
    [t('Alt başlık'), <Typography key="h3" component="span" fontWeight={700} fontSize={13}>H2</Typography>, () => block('h3')],
    [t('Kalın'), <FormatBoldIcon key="b" />, () => run('bold')],
    [t('Eğik'), <FormatItalicIcon key="i" />, () => run('italic')],
    [t('Altı çizili'), <FormatUnderlinedIcon key="u" />, () => run('underline')],
    [t('Liste'), <FormatListBulletedIcon key="ul" />, () => run('insertUnorderedList')],
    [t('Numaralı liste'), <FormatListNumberedIcon key="ol" />, () => run('insertOrderedList')],
    [t('Alıntı'), <FormatQuoteIcon key="q" />, () => block('blockquote')],
    [t('Bağlantı ekle'), <LinkIcon key="a" />, openLink],
    [t('Bağlantıyı kaldır'), <LinkOffIcon key="na" />, () => run('unlink')],
  ];
  return (
    <Box>
      <Typography id={id} variant="body2" color={error ? 'error' : 'text.secondary'} sx={{ mb: 0.5 }}>{label}</Typography>
      <Box sx={{ border: 1, borderColor: error ? 'error.main' : 'divider', borderRadius: 1, '&:focus-within': { borderColor: 'primary.main' } }}>
        <Stack direction="row" flexWrap="wrap" role="toolbar" aria-label={t('Yazı biçimi')} sx={{ borderBottom: 1, borderColor: 'divider' }}>
          {tools.map(([name, icon, act]) => (
            // Düğmeye basınca seçim kaybolmasın.
            <IconButton key={name} aria-label={name} title={name} onMouseDown={(e) => e.preventDefault()} onClick={act} sx={{ width: 44, height: 44, borderRadius: 1 }}>{icon}</IconButton>
          ))}
        </Stack>
        <Box
          ref={box}
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          aria-labelledby={id}
          tabIndex={0}
          onInput={report}
          onPaste={(e) => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); report(); }}
          onDrop={(e) => e.preventDefault()}
          sx={{ minHeight: 180, maxHeight: '45vh', overflowY: 'auto', p: 1.5, outline: 'none', overflowWrap: 'anywhere', '& a': { color: 'primary.main', textDecoration: 'underline' }, '& > :first-of-type': { mt: 0 }, '& blockquote': { borderInlineStart: 3, borderColor: 'divider', paddingInlineStart: 1.5, mx: 0 }, '& h2': { fontSize: 20 }, '& h3': { fontSize: 17 } }}
        />
      </Box>
      {helperText && <FormHelperText error={error}>{helperText}</FormHelperText>}
      {link !== null && (
        <Dialog open onClose={() => setLink(null)} fullWidth maxWidth="xs" aria-labelledby={id + 'l'}>
          <DialogTitle id={id + 'l'}>{t('Bağlantı ekle')}</DialogTitle>
          <DialogContent>
            <TextField autoFocus fullWidth margin="dense" label={t('Adres')} value={link} onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); if (LINK.test(link.trim())) addLink(); } }} helperText={t('https:// ile başlayan adres ya da /menu gibi uygulama sayfası')} />
          </DialogContent>
          <DialogActions>
            <Button sx={{ minHeight: 44 }} onClick={() => setLink(null)}>{t('Vazgeç')}</Button>
            <Button variant="contained" sx={{ minHeight: 44 }} disabled={!LINK.test(link.trim())} onClick={addLink}>{t('Ekle')}</Button>
          </DialogActions>
        </Dialog>
      )}
    </Box>
  );
}
