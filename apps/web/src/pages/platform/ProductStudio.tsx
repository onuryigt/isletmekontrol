import ArrowBackRounded from '@mui/icons-material/ArrowBackRounded';
import DataObjectRounded from '@mui/icons-material/DataObjectRounded';
import DeleteOutlineRounded from '@mui/icons-material/DeleteOutlineRounded';
import DescriptionOutlined from '@mui/icons-material/DescriptionOutlined';
import FactCheckOutlined from '@mui/icons-material/FactCheckOutlined';
import FolderOpenOutlined from '@mui/icons-material/FolderOpenOutlined';
import NoteAddOutlined from '@mui/icons-material/NoteAddOutlined';
import PlayArrowRounded from '@mui/icons-material/PlayArrowRounded';
import PublishRounded from '@mui/icons-material/PublishRounded';
import RefreshRounded from '@mui/icons-material/RefreshRounded';
import SaveOutlined from '@mui/icons-material/SaveOutlined';
import { Alert, Box, Button, ButtonBase, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  IconButton, LinearProgress, Stack, TextField, Tooltip, Typography } from '@mui/material';
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../../api/client';
import { ErrorAlert, Loading } from '../../components/common';
import { useDs } from '../../design/ds';
import { fmtDateTime } from '../../lib/format';
import type { MarketPricing } from './marketPricing';
import { usePlatform } from './platformApi';
import { ProductRollout } from './ProductRollout';
import { ProductEditor } from './ProductEditor';
import { ProductTerminal, type StudioEntry, type StudioRun } from './ProductTerminal';
import './ProductStudio.css';

export type StudioFile = { name: string; content: string };
export interface StudioWorkspace {
  key: string;
  revision: number;
  files: StudioFile[];
  publishedRevision: number | null;
  publishedFiles: StudioFile[] | null;
  lastRun: StudioRun | null;
  history: StudioEntry[];
  runs: StudioRun[];
}
type Props = { item: MarketPricing['items'][number]; onClose(): void; onChange?(): void };
type Action = 'save' | 'publish' | 'restore' | 'test' | 'reload';
type Prompt = Exclude<Action, 'test'> | 'close' | 'add' | 'remove' | 'discard';
const prompts: Record<Prompt, [string, string]> = {
  save: ['Taslağı incele', 'Kaydı onayla'],
  publish: ['Sürümü onayla', 'Onayı tamamla'],
  restore: ['Eski sürümü taslağa al', 'Geri yükle'],
  reload: ['Sunucu sürümünü aç', 'Değişiklikleri bırak'],
  close: ['Markete dön', 'Kaydetmeden çık'],
  add: ['Yeni dosya', 'Dosyayı ekle'],
  remove: ['Dosyayı taslaktan çıkar', 'Dosyayı çıkar'],
  discard: ['Dosyadaki düzenlemeyi geri al', 'Düzenlemeyi bırak'],
};
const fixed = (name: string) => name === 'product.json' || name === 'acceptance.json';
const isTest = (name: string) => name.endsWith('.test.json') || name === 'acceptance.json';
const filename = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}\.(?:test\.json|md|txt)$/;
const fileSize = (f: StudioFile) => new TextEncoder().encode(f.content).length;
const kb = (n: number) => (n / 1024).toLocaleString('tr-TR', { maximumFractionDigits: 1 }) + ' KiB';
function changes(before: StudioFile[], after: StudioFile[]) {
  return [...new Set([...before, ...after].map(f => f.name))].flatMap(name => {
    const a = before.find(f => f.name === name);
    const b = after.find(f => f.name === name);
    return a?.content === b?.content ? [] : [{ name, label: !a ? 'Yeni' : !b ? 'Silindi' : 'Değişti' }];
  });
}

// Keep uncommitted text in this mounted workspace only. Do not persist it in
// localStorage, query caches or a background retry queue shared by operators.
export function ProductStudio(props: Props) {
  return <Workspace key={props.item.key} {...props} />;
}
function Workspace({ item, onChange, onClose }: Props) {
  const ds = useDs();
  const api = usePlatform();
  const path = '/platform/product-studio/' + encodeURIComponent(item.key);
  const [data, setData] = useState<StudioWorkspace>();
  const [files, setFiles] = useState<StudioFile[]>([]);
  const [selected, select] = useState('product.json');
  const [prompt, setPrompt] = useState<Prompt>();
  const [source, setSource] = useState<number>();
  const [reason, setReason] = useState('');
  const [name, setName] = useState('');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState<Action>();
  const [error, setError] = useState<unknown>();
  const [notice, setNotice] = useState('');
  const [conflict, setConflict] = useState(false);
  const lock = useRef(false);
  const terminal = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const edits = changes(data?.files ?? [], files);
  const dirty = edits.length > 0;
  const active = files.find(f => f.name === selected) ?? files[0];
  const original = data?.files.find(f => f.name === active?.name);
  const published = data?.publishedFiles?.find(f => f.name === active?.name);
  const bytes = files.reduce((n, f) => n + fileSize(f), 0);
  const tooLarge = bytes > 65536 || files.some(f => fileSize(f) > 16384);
  const run = data?.lastRun;
  const approved = data && data.publishedRevision === data.revision;
  const stale = !!run && (run.stale || run.revision !== data?.revision || dirty || conflict);
  const canSave = !!data && !!files.length && dirty && !tooLarge && !conflict && !busy;
  const canTest = !!data && !dirty && !conflict && !busy;
  const canApprove = canTest && run?.ok && !stale && !approved;
  const newName = name.trim();
  const duplicate = files.some(f => f.name.toLowerCase() === newName.toLowerCase());
  const missing = ['product.json', 'acceptance.json'].filter(required => !files.some(f => f.name === required));
  const validName = (filename.test(newName) || fixed(newName)) && !duplicate && files.length < 16;
  const needsReason = prompt === 'save' || prompt === 'publish' || prompt === 'restore';

  useEffect(() => {
    let disposed = false;
    api.get<StudioWorkspace>(path).then(res => {
      if (disposed) return;
      if (res.key !== item.key) throw new Error('Ürün eşleşmedi.');
      setData(res);
      setFiles(res.files);
    }).catch(e => { if (!disposed) setError(e); });
    return () => { disposed = true; };
  }, [api, path, item.key]);
  useEffect(() => {
    if (!dirty && !busy) return;
    const prevent = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener('beforeunload', prevent);
    return () => window.removeEventListener('beforeunload', prevent);
  }, [dirty, busy]);
  const show = (target: HTMLDivElement | null) => requestAnimationFrame(() =>
    target?.scrollIntoView?.({ block: 'nearest' }));
  function ask(next: Prompt) {
    setReason('');
    setName('');
    setPrompt(next);
  }
  function close() {
    if (busy || prompt) return;
    if (dirty) ask('close');
    else onClose();
  }
  function openFile(name: string) {
    if (files.some(f => f.name === name)) {
      select(name);
      show(editor.current);
    }
  }
  function update(next: StudioFile[]) {
    setFiles(next);
    setNotice('');
  }
  async function request(action: Action) {
    if (lock.current || (action !== 'reload' && !data)) return;
    lock.current = true;
    setPrompt(undefined);
    setBusy(action);
    setError(undefined);
    setNotice('');
    if (action === 'test') show(terminal.current);
    try {
      const revision = data?.revision;
      const note = { revision, reason: reason.trim() };
      const res = action === 'reload' ? await api.get<StudioWorkspace>(path)
        : action === 'save' ? await api.put<StudioWorkspace>(path, { ...note, files })
        : await api.post<StudioWorkspace>(path + '/' + action,
          action === 'test' ? { revision } : action === 'restore' ? { ...note, sourceRevision: source } : note);
      if (res.key !== item.key) throw new Error('Ürün eşleşmedi.');
      setData(res);
      setFiles(res.files);
      setConflict(false);
      setSearch('');
      setNotice({
        reload: 'Sunucudaki dosyalar açıldı.',
        save: 'Taslak kaydedildi. Bu sürüm için testi çalıştırın.',
        test: '',
        publish: 'Dosya sürümü onaylandı. Şube ayarları değişmedi.',
        restore: 'Dosyalar yeni bir taslağa alındı. Onay için tekrar test edin.',
      }[action]);
      if (action !== 'reload') onChange?.();
      if (action === 'test') show(terminal.current);
      else body.current?.scrollTo?.(0, 0);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) setConflict(true);
      setError(err);
      body.current?.scrollTo?.(0, 0);
    } finally {
      lock.current = false;
      setBusy(undefined);
    }
  }
  function confirm() {
    if (!prompt || busy || (needsReason && reason.trim().length < 12)) return;
    setPrompt(undefined);
    switch (prompt) {
      case 'close': onClose(); break;
      case 'add':
        if (!validName) return;
        update([...files, { name: newName, content: newName === 'product.json'
          ? JSON.stringify({ key: item.key, version: item.version, requires: item.requires.filter(k => k !== item.key), description: item.description }, null, 2)
          : isTest(newName) ? JSON.stringify({ branches: newName === 'acceptance.json' ? 1 : 2, period: 'MONTHLY' }, null, 2) : '' }]);
        select(newName);
        setSearch('');
        show(editor.current);
        break;
      case 'remove':
      case 'discard':
        if (prompt === 'discard' && original) update(files.map(f => f === active ? original : f));
        else if (!fixed(active.name)) {
          update(files.filter(f => f !== active));
          select('product.json');
        }
        break;
      default: void request(prompt);
    }
  }
  const visible = files.filter(f => f.name.toLowerCase().includes(search.trim().toLowerCase()));
  const blockedReason = conflict ? 'Devam etmek için sunucu sürümünü açın.'
    : tooLarge ? 'Dosya başına 16 KiB, toplamda 64 KiB sınırını aşmayın.'
    : dirty ? 'Test etmek için önce taslağı kaydedin.'
    : stale ? 'Test sonucu güncel değil. Testi yeniden çalıştırın.'
    : !run ? 'İlk test bekleniyor.'
    : !run.ok ? 'Test hatalarını düzeltip tekrar deneyin.'
    : approved ? 'Bu sürüm daha önce onaylandı.' : 'Dosya sürümü onay bekliyor.';
  return <Dialog fullScreen open onClose={close} aria-labelledby="studio-product-name"
    slotProps={{ paper: { sx: { bgcolor: ds.bg, color: ds.ink } } }}
    onKeyDown={e => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.key.toLowerCase() === 'k') { e.preventDefault(); e.stopPropagation(); }
      if (e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!prompt && canSave) ask('save');
      }
    }}>
    <Box className="product-studio__bar" sx={{ bgcolor: ds.surface, borderBottom: 1, borderColor: ds.line }}>
      <Box className="product-studio__row">
        <Tooltip title="Markete dön">
          <span><IconButton disabled={!!busy} aria-label="Markete dön" onClick={close}><ArrowBackRounded /></IconButton></span>
        </Tooltip>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="caption" color="text.secondary">Market / {item.kind === 'module' ? 'Modül' : 'Entegrasyon'} / {item.key}</Typography>
          <Typography component="h1" id="studio-product-name" variant="h6">{item.label} · Ürün dosyaları</Typography>
        </Box>
        <Tooltip title="Yenile">
          <span><IconButton disabled={!!busy || !data} aria-label="Yenile" onClick={() => dirty ? ask('reload') : void request('reload')}><RefreshRounded /></IconButton></span>
        </Tooltip>
        {data && <Box className="product-studio__actions">
          <Button startIcon={<SaveOutlined />} variant="outlined" disabled={!canSave} onClick={() => ask('save')}>Taslağı kaydet</Button>
          <Button startIcon={<PlayArrowRounded />} variant="outlined" disabled={!canTest} onClick={() => void request('test')}>
            {busy === 'test' ? 'Test ediliyor…' : 'Testi çalıştır'}
          </Button>
          <Button startIcon={<PublishRounded />} variant="contained" disabled={!canApprove} onClick={() => ask('publish')}>Sürümü onayla</Button>
        </Box>}
      </Box>
      {busy && <LinearProgress />}
    </Box>
    <DialogContent ref={body} sx={{ p: 0, scrollPadding: '16px' }}>
      <Box className="product-studio__body">
        <ErrorAlert error={error} onRetry={!data && !busy ? () => void request('reload') : undefined} />
        {!data && !error && <Loading label="Ürün dosyaları yükleniyor" />}
        {conflict && <Alert severity="warning" action={<Button disabled={!!busy} color="inherit" onClick={() => dirty ? ask('reload') : void request('reload')}>Sunucu sürümünü aç</Button>}>
          {dirty ? 'Taslak korunuyor. Kaybetmek istemediğiniz değişiklikleri önce kopyalayın.' : 'Sunucu durumunu yenileyip tekrar deneyin.'}
        </Alert>}
        {notice && <Alert severity="success" onClose={() => setNotice('')}>{notice}</Alert>}
        {data && <>
          <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap">
            <Chip size="small" variant="outlined" label={'Dosya sürümü · ' + data.revision} />
            <Chip size="small" variant="outlined" label={data.publishedRevision == null ? 'Onaylı sürüm yok' : 'Onaylı · ' + data.publishedRevision} />
            {run && <Chip size="small" color={stale ? 'warning' : run.ok ? 'success' : 'error'}
              label={'Son test · ' + (stale ? 'Güncel değil' : run.ok ? 'Geçti' : 'Başarısız') + ' · ' + fmtDateTime(run.createdAt)} />}
            <Typography variant="body2" color={tooLarge ? ds.crit : ds.ink2} role="status">{blockedReason}</Typography>
            <ProductRollout item={item} publishedRevision={data.publishedRevision} disabled={!!busy || dirty || conflict} />
          </Stack>
          <div className="product-studio__grid">
            <Box component="aside" aria-label="Ürün dosyaları" className="product-studio__explorer"
              sx={{ bgcolor: ds.surface, border: 1, borderColor: ds.line, borderRadius: 2 }}>
              <Stack direction="row" alignItems="center" gap={1}>
                <FolderOpenOutlined sx={{ color: ds.accent }} />
                <Typography component="h2" variant="subtitle1" fontWeight={700}>Dosyalar</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ ml:'auto' }}>{files.length}/16 · {kb(bytes)}</Typography>
              </Stack>
              <TextField size="small" fullWidth type="search" label="Dosya ara" value={search} onChange={e => setSearch(e.target.value)} />
              <div className="product-studio__files">
                {visible.map(f => {
                  const Icon = isTest(f.name) ? FactCheckOutlined : fixed(f.name) ? DataObjectRounded : DescriptionOutlined;
                  const change = edits.find(d => d.name === f.name);
                  const issue = !stale && run?.lines.some(l => l.file === f.name && l.level === 'error');
                  return <ButtonBase key={f.name} disabled={!!busy} className="product-studio__file" aria-current={active === f ? 'true' : undefined}
                    onClick={() => openFile(f.name)} sx={{ bgcolor: active === f ? ds.accentSoft : undefined, borderRadius: 1,
                      color: active === f ? ds.accent : ds.ink, '&:hover': { bgcolor: ds.surface2 }, '&:focus-visible': { outline: '2px solid ' + ds.accent } }}>
                    <Icon fontSize="small" />
                    <span>{f.name}</span>
                    <Typography variant="caption" color={issue ? ds.crit : ds.warn}>{issue ? 'Hata' : change?.label}</Typography>
                  </ButtonBase>;
                })}
                {!visible.length && <Typography variant="body2" color="text.secondary">Eşleşen dosya yok.</Typography>}
              </div>
              {missing.length > 0 && <Typography variant="body2" color="error">Eksik dosyaları ekleyin · {missing.join(', ')}</Typography>}
              {edits.filter(e => e.label === 'Silindi').map(e => <Button key={e.name} disabled={!!busy || files.length >= 16 || files.some(f => f.name.toLowerCase() === e.name.toLowerCase())}
                sx={{ overflowWrap: 'anywhere' }} onClick={() => {
                  const removed = data.files.find(f => f.name === e.name);
                  if (removed) {
                    update([...files, removed]);
                    setSearch('');
                    select(e.name);
                  }
                }}>{e.name} silme işlemini geri al</Button>)}
              <Button variant="outlined" disabled={!!busy || files.length >= 16} startIcon={<NoteAddOutlined />} onClick={() => ask('add')}>Yeni dosya</Button>
              {active && !fixed(active.name) && <Button color="error" disabled={!!busy} startIcon={<DeleteOutlineRounded />} onClick={() => ask('remove')}>Seçili dosyayı çıkar</Button>}
              <Typography variant="caption" color="text.secondary">Anahtar, parola ve müşteri bilgisi girmeyin. Testler dosyaları ve tarifeyi denetler. Sağlayıcılara istek gönderilmez.</Typography>
            </Box>
            <div ref={editor} className="product-studio__editor">
              {active && <ProductEditor key={active.name} path={active.name} value={active.content} baseline={original?.content ?? ''}
                compare={published?.content} isNew={!original} disabled={!!busy} saving={busy === 'save'}
                onChange={content => update(files.map(f => f === active ? { ...f, content } : f))}
                onSave={() => { if (canSave && !prompt) ask('save'); }} onDiscard={() => ask('discard')} />}
            </div>
          </div>
          <div ref={terminal} className="product-studio__terminal">
            <ProductTerminal revision={data.revision} publishedRevision={data.publishedRevision} files={files.map(f => f.name)}
              report={run ?? null} history={data.history} runs={data.runs} disabled={!!busy || conflict} dirty={dirty}
              running={busy === 'test'} onOpenFile={openFile} onRestore={rev => { setSource(rev); ask('restore'); }} />
          </div>
        </>}
      </Box>
    </DialogContent>
    {prompt && <Dialog open fullWidth maxWidth="sm" onClose={() => setPrompt(undefined)} aria-labelledby="studio-action">
      <DialogTitle id="studio-action">{prompts[prompt][0]}</DialogTitle>
      <DialogContent>
        <Stack gap={1.5} sx={{ pt: 1, overflowWrap: 'anywhere' }}>
          <Typography fontWeight={650}>{item.label} · {item.key}</Typography>
          {prompt === 'add' && <>
            <TextField label="Dosya adı" value={name} autoFocus onChange={e => setName(e.target.value)}
              error={!!name && !validName} helperText={duplicate ? 'Bu ad zaten kullanılıyor.' : 'İngilizce harf veya rakamla başlayın. Ad en fazla 48 karakter olabilir. Kısa çizgi ve alt çizgi kullanabilirsiniz.'} />
            <Typography variant="body2">Örnek seçin veya kendi dosya adınızı yazın. Test dosyası için örnek senaryo oluşturulur.</Typography>
            <Stack direction="row" gap={1} flexWrap="wrap">
              {[...missing, 'subeler.test.json', 'kurulum.md', 'notlar.txt'].map(example =>
                <Button variant="outlined" key={example} onClick={() => setName(example)}>{example}</Button>)}
            </Stack>
          </>}
          {prompt === 'close' && <Typography>Kaydedilmemiş {edits.length} dosya değişikliği kaybolacak.</Typography>}
          {prompt === 'reload' && <Typography>Yerel değişiklikler silinecek ve sunucudaki son dosyalar açılacak.</Typography>}
          {prompt === 'discard' && <Typography>{active?.name} için kaydetmediğiniz düzenlemeler silinecek.</Typography>}
          {prompt === 'remove' && <Typography>{active?.name} taslaktan çıkarılacak. Sunucuda değişiklik yapmak için taslağı kaydedin.</Typography>}
          {prompt === 'restore' && <Typography>{source} numaralı sürüm yeni bir taslağa kopyalanacak. Onaylı sürüm korunacak.</Typography>}
          {prompt === 'save' && <Typography>Değişiklikler birlikte kaydedilecek. Yeni dosya sürümünü tekrar test edin.</Typography>}
          {prompt === 'publish' && <Typography>{data?.revision} numaralı sürüm merkezi dosya kaydında onaylanacak. Şubelere dağıtım yapılmaz. Çalışan entegrasyonlar ve fiyatlar değişmez.</Typography>}
          {(prompt === 'save' || prompt === 'publish') &&
            (prompt === 'save' ? edits : changes(data?.publishedFiles ?? [], files)).map(change =>
              <Stack direction="row" gap={1} justifyContent="space-between" key={change.name}>
                <code>{change.name}</code><Chip size="small" label={change.label} />
              </Stack>)}
          {needsReason && <TextField multiline minRows={2} autoFocus label="İşlem gerekçesi" value={reason} onChange={e => setReason(e.target.value)}
            slotProps={{ htmlInput: { maxLength: 300 } }} helperText="12–300 karakter yazın. Gerekçe işlem geçmişine eklenir." />}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => setPrompt(undefined)}>Vazgeç</Button>
        <Button variant="contained" disabled={!!busy || (prompt === 'add' && !validName) || (needsReason && (reason.trim().length < 12 || reason.trim().length > 300))}
          onClick={confirm}>{prompts[prompt][1]}</Button>
      </DialogActions>
    </Dialog>}
  </Dialog>;
}
