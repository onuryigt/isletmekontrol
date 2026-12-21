/**
 * Asistan (56. aşama): üst çubuktaki çekmecede ve Yapay zekâ sayfasında
 * aynı bileşen. Hazır sorular kişinin kendi yetkisiyle, kredi harcamadan
 * yanıtlanır; serbest soru ve belge bir sağlayıcı ve kredi ister.
 */
import AttachFileIcon from '@mui/icons-material/AttachFile';
import CloseIcon from '@mui/icons-material/Close';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import HistoryIcon from '@mui/icons-material/History';
import AddCommentIcon from '@mui/icons-material/AddCommentOutlined';
import SendIcon from '@mui/icons-material/Send';
import MicIcon from '@mui/icons-material/Mic';
import ThumbDownIcon from '@mui/icons-material/ThumbDownOutlined';
import ThumbUpIcon from '@mui/icons-material/ThumbUpOutlined';
import {
  Alert,
  Box,
  Button,
  Chip,
  IconButton,
  InputAdornment,
  ListSubheader,
  MenuItem,
  Select,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type ChangeEvent, type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import {
  AI_INVALIDATE,
  type AiCategory,
  type AiMessage,
  type AskResponse,
  AttachmentError,
  type AiEffort,
  balanceTone,
  chartable,
  type ChartData,
  EFFORT_LABEL,
  speechRecognitionCtor,
  filterPresets,
  fmtCredits,
  modelsByProvider,
  multiplierLabel,
  readAttachment,
  useAiOverview,
  useConversation,
  useConversations,
} from '../../lib/ai';
import { fmtDateTime } from '../../lib/format';
import { can } from '../../lib/permissions';
import { useAccess, useSession } from '../../lib/session';
import { useDebounced } from '../../lib/useDebounced';
import { ConfirmDialog, ErrorAlert, Loading } from '../common';
import { StatusBadge } from '../ui';
import { t as translate } from '../../i18n';

type View = 'chat' | 'history';

/** Yanıt tablosunun basit çubuk grafiği (kütüphanesiz SVG). */
export function AnswerChart({ data }: { data: ChartData }) {
  const max = Math.max(...data.points.map((p) => Math.abs(p.value)), 1);
  const row = 22;
  const labelW = 120;
  const width = 360;
  const barW = width - labelW - 70;
  const fmt = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 });
  return (
    <Box sx={{ mt: 1, overflowX: 'auto' }}>
      <svg role="img" aria-label={translate('{column} grafiği', { column: data.column })} viewBox={`0 0 ${width} ${data.points.length * row + 4}`} width="100%" style={{ maxWidth: width }}>
        {data.points.map((p, i) => {
          const w = Math.max(1, Math.round((Math.abs(p.value) / max) * barW));
          const y = i * row + 2;
          return (
            <g key={i}>
              <text x={labelW - 6} y={y + 14} textAnchor="end" fontSize="11" fill="currentColor">
                {p.label.length > 18 ? `${p.label.slice(0, 17)}…` : p.label}
              </text>
              <rect x={labelW} y={y + 3} width={w} height={row - 8} rx={3} fill={p.value < 0 ? '#c0504d' : '#2f6fdf'} />
              <text x={labelW + w + 4} y={y + 14} fontSize="11" fill="currentColor">
                {fmt.format(p.value)}
              </text>
            </g>
          );
        })}
      </svg>
    </Box>
  );
}

function MessageBubble({ m, onPick, onRate }: { m: AiMessage; onPick(key: string, question: string): void; onRate?(id: string, rating: 1 | -1): void }) {
  const mine = m.role === 'USER';
  const chart = mine ? null : chartable(m.table);
  const [asChart, setAsChart] = useState(false);
  return (
    <Box sx={{ alignSelf: mine ? 'flex-end' : 'stretch', maxWidth: mine ? '85%' : '100%' }} data-testid={mine ? 'ai-user-message' : 'ai-answer'}>
      <Box
        sx={(t) => ({
          px: 1.5,
          py: 1,
          borderRadius: 2,
          border: '1px solid',
          borderColor: 'divider',
          bgcolor: mine ? t.palette.action.hover : 'background.paper',
        })}
      >
        {m.attachmentName && (
          <Typography variant="caption" color="text.secondary" component="div">
            {translate('Eklenen belge:')}{' '}{m.attachmentName}
          </Typography>
        )}
        <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>
          {m.content}
        </Typography>
        {chart && (
          <ToggleButtonGroup size="small" exclusive value={asChart ? 'chart' : 'table'} onChange={(_e, v) => v && setAsChart(v === 'chart')} sx={{ mt: 1 }} aria-label={translate('Yanıt görünümü')}>
            <ToggleButton value="table">{translate('Tablo')}</ToggleButton>
            <ToggleButton value="chart">{translate('Grafik')}</ToggleButton>
          </ToggleButtonGroup>
        )}
        {chart && asChart && <AnswerChart data={chart} />}
        {m.table && m.table.rows.length > 0 && !(chart && asChart) && (
          <TableContainer sx={{ mt: 1, maxHeight: 260 }}>
            <Table size="small" aria-label={translate('Yanıt tablosu')}>
              <TableHead>
                <TableRow>
                  {m.table.columns.map((c) => (
                    <TableCell key={c}>{c}</TableCell>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {m.table.rows.map((r, i) => (
                  <TableRow key={i}>
                    {r.map((c, j) => (
                      <TableCell key={j} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                        {c}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
        {m.suggestions && m.suggestions.length > 0 && (
          <Stack direction="row" spacing={0.75} useFlexGap sx={{ mt: 1, flexWrap: 'wrap' }}>
            {m.suggestions.map((s) => (
              <Chip key={s.key} size="small" variant="outlined" label={s.question} onClick={() => onPick(s.key, s.question)} />
            ))}
          </Stack>
        )}
      </Box>
      {!mine && (
        <Stack direction="row" spacing={1} useFlexGap sx={{ mt: 0.5, flexWrap: 'wrap', alignItems: 'center' }}>
          {m.sources
            .filter((s) => s.path)
            .map((s) => (
              <Button key={s.path + s.label} size="small" component={RouterLink} to={s.path} sx={{ px: 0.5, minWidth: 0 }}>
                {s.label}
              </Button>
            ))}
          <Typography variant="caption" color="text.secondary">
            {m.credits > 0 ? translate('{fmtCredits} harcandı', { fmtCredits: fmtCredits(m.credits) }) : translate('Kredi harcanmadı')}
          </Typography>
          {onRate && (
            <>
              <Tooltip title={translate('Yararlı')}>
                <IconButton size="small" aria-label={translate('Yanıt yararlı')} aria-pressed={m.rating === 1} color={m.rating === 1 ? 'primary' : 'default'} onClick={() => onRate(m.id, 1)}>
                  <ThumbUpIcon fontSize="inherit" />
                </IconButton>
              </Tooltip>
              <Tooltip title={translate('Yararlı değil')}>
                <IconButton size="small" aria-label={translate('Yanıt yararlı değil')} aria-pressed={m.rating === -1} color={m.rating === -1 ? 'error' : 'default'} onClick={() => onRate(m.id, -1)}>
                  <ThumbDownIcon fontSize="inherit" />
                </IconButton>
              </Tooltip>
            </>
          )}
        </Stack>
      )}
    </Box>
  );
}

function History({ onOpen, activeId, onDeleted }: { onOpen(id: string): void; activeId: string | null; onDeleted(id: string): void }) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<'newest' | 'oldest'>('newest');
  const term = useDebounced(q, 250);
  const list = useConversations({ q: term || undefined, sort });
  const { api } = useSession();
  const qc = useQueryClient();
  const [deleting, setDeleting] = useState<{ id: string; title: string } | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/ai/conversations/${id}`),
    onSuccess: async (_r, id) => {
      setDeleting(null);
      onDeleted(id);
      await qc.invalidateQueries({ queryKey: ['ai-conversations'] });
    },
  });
  return (
    <Stack spacing={1.5}>
      <Stack direction="row" spacing={1} alignItems="center">
        <TextField size="small" fullWidth label={translate('Geçmişte ara')} value={q} onChange={(e) => setQ(e.target.value)} />
        <Select size="small" value={sort} onChange={(e) => setSort(e.target.value as 'newest' | 'oldest')} inputProps={{ 'aria-label': translate('Sıralama') }}>
          <MenuItem value="newest">{translate('En yeni')}</MenuItem>
          <MenuItem value="oldest">{translate('En eski')}</MenuItem>
        </Select>
      </Stack>
      <ErrorAlert error={list.error} />
      {list.isPending ? (
        <Loading rows={2} />
      ) : list.data!.items.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {term ? translate('Aramaya uyan konuşma yok.') : translate('Henüz konuşma yok.')}
        </Typography>
      ) : (
        <Stack spacing={0.5} component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }} aria-label={translate('Konuşma geçmişi')}>
          {list.data!.items.map((c) => (
            <Stack
              key={c.id}
              component="li"
              direction="row"
              alignItems="center"
              sx={{ border: '1px solid', borderColor: c.id === activeId ? 'text.primary' : 'divider', borderRadius: 2, pl: 1.5 }}
            >
              <Box sx={{ flex: 1, minWidth: 0, py: 0.75, cursor: 'pointer' }} onClick={() => onOpen(c.id)}>
                <Typography variant="body2" noWrap fontWeight={600}>
                  {c.title}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {fmtDateTime(c.lastMessageAt)} · {translate('{n} mesaj', { n: c.messageCount })} · {c.creditsUsed ? fmtCredits(c.creditsUsed) : translate('kredisiz')}
                </Typography>
              </Box>
              <Tooltip title={translate('Konuşmayı sil')}>
                <IconButton aria-label={translate('{title} konuşmasını sil', { title: c.title })} onClick={() => setDeleting({ id: c.id, title: c.title })}>
                  <DeleteIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            </Stack>
          ))}
        </Stack>
      )}
      <Typography variant="caption" color="text.secondary">
        {translate('Konuşmalar yalnızca size görünür ve {n} gün saklanır.', { n: list.data?.retentionDays ?? 90 })}
      </Typography>
      <ConfirmDialog
        open={!!deleting}
        title={translate('Konuşma silinsin mi?')}
        text={translate('"{v}" konuşması ve bütün mesajları kalıcı olarak silinir.', { v: deleting?.title ?? '' })}
        confirmLabel={translate('Sil')}
        danger
        busy={remove.isPending}
        error={remove.error}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        onClose={() => setDeleting(null)}
      />
    </Stack>
  );
}

export function AssistantPanel({ onClose, compact = false }: { onClose?: () => void; compact?: boolean }) {
  const overview = useAiOverview();
  const { api, user } = useSession();
  const access = useAccess();
  const qc = useQueryClient();
  const [view, setView] = useState<View>('chat');
  const [conversationId, setConversationId] = useState<string | null>(null);
  const conversation = useConversation(conversationId);
  const [pending, setPending] = useState<AiMessage[]>([]);
  const [text, setText] = useState('');
  const [model, setModel] = useState('auto');
  const [effort, setEffort] = useState<AiEffort>('medium');
  const [listening, setListening] = useState(false);
  const [rated, setRated] = useState<Record<string, 1 | -1 | null>>({});
  const Speech = speechRecognitionCtor();
  const rate = useMutation({
    mutationFn: (v: { id: string; rating: 1 | -1 }) => api.post<{ rating: 1 | -1 | null }>(`/ai/messages/${v.id}/rating`, { rating: v.rating }),
    onSuccess: (res, v) => setRated((r) => ({ ...r, [v.id]: res.rating })),
  });
  const [attachment, setAttachment] = useState<{ name: string; text: string } | null>(null);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [presetQ, setPresetQ] = useState('');
  const [category, setCategory] = useState<AiCategory | 'ALL'>('ALL');
  const fileRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const ask = useMutation({
    mutationFn: (body: object) => api.post<AskResponse>('/ai/ask', body),
    onSuccess: async (res) => {
      setConversationId(res.conversation.id);
      setPending(res.messages);
      setText('');
      setAttachment(null);
      await Promise.all(AI_INVALIDATE.map((k) => qc.invalidateQueries({ queryKey: [k] })));
    },
  });

  useEffect(() => {
    // Sunucudaki konuşma gelince geçici mesajlar bırakılır.
    if (conversation.data) setPending([]);
  }, [conversation.data]);

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' });
  }, [conversation.data, pending]);

  const messages = useMemo(() => {
    const saved = conversation.data?.messages ?? [];
    const ids = new Set(saved.map((m) => m.id));
    return [...saved, ...pending.filter((m) => !ids.has(m.id))];
  }, [conversation.data, pending]);

  if (overview.isPending) return <Loading rows={3} />;
  if (overview.error) return <ErrorAlert error={overview.error} onRetry={() => overview.refetch()} />;
  const o = overview.data!;
  const featured = o.presets.filter((p) => p.featured);
  const filtered = filterPresets(o.presets, presetQ, category);
  const firstName = (user?.fullName ?? '').split(/\s+/)[0];
  const canFree = o.features.freeText;
  const canDoc = o.features.document;

  const send = (body: { text: string; tool?: string }) => {
    if (ask.isPending) return;
    ask.mutate({ ...body, ...(conversationId ? { conversationId } : {}), ...(model !== 'auto' ? { model } : {}), ...(effort !== 'medium' ? { effort } : {}), ...(attachment ? { attachment } : {}) });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    send({ text: t });
  };
  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try {
      setAttachment(await readAttachment(f));
      setAttachError(null);
    } catch (err) {
      setAttachError(err instanceof AttachmentError ? err.message : translate('Belge okunamadı.'));
    }
  };
  const listen = () => {
    if (!Speech || listening) return;
    const rec = new Speech() as {
      lang: string;
      interimResults: boolean;
      maxAlternatives: number;
      onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
      onend: (() => void) | null;
      onerror: (() => void) | null;
      start(): void;
    };
    rec.lang = 'tr-TR';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      const said = e.results[0]?.[0]?.transcript ?? '';
      if (said) setText((t) => `${t ? `${t} ` : ''}${said}`.slice(0, 2000));
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    setListening(true);
    rec.start();
  };
  const fresh = () => {
    setConversationId(null);
    setPending([]);
    setView('chat');
    ask.reset();
  };

  return (
    <Stack spacing={1.5} sx={{ height: '100%', minHeight: 0 }}>
      <Stack direction="row" alignItems="center" spacing={1}>
        <Typography component="h2" variant="h6" sx={{ flex: 1 }}>
          {translate('Asistan')}
        </Typography>
        <Tooltip title={translate('Bu ay kalan: {fmtCredits} (aylık {fmtCredits2})', { fmtCredits: fmtCredits(o.balance.balance), fmtCredits2: fmtCredits(o.balance.monthly.granted) })}>
          <span>
            <StatusBadge status={balanceTone(o.balance)} label={fmtCredits(o.balance.balance)} />
          </span>
        </Tooltip>
        <Tooltip title={translate('Yeni konuşma')}>
          <IconButton aria-label={translate('Yeni konuşma')} onClick={fresh}>
            <AddCommentIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        <Tooltip title={translate('Geçmiş')}>
          <IconButton aria-label={translate('Konuşma geçmişi')} aria-pressed={view === 'history'} onClick={() => setView(view === 'history' ? 'chat' : 'history')}>
            <HistoryIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        {onClose && (
          <IconButton aria-label={translate('Asistanı kapat')} onClick={onClose}>
            <CloseIcon fontSize="small" />
          </IconButton>
        )}
      </Stack>

      {!o.features.assistant && <Alert severity="info">{translate('Asistan yapay zekâ ayarlarında kapatılmış.')}</Alert>}

      {view === 'history' ? (
        <History
          activeId={conversationId}
          onOpen={(id) => {
            setConversationId(id);
            setPending([]);
            setView('chat');
          }}
          onDeleted={(id) => id === conversationId && fresh()}
        />
      ) : (
        <>
          <Box sx={{ flex: 1, minHeight: compact ? 200 : 280, overflowY: 'auto' }}>
            {messages.length === 0 ? (
              <Stack spacing={1.5}>
                <Typography variant="h5" component="p">
                  {o.greeting}
                  {firstName ? `, ${firstName}` : ''}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {translate('İşletmenizle ilgili soruları kendi yetkinizle yanıtlarım. Hazır sorular kredi harcamaz.')}
                </Typography>
                {o.presets.length === 0 ? (
                  <Alert severity="info">{translate('Yetkinizde yanıtlayabileceğim hazır soru yok.')}</Alert>
                ) : (
                  <Stack spacing={0.75} aria-label={translate('Önerilen sorular')}>
                    {featured.map((p) => (
                      <Button key={p.key} variant="outlined" sx={{ justifyContent: 'flex-start', textAlign: 'left' }} onClick={() => send({ text: p.question, tool: p.key })} disabled={!o.features.assistant}>
                        {p.question}
                      </Button>
                    ))}
                    <Button size="small" sx={{ alignSelf: 'flex-start' }} onClick={() => setMore((v) => !v)} aria-expanded={more}>
                      {more ? 'Daha az soru' : 'Daha fazla soru'}
                    </Button>
                  </Stack>
                )}
                {more && (
                  <Stack spacing={1}>
                    <TextField size="small" label={translate('Soru ara')} value={presetQ} onChange={(e) => setPresetQ(e.target.value)} />
                    <ToggleButtonGroup size="small" exclusive value={category} onChange={(_e, v) => v && setCategory(v)} aria-label={translate('Soru kategorisi')} sx={{ flexWrap: 'wrap' }}>
                      <ToggleButton value="ALL">{translate('Hepsi')}</ToggleButton>
                      {o.categories.map((c) => (
                        <ToggleButton key={c.key} value={c.key}>
                          {c.label}
                        </ToggleButton>
                      ))}
                    </ToggleButtonGroup>
                    {filtered.length === 0 ? (
                      <Typography variant="body2" color="text.secondary">
                        {translate('Bu kategoride yetkinize uyan soru yok.')}
                      </Typography>
                    ) : (
                      <Stack spacing={0.5} aria-label={translate('Bütün sorular')}>
                        {filtered.map((p) => (
                          <Button key={p.key} size="small" sx={{ justifyContent: 'flex-start', textAlign: 'left' }} onClick={() => send({ text: p.question, tool: p.key })}>
                            {p.question}
                          </Button>
                        ))}
                      </Stack>
                    )}
                  </Stack>
                )}
              </Stack>
            ) : (
              <Stack spacing={1.5} aria-live="polite">
                {conversation.isFetching && !conversation.data && <Loading rows={2} />}
                {messages.map((m) => (
                  <MessageBubble
                    key={m.id}
                    m={m.id in rated ? { ...m, rating: rated[m.id] } : m}
                    onPick={(key, question) => send({ text: question, tool: key })}
                    onRate={m.role === 'ASSISTANT' ? (id, rating) => rate.mutate({ id, rating }) : undefined}
                  />
                ))}
                <div ref={endRef} />
              </Stack>
            )}
          </Box>

          <ErrorAlert error={ask.error ?? conversation.error ?? rate.error} />
          {attachError && <Alert severity="warning">{attachError}</Alert>}
          {!canFree && (
            <Typography variant="caption" color="text.secondary">
              {o.providerAvailable
                ? translate('Serbest soru yapay zekâ ayarlarında kapalı; hazır sorular çalışır.')
                : translate('Serbest soru ve belge okuma için bir yapay zekâ sağlayıcısı tanımlı değil; hazır sorular ve onlara benzeyen sorular yanıtlanır.')}
            </Typography>
          )}
          {o.features.invoiceRead && can(access.data, 'INVOICE_CREATE') && (
            <Button size="small" component={RouterLink} to="/panel/finans/faturalar/yeni" sx={{ alignSelf: 'flex-start' }}>
              {translate('Fatura fotoğrafından taslak oluştur')}
            </Button>
          )}
          {o.balance.exhausted && <Alert severity="warning">{translate('Bu ayın kredisi bitti. Hazır sorular kredi harcamadan çalışmaya devam eder.')}</Alert>}

          <Box component="form" onSubmit={submit}>
            {attachment && (
              <Chip size="small" sx={{ mb: 1 }} label={translate('Belge: {name}', { name: attachment.name })} onDelete={() => setAttachment(null)} />
            )}
            <TextField
              fullWidth
              size="small"
              multiline
              maxRows={4}
              label={translate('Sorunuzu yazın')}
              value={text}
              onChange={(e) => setText(e.target.value.slice(0, 2000))}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) submit(e);
              }}
              disabled={!o.features.assistant}
              slotProps={{
                input: {
                  endAdornment: (
                    <InputAdornment position="end">
                      <Tooltip title={canDoc ? translate('Belge ekle (.txt, .csv, .md, .json)') : translate('Belge okuma için sağlayıcı gerekir')}>
                        <span>
                          <IconButton aria-label={translate('Belge ekle')} onClick={() => fileRef.current?.click()} disabled={!o.features.assistant}>
                            <AttachFileIcon fontSize="small" />
                          </IconButton>
                        </span>
                      </Tooltip>
                      {Speech && (
                        <Tooltip title={listening ? 'Dinleniyor…' : translate('Sesle sor')}>
                          <span>
                            <IconButton aria-label={translate('Sesle sor')} aria-pressed={listening} color={listening ? 'error' : 'default'} onClick={listen} disabled={!o.features.assistant || listening}>
                              <MicIcon fontSize="small" />
                            </IconButton>
                          </span>
                        </Tooltip>
                      )}
                      <IconButton type="submit" aria-label={translate('Gönder')} disabled={!text.trim() || ask.isPending || !o.features.assistant}>
                        <SendIcon fontSize="small" />
                      </IconButton>
                    </InputAdornment>
                  ),
                },
              }}
            />
            <input ref={fileRef} type="file" hidden accept=".txt,.csv,.md,.json,text/plain,text/csv,application/json" onChange={onFile} data-testid="ai-file" />
          </Box>
          {canFree && (
            <Stack direction="row" spacing={1} alignItems="center">
              <Typography variant="caption" color="text.secondary">
                {translate('Yanıt')}
              </Typography>
              <ToggleButtonGroup size="small" exclusive value={effort} onChange={(_e, v: AiEffort | null) => v && setEffort(v)} aria-label={translate('Yanıt ayrıntısı')}>
                {(Object.keys(EFFORT_LABEL) as AiEffort[]).map((k) => (
                  <ToggleButton key={k} value={k}>
                    {EFFORT_LABEL[k]}
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>
            </Stack>
          )}
          {o.models.length > 0 && (
            <Stack direction="row" spacing={1} alignItems="center">
              <Typography variant="caption" color="text.secondary">
                {translate('Model')}
              </Typography>
              <Select size="small" value={model} onChange={(e) => setModel(e.target.value)} inputProps={{ 'aria-label': translate('Model') }} sx={{ minWidth: 200 }}>
                <MenuItem value="auto">{translate('Otomatik')}</MenuItem>
                {modelsByProvider(o.models).flatMap((g) => [
                  <ListSubheader key={`h-${g.provider}`}>{g.label}</ListSubheader>,
                  ...g.models.map((m) => (
                    <MenuItem key={m.key} value={m.key}>
                      {m.label} · {multiplierLabel(m.creditMultiplier)}
                      {m.recommended ? translate(' · Önerilen') : ''}
                    </MenuItem>
                  )),
                ])}
              </Select>
            </Stack>
          )}
        </>
      )}
    </Stack>
  );
}
