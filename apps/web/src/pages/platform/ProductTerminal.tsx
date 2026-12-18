import ContentCopyOutlined from '@mui/icons-material/ContentCopyOutlined';
import HistoryOutlined from '@mui/icons-material/HistoryOutlined';
import RestoreOutlined from '@mui/icons-material/RestoreOutlined';
import TerminalOutlined from '@mui/icons-material/TerminalOutlined';
import { Alert, Box, Button, Chip, LinearProgress, MenuItem, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import { useEffect, useId, useState } from 'react';
import { darkTokens } from '../../design/tokens';
import { useDs } from '../../design/ds';
import { searchKey } from '../panel/market/catalog';

const levels = { info: 'Bilgi', warning: 'Uyarı', error: 'Hata' };
const colors = { info: darkTokens.accent, warning: darkTokens.warn, error: darkTokens.crit };
const actions = { save: 'Taslak kaydı', test: 'Test', restore: 'Geri alma', publish: 'Onay' };

interface RunLine {
  code: string;
  level: keyof typeof levels;
  message: string;
  file: string;
  durationMs: number;
}

export interface StudioRun {
  revision: number;
  createdAt: string;
  actor: string;
  ok: boolean;
  stale: boolean;
  durationMs: number;
  lines: RunLine[];
}

export interface StudioEntry {
  revision: number;
  action: keyof typeof actions;
  reason: string;
  createdAt: string;
  actor: string;
  sourceRevision?: number;
  ok?: boolean;
}

interface Props {
  report: StudioRun | null;
  runs: StudioRun[];
  files: string[];
  history: StudioEntry[];
  revision: number;
  publishedRevision: number | null;
  disabled: boolean;
  running?: boolean;
  dirty?: boolean;
  onOpenFile(path: string): void;
  onRestore?(revision: number): void;
}

const clock = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'medium', timeStyle: 'medium' });
const stamp = (time: string) => clock.format(new Date(time));
const actorLabel = (id: string) => 'Yönetici ' + id.slice(0, 8);
const summary = (run: StudioRun) => run.ok ? 'Test geçti' : 'Test başarısız';
const runId = (run: StudioRun) => run.revision + '/' + run.createdAt;
const bar = { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1.25 };

function Output({ run, current, files, onOpenFile, disabled, dirty, running }: Pick<Props, 'files' | 'onOpenFile' | 'disabled' | 'dirty' | 'running'> & {
  run: StudioRun; current: boolean;
}) {
  const [term, setTerm] = useState('');
  const [level, setLevel] = useState('all');
  const [copy, setCopy] = useState('');
  useEffect(() => {
    if (!copy) return;
    const timer = setTimeout(() => setCopy(''), 3500);
    return () => clearTimeout(timer);
  }, [copy]);
  const query = searchKey(term.trim());
  const lines = run.lines.filter(line => (level === 'all' || line.level === level)
    && searchKey([line.code, line.file, line.message].join(' ')).includes(query));
  const stale = !current || run.stale || dirty;
  const details = [summary(run), 'r' + run.revision, stamp(run.createdAt), run.durationMs + ' ms',
    stale ? 'Geçmiş sonuç' : 'Son sonuç', lines.length + '/' + run.lines.length + ' satır'].join(' · ');
  const copyVisible = async () => {
    try {
      await navigator.clipboard.writeText([details, ...lines.map(l =>
        [levels[l.level], l.code, l.file, l.message, l.durationMs + ' ms'].filter(Boolean).join('  '))].join('\n'));
      setCopy('Görünen satırlar kopyalandı.');
    } catch {
      setCopy('Panoya erişilemedi. Çıktıdan metin seçip kopyalayın.');
    }
  };

  return <Stack spacing={1.5}>
    <Box sx={bar} role="status">
      <Chip color={stale ? 'warning' : run.ok ? 'success' : 'error'} label={summary(run)} />
      <Typography variant="body2" color="text.secondary" title={run.actor}>
        r{run.revision} · {stamp(run.createdAt)} · {actorLabel(run.actor)} · {run.durationMs} ms
      </Typography>
    </Box>
    {stale && !running && <Alert severity={current ? 'warning' : 'info'}>
      {!current ? 'Geçmiş bir test sonucu gösteriliyor. Güncel taslak için son testi kontrol edin.'
        : dirty ? 'Kaydedilmemiş değişiklikler bu teste dahil değil. Kaydettikten sonra testi tekrarlayın.'
          : 'Bu test artık geçerli değil. Güncel ayarlarla yeniden test edin.'}
    </Alert>}
    <Box sx={bar}>
      <TextField size="small" type="search" label="Kod, dosya veya ileti ara" value={term}
        onChange={e => setTerm(e.target.value)} sx={{ flex: '1 1 190px' }} />
      <TextField size="small" select label="Düzey" value={level} onChange={e => setLevel(e.target.value)} sx={{ minWidth: 136 }}>
        <MenuItem value="all">Tümü ({run.lines.length})</MenuItem>
        {Object.entries(levels).map(([v, label]) => <MenuItem key={v} value={v}>
          {label} ({run.lines.filter(l => l.level === v).length})
        </MenuItem>)}
      </TextField>
      <Button size="small" startIcon={<ContentCopyOutlined />} disabled={!lines.length} onClick={copyVisible}>
        Çıktıyı kopyala
      </Button>
    </Box>
    {copy && <Typography variant="body2" role="status">{copy}</Typography>}
    <Box role="region" aria-label="Test çıktısı" tabIndex={0} sx={{
      bgcolor: darkTokens.bg, color: darkTokens.ink, borderRadius: 2, maxHeight: 340, overflow: 'auto',
      overflowWrap: 'anywhere', font: '13px/1.6 ui-monospace, Menlo, Consolas, monospace',
    }}>
      <Box sx={{ ...bar, px: 1.5, py: 1, bgcolor: darkTokens.surface, color: darkTokens.ink2 }}>
        <TerminalOutlined fontSize="small" /> {lines.length} / {run.lines.length} satır
        <Box sx={{ ml: 'auto', color: darkTokens.ink2 }}>
          {run.lines.filter(l => l.level === 'error').length} hata · {run.lines.filter(l => l.level === 'warning').length} uyarı
        </Box>
      </Box>
      {lines.map((line, index) => <Box key={index} sx={{ px: 1.5, py: 1, borderTop: '1px solid ' + darkTokens.line }}>
        <Box sx={{ ...bar, gap: 1 }}>
          <strong style={{ color: colors[line.level] }}>{levels[line.level]}</strong>
          <span>{line.code}</span>
          {line.file && (files.includes(line.file) && current && !disabled
            ? <Button size="small" onClick={() => onOpenFile(line.file)} aria-label={line.file + ' dosyasını aç'}
              sx={{ font: 'inherit', color: darkTokens.accent, p: 0, textDecoration: 'underline', minWidth: 0, textTransform: 'none' }}>
              {line.file}
            </Button> : <span>{line.file}</span>)}
          <Box sx={{ ml: 'auto', color: darkTokens.ink3 }}>{line.durationMs} ms</Box>
        </Box>
        <Box sx={{ color: darkTokens.ink2, whiteSpace: 'pre-wrap' }}>{line.message}</Box>
      </Box>)}
      {!lines.length && <Box sx={{ p: 2 }}>
        {run.lines.length ? 'Aramayla eşleşen satır yok.' : 'Test ayrıntı üretmedi.'}
      </Box>}
    </Box>
  </Stack>;
}

function History({ history, runs, revision, publishedRevision, onRestore, disabled, dirty, running, showRun }: Props & {
  showRun(run: StudioRun): void;
}) {
  const ds = useDs();
  const [term, setTerm] = useState('');
  const [action, setAction] = useState('all');
  const query = searchKey(term.trim());
  const rows = history.filter(entry => (action === 'all' || action === entry.action) &&
    searchKey(['r' + entry.revision, entry.reason, entry.actor, stamp(entry.createdAt), actions[entry.action]].join(' ')).includes(query));
  if (!history.length) return <Typography color="text.secondary" variant="body2">Henüz kayıtlı işlem yok.</Typography>;
  return <Stack spacing={1.5}>
    <Box sx={bar}>
      <TextField size="small" type="search" label="Sürüm, gerekçe veya kullanıcı" value={term}
        onChange={e => setTerm(e.target.value)} sx={{ flex: '1 1 238px' }} />
      <TextField size="small" select label="İşlem" value={action} onChange={e => setAction(e.target.value)} sx={{ minWidth: 146 }}>
        <MenuItem value="all">Tümü</MenuItem>
        {Object.entries(actions).map(([v, label]) => <MenuItem key={v} value={v}>{label}</MenuItem>)}
      </TextField>
      <Typography variant="caption" color="text.secondary">{rows.length} / {history.length} işlem</Typography>
    </Box>
    <Box role="region" aria-label="Ürün işlemleri" tabIndex={0} sx={{ maxHeight: 378, overflow: 'auto', overflowWrap: 'anywhere' }}>
      {rows.map((entry, index) => {
        const run = entry.action === 'test' && runs.find(r => r.createdAt === entry.createdAt && r.revision === entry.revision);
        const snapshot = entry.action === 'save' || entry.action === 'restore';
        return <Box key={index} sx={{ ...bar, py: 1.5, borderBottom: '1px solid ' + ds.line }}>
          <Stack spacing={0.5} sx={{ flex: '1 1 270px', minWidth: 0 }}>
            <Box sx={{ ...bar, gap: 0.75 }}>
              <Typography variant="body2" fontWeight={650}>{actions[entry.action]} · r{entry.revision}</Typography>
              {entry.sourceRevision != null && <Typography variant="caption">Kaynak r{entry.sourceRevision}</Typography>}
              {entry.action === 'test' && typeof entry.ok === 'boolean' &&
                <Chip color={entry.ok ? 'success' : 'error'} size="small" label={entry.ok ? 'Geçti' : 'Başarısız'} />}
              {snapshot && entry.revision === revision && <Chip size="small" label="Güncel taslak" />}
              {entry.action === 'publish' && entry.revision === publishedRevision &&
                <Chip color="info" size="small" label="Onaylı" />}
            </Box>
            <Typography variant="caption" color="text.secondary" title={entry.actor}>{stamp(entry.createdAt)} · {actorLabel(entry.actor)}</Typography>
            {entry.reason && <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{entry.reason}</Typography>}
          </Stack>
          {run && <Button onClick={() => showRun(run)} size="small" disabled={running}>Çıktıyı gör</Button>}
          {onRestore && snapshot && entry.revision !== revision &&
            <Button size="small" startIcon={<RestoreOutlined />} disabled={disabled || dirty || running}
              onClick={() => onRestore(entry.revision)}>Taslağa geri al</Button>}
        </Box>;
      })}
      {!rows.length && <Typography variant="body2" color="text.secondary">Bu filtrede işlem yok.</Typography>}
    </Box>
  </Stack>;
}

export function ProductTerminal(props: Props) {
  const { report, runs, running, dirty, revision } = props;
  const [tab, setTab] = useState(0);
  const [selected, setSelected] = useState('');
  const id = useId();
  const ds = useDs();
  const run = runs.find(r => runId(r) === selected) ?? report;
  const latest = report && run && runId(report) === runId(run);
  useEffect(() => {
    if (running) {
      setSelected('');
      setTab(0);
    }
  }, [running]);

  return <Box sx={{ minWidth: 0, bgcolor: ds.surface, border: '1px solid ' + ds.line, borderRadius: 2 }}>
    <Tabs value={tab} onChange={(_, next) => setTab(next)} aria-label="Ürün kayıtları"
      variant="scrollable" scrollButtons="auto" sx={{ px: 1.5 }}>
      <Tab id={id+'-output'} aria-controls={id+'-output-panel'} icon={<TerminalOutlined fontSize="small" />}
        iconPosition="start" label="Test terminali" />
      <Tab id={id+'-history'} aria-controls={id+'-history-panel'} icon={<HistoryOutlined fontSize="small" />}
        iconPosition="start" label="İşlem geçmişi" />
    </Tabs>
    <Box role="tabpanel" hidden={tab !== 0} id={id+'-output-panel'} aria-labelledby={id+'-output'} sx={{ p: 2 }}>
      <Stack spacing={1.5}>
        <Typography variant="body2" color="text.secondary">
          Dosya kuralları ve örnek fiyat hesabı kontrol edilir. Canlı sağlayıcıya istek gönderilmez.
        </Typography>
        {running && <><LinearProgress /><Typography variant="body2" role="status">Kayıtlı taslak test ediliyor…</Typography></>}
        {run && runs.length > 1 && <TextField label="Test kaydı" size="small" select value={runId(run)} disabled={running}
          onChange={e => setSelected(e.target.value)} fullWidth>
          {runs.map(r => <MenuItem key={runId(r)} value={runId(r)} sx={{ whiteSpace: 'normal' }}>
            {report && runId(report) === runId(r) ? 'Son test · ' : ''}r{r.revision} · {stamp(r.createdAt)} · {summary(r)}
          </MenuItem>)}
        </TextField>}
        {run ? <Output key={runId(run)} {...props} run={run} current={!!latest && run.revision === revision} />
          : !running && <Typography variant="body2" role="status">
            Henüz test yapılmadı. {dirty ? 'Değişiklikleri kaydedin ve testi çalıştırın.' : 'İlk testi çalıştırdığınızda sonuç burada görünür.'}
          </Typography>}
      </Stack>
    </Box>
    <Box role="tabpanel" hidden={tab !== 1} id={id+'-history-panel'} aria-labelledby={id+'-history'} sx={{ p: 2 }}>
      <History {...props} showRun={r => { setSelected(runId(r)); setTab(0); }} />
    </Box>
  </Box>;
}
