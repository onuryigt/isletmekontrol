import { useId, useMemo, useRef, useState } from 'react';
import { Box, Button, IconButton, Stack, Typography } from '@mui/material';
import Close from '@mui/icons-material/Close';
import DifferenceOutlined from '@mui/icons-material/DifferenceOutlined';
import FindInPageOutlined from '@mui/icons-material/FindInPageOutlined';
import KeyboardArrowDown from '@mui/icons-material/KeyboardArrowDown';
import KeyboardArrowUp from '@mui/icons-material/KeyboardArrowUp';
import RestoreOutlined from '@mui/icons-material/RestoreOutlined';
import './ProductEditor.css';

type EditorProps = {
  path: string;
  value: string;
  baseline: string;
  compare?: string;
  onChange: (value: string) => void;
  onSave: () => void;
  onDiscard?: () => void;
  readOnly?: boolean;
  disabled?: boolean;
  saving?: boolean;
  isNew?: boolean;
};

const maxBytes = 16 * 1024;
const lines = (s: string) => s.split(/\r\n?|\n/);

function inspectJson(text: string) {
  if (!text.trim()) return { message: 'JSON içeriği boş.', line: 1 };
  try {
    JSON.parse(text);
    return null;
  } catch (error) {
    // Engine errors can include the file content. Surface only coordinates.
    const reason = error instanceof Error ? error.message : '';
    const offset = reason.match(/position (\d+)/i)?.[1];
    const line = offset ? lines(text.slice(0, Number(offset))).length : Number(reason.match(/line (\d+)/i)?.[1]);
    return { line, message: line ? `JSON hatası · ${line}. satıra git` : 'JSON biçimini kontrol edin.' };
  }
}

type Change = { sign: '+' | '−' | ' '; n: number; value: string };

// Line-based LCS, bounded for files made of thousands of short lines.
// For a large replacement show both blocks without quadratic allocation.
function changes(previous: string, current: string) {
  const a = lines(previous), b = lines(current);
  const rows: Change[] = [];
  let i = 0, j = 0, x = a.length, y = b.length;
  while (i < x && j < y && a[i] === b[j]) {
    rows.push({ sign: ' ', n: j + 1, value: b[j++] });
    i++;
  }
  while (x > i && y > j && a[x - 1] === b[y - 1]) { x--; y--; }
  const width = y - j + 1;
  const start = i, left = j;
  const cost = (x - start + 1) * width;
  const table = cost <= 250_000 ? new Uint16Array(cost) : null;
  const cell = (r: number, c: number) => (r - start) * width + c - left;
  if (table) {
    for (let r = x - 1; r >= start; r--) for (let c = y - 1; c >= left; c--) {
      table[cell(r, c)] = a[r] === b[c] ? 1 + table[cell(r + 1, c + 1)] :
        Math.max(table[cell(r + 1, c)], table[cell(r, c + 1)]);
    }
  }
  while (i < x || j < y) {
    if (i < x && j < y && a[i] === b[j]) {
      rows.push({ sign: ' ', n: j + 1, value: b[j++] });
      i++;
    } else if (i < x && (j === y || !table || table[cell(i + 1, j)] >= table[cell(i, j + 1)])) {
      rows.push({ sign: '−', n: i + 1, value: a[i++] });
    } else {
      rows.push({ sign: '+', n: j + 1, value: b[j++] });
    }
  }
  while (j < b.length) rows.push({ sign: ' ', n: j + 1, value: b[j++] });
  return rows;
}

function Comparison({ previous, current }: { previous: string; current: string }) {
  const rows = changes(previous, current);
  // Group contiguous rows to keep the DOM small even for long text files.
  const blocks: { sign: Change['sign']; text: string }[] = [];
  for (const { sign, n, value } of rows) {
    if (blocks.at(-1)?.sign !== sign) blocks.push({ sign, text: '' });
    blocks[blocks.length - 1].text += `${String(n).padStart(4)} ${sign}  ${value}\n`;
  }
  return <Box className="product-editor__diff" role="region" aria-label="Satır farkları" tabIndex={0}>
    {blocks.map(({ sign, text }, i) => <Box key={i} component="pre" sx={{
      bgcolor: sign === '+' ? 'success.light' : sign === '−' ? 'error.light' : undefined,
      color: sign === '+' ? 'success.main' : sign === '−' ? 'error.main' : 'text.secondary',
    }}>{text}</Box>)}
  </Box>;
}

// Key the native textarea as well as its UI state to keep Undo file-local.
export function ProductEditor(props: EditorProps) {
  return <FileView key={props.path} {...props} />;
}

function FileView({ path, value, baseline, compare, onChange, onDiscard, onSave, disabled, saving, readOnly, isNew }: EditorProps) {
  const input = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [finding, setFinding] = useState(false);
  const [needle, setNeedle] = useState('');
  const [caret, setCaret] = useState(0);
  const [diff, setDiff] = useState<'draft' | 'published'>();
  const hintId = useId();
  const dirty = isNew || value !== baseline;
  const locked = !!(readOnly || disabled || saving);
  const json = path.endsWith('.json');
  const bytes = useMemo(() => new TextEncoder().encode(value).length, [value]);
  const oversized = bytes > maxBytes;
  const problem = useMemo(() => json && !oversized ? inspectJson(value) : null, [value, json, oversized]);
  const normalized = value.replace(/\r\n?/g, '\n');
  const lineCount = lines(normalized).length;
  const numbers = useMemo(() => Array.from({ length: lineCount }, (_, i) => i + 1).join('\n'), [lineCount]);
  const before = normalized.slice(0, caret);
  const line = lines(before).length;
  const column = before.length - before.lastIndexOf('\n');
  const previous = diff === 'published' ? compare : diff === 'draft' ? baseline : undefined;
  const comparing = previous !== undefined && previous !== value;
  const positions = useMemo(() => {
    const result: number[] = [];
    if (needle) for (let i = normalized.indexOf(needle); i !== -1; i = normalized.indexOf(needle, i + needle.length)) result.push(i);
    return result;
  }, [needle, normalized]);
  function jump(index: number, length = 0) {
    const el = input.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(index, index + length);
    setCaret(index);
    const prefix = normalized.slice(0, index);
    el.scrollTop = Math.max(0, (lines(prefix).length - 1) * 24 - el.clientHeight / 3);
    const advance = parseFloat(window.getComputedStyle(el).fontSize) * 0.6;
    el.scrollLeft = length ? Math.max(0, (index - prefix.lastIndexOf('\n') - 1) * advance - el.clientWidth / 3) : 0;
  }
  function move(back: boolean) {
    if (!positions.length) return;
    const active = input.current;
    const selected = active && normalized.slice(active.selectionStart, active.selectionEnd) === needle;
    const next = back ? [...positions].reverse().find(p => p < caret) : positions.find(p => selected ? p > caret : p >= caret);
    jump(next ?? positions[back ? positions.length - 1 : 0], needle.length);
  }
  function openFind() {
    setFinding(true);
    requestAnimationFrame(() => search.current?.select());
  }
  return <Box component="section" className="product-editor" aria-label="Dosya düzenleyici"
    sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5, bgcolor: 'background.paper' }}
    onKeyDown={e => {
      if (e.nativeEvent.isComposing) return;
      if (e.key === 'Escape' && finding && !comparing) {
        e.stopPropagation(); setFinding(false); input.current?.focus();
      }
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      if (e.key.toLowerCase() === 's') {
        e.preventDefault(); e.stopPropagation();
        if (!locked && !e.repeat) onSave();
      } else if (!comparing && e.key.toLowerCase() === 'f') {
        e.preventDefault(); openFind();
      }
    }}>
    <Stack direction="row" alignItems="center" gap={0.5} flexWrap="wrap" sx={{ px: 1, py: 0.65 }}>
      <Typography component="h3" variant="subtitle2" sx={{ overflowWrap: 'anywhere', mr: 0.5 }}>{path}</Typography>
      <Typography variant="caption" color={dirty ? 'warning.main' : 'text.secondary'} sx={{ mr: 'auto' }}>
        {readOnly ? 'Salt okunur' : saving ? 'Kaydediliyor…' : isNew ? 'Yeni dosya' : dirty ? 'Kaydedilmedi' : 'Kayıtlı'}
      </Typography>
      {comparing ? <Button size="small" onClick={() => setDiff(undefined)}>Dosyaya dön</Button> : <>
        <IconButton aria-label="Dosyada ara" title="Dosyada ara" size="small" onClick={openFind}><FindInPageOutlined fontSize="small" /></IconButton>
        {dirty && !isNew && <Button size="small" onClick={() => setDiff('draft')} startIcon={<DifferenceOutlined />}>Değişiklikler</Button>}
        {compare !== undefined && compare !== value && <Button size="small" onClick={() => setDiff('published')}>Onaylı sürümle karşılaştır</Button>}
        {dirty && onDiscard && !readOnly && <IconButton size="small" aria-label="Bu dosyadaki değişiklikleri geri al"
          title="Bu dosyadaki değişiklikleri geri al" disabled={locked} onClick={onDiscard}><RestoreOutlined fontSize="small" /></IconButton>}
      </>}
    </Stack>
    {comparing ? <>
      <Typography component="p" variant="caption" sx={{ px: 1.5, pb: 1 }}>− {diff === 'published' ? 'Onaylı sürüm' : 'Kayıtlı taslak'} &nbsp; + Açık dosya</Typography>
      <Comparison previous={previous} current={value} />
    </> : <>
      {finding && <Stack direction="row" alignItems="center" flexWrap="wrap" gap={0.5} sx={{ px: 1, pb: 1 }}>
        <input ref={search} aria-label="Aranacak metin" placeholder="Dosyada ara" value={needle} autoComplete="off"
          onChange={e => setNeedle(e.target.value)} onKeyDown={e => {
            if (e.key === 'Enter') { e.preventDefault(); move(e.shiftKey); }
          }} />
        {needle && <Typography variant="caption" role="status">{positions.length} eşleşme</Typography>}
        <IconButton size="small" aria-label="Önceki eşleşme" disabled={!positions.length} onClick={() => move(true)}><KeyboardArrowUp /></IconButton>
        <IconButton size="small" aria-label="Sonraki eşleşme" disabled={!positions.length} onClick={() => move(false)}><KeyboardArrowDown /></IconButton>
        <IconButton size="small" aria-label="Aramayı kapat" onClick={() => { setFinding(false); input.current?.focus(); }}><Close fontSize="small" /></IconButton>
      </Stack>}
      <div className="product-editor__body">
        <div className="product-editor__gutter" ref={gutter} aria-hidden="true">{numbers}</div>
        <textarea ref={input} aria-label={`${path} içeriği`} aria-describedby={hintId} readOnly={locked} wrap="off"
          autoCorrect="off" autoCapitalize="off" spellCheck={false} autoComplete="off" value={value}
          onChange={e => onChange(e.currentTarget.value)} onSelect={e => setCaret(e.currentTarget.selectionStart)}
          onScroll={e => { if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop; }} />
      </div>
    </>}
    <Stack id={hintId} direction="row" gap={1} alignItems="center" flexWrap="wrap" sx={{ px:1.5, py:0.8 }}>
      {problem ? <Button color="error" size="small" disabled={!problem.line || comparing}
        onClick={() => jump(lines(normalized).slice(0, problem.line - 1).reduce((n, row) => n + row.length + 1, 0))}>
        {problem.message}
      </Button> : <Typography variant="caption" color="text.secondary">{json ? 'JSON' : path.endsWith('.md') ? 'Markdown' : 'Metin'}</Typography>}
      {!comparing && <Typography variant="caption" color="text.secondary">Satır {line} · Sütun {column}</Typography>}
      <Typography variant="caption" color={oversized ? 'error.main' : 'text.secondary'} sx={{ ml:'auto' }}>
        {oversized && 'Sınır aşıldı · '}{bytes.toLocaleString('tr-TR')} / 16.384 bayt
      </Typography>
    </Stack>
    {json && <Typography component="p" variant="caption" color="text.secondary" sx={{ px:1.5, pb:1 }}>
      {path === 'product.json'
        ? 'key ürün kodunu, version sürümü, requires bağımlılıkları, description açıklamayı belirtir.'
        : 'branches şube sayısı, period ödeme dönemidir. Beklenen toplamı expectedTotalKurus alanına kuruş olarak yazabilirsiniz.'}
    </Typography>}
  </Box>;
}
