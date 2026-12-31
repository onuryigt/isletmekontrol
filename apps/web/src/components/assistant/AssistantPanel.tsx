import { documentRate } from '../../lib/documentRate';
/**
 * Asistan (56. aşama): üst çubuktaki çekmecede ve Yapay zekâ sayfasında
 * aynı bileşen. Hazır sorular kişinin kendi yetkisiyle, kredi harcamadan
 * yanıtlanır; serbest soru ve belge bir sağlayıcı ve kredi ister.
 */
import AttachFileIcon from '@mui/icons-material/AttachFile';
import CloseIcon from '@mui/icons-material/Close';
import ArchiveIcon from '@mui/icons-material/ArchiveOutlined';
import DoneAllIcon from '@mui/icons-material/DoneAll';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import EditIcon from '@mui/icons-material/EditOutlined';
import ReceiptIcon from '@mui/icons-material/ReceiptLongOutlined';
import UnarchiveIcon from '@mui/icons-material/UnarchiveOutlined';
import HistoryIcon from '@mui/icons-material/History';
import AddCommentIcon from '@mui/icons-material/AddCommentOutlined';
import SendIcon from '@mui/icons-material/Send';
import GraphicEqIcon from '@mui/icons-material/GraphicEq';
import MicIcon from '@mui/icons-material/Mic';
import StopIcon from '@mui/icons-material/StopCircleOutlined';
import DockIcon from '@mui/icons-material/ViewSidebarOutlined';
import ThumbDownIcon from '@mui/icons-material/ThumbDownOutlined';
import ThumbUpIcon from '@mui/icons-material/ThumbUpOutlined';
import {
  Autocomplete,
  Alert,
  Box,
  Button,
  ButtonBase,
  Checkbox,
  FormControlLabel,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  InputAdornment,
  MenuItem,
  Select,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type ChangeEvent, type FormEvent, Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ApiError } from '../../api/client';
import {
  AI_INVALIDATE,
  AI_PATH,
  type AiConversationRow,
  type AiMessage,
  type AiModel,
  type AiRun,
  type AskResponse,
  AttachmentError,
  type AiEffort,
  balanceTone,
  chartOptions,
  type ChartData,
  type ConversationTopic,
  EFFORT_LABEL,
  effortsOf,
  nearestEffort,
  fmtCredits,
  INVOICE_FILE_ACCEPT,
  type InvoiceDraftResponse,
  INVOICE_TEXT_ACCEPT,
  type InvoiceReading,
  isInvoiceFile,
  isInvoiceText,
  MAX_QUESTION,
  modelsByProvider,
  multiplierLabel,
  readAttachment,
  joinAttachments,
  ATTACHMENT_ACCEPT,
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_MAX_FILES,
  type Attachment,
  runOpen,
  TOPIC_KEYS,
  TOPIC_LABEL,
  useAiOverview,
  CHAT_WINDOW,
  useConversation,
  useConversations,
  useRun,
} from '../../lib/ai';
import { fold } from '../../lib/fold';
import { fmtDateTime } from '../../lib/format';
import { can, isOwner } from '../../lib/permissions';
import { useBranches } from '../../lib/queries';
import { useAccess, useSession } from '../../lib/session';
import { useDebounced } from '../../lib/useDebounced';
import { newOpId } from '../../pages/pos/posApi';
import { ConfirmDialog, ErrorAlert, Loading } from '../common';
import { estimateConversations } from '../shell/ConversationEstimate';
import { StatusBadge } from '../ui';
import { ASSISTANT_CHART_COLORS } from '../../design/tokens';
import { currentLocale, numberFormat, t as translate } from '../../i18n';
import { AnswerCopy } from './AnswerCopy';
import { AnswerDownload } from './AnswerDownload';
import { MicCheck } from './MicCheck';
import { SpeechLanguageButton } from './SpeechLanguageButton';
import { useDictation } from './useDictation';
import { InvoiceReadingCard } from './InvoiceReadingCard';
import { documentFile, FileQuestionCard, questionFileType, SentFiles, useFileQuestion } from './AssistantFile';
import { AssistantGuide } from './AssistantGuide';
import { AssistantActions, AssistantStart } from './AssistantStart';
import { AnswerInfo, ChatUsage, ReportsRead, RetryAnswer, RunFailed, RunProgress, TurnCost } from './AssistantRun';
import { AnswerText, GroundingNote, isPanelSource, sourceLabel } from './AnswerSources';

type View = 'chat' | 'history';

/** Yanıt tablosunun basit çubuk grafiği (kütüphanesiz SVG). */
export function AnswerChart({ data }: { data: ChartData }) {
  const values = data.points.map(p => p.value);
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const row = 40;
  const width = 360;
  const x = (v: number) => 2 + (v - min) / (max - min || 1) * (width - 4);
  const zero = x(0);
  const fmt = new Intl.NumberFormat(currentLocale(), { maximumFractionDigits: 2 });
  return (
    <Box sx={{ mt: 1, overflowX: 'auto' }}>
      <Typography variant="caption" component="div" color="text.secondary">{data.column}</Typography>
      <svg direction="ltr" role="img" data-answer-chart aria-label={translate('{column} grafiği', { column: data.column })} viewBox={`0 0 ${width} ${data.points.length * row + 4}`} width="100%" style={{ maxWidth: width }}>
        {data.points.map((p, i) => {
          const end = x(p.value);
          const y = i * row + 2;
          const text = p.text ?? fmt.format(p.value);
          const labelLimit = Math.max(8, 42 - text.length);
          return (
            <g key={i}>
              <title>{p.label + ': ' + text}</title>
              <text x={2} y={y + 14} fontSize="12" fill="currentColor">
                {p.label.length > labelLimit ? p.label.slice(0, labelLimit - 1) + '…' : p.label}
              </text>
              <text x={width - 2} y={y + 14} textAnchor="end" fontSize="12" fill="currentColor">{text}</text>
              <rect x={Math.min(zero, end)} y={y + 20} width={Math.abs(end - zero)} height={12} rx={2}
                fill={p.value < 0 ? ASSISTANT_CHART_COLORS.negative : ASSISTANT_CHART_COLORS.positive} />
              <line x1={zero} x2={zero} y1={y + 18} y2={y + 34} stroke="currentColor" strokeOpacity={0.65} />
            </g>
          );
        })}
      </svg>
    </Box>
  );
}

/** Aynı verinin çizgi hâli; sıralı satırlarda (gün, saat) gidişi gösterir. */
export function AnswerLine({ data }: { data: ChartData }) {
  const width = 360, height = 170, pad = 14, top = 22, bottom = height - 24;
  const values = data.points.map((p) => p.value);
  const low = Math.min(0, ...values), high = Math.max(0, ...values);
  const x = (i: number) => pad + (i * (width - 2 * pad)) / Math.max(1, data.points.length - 1);
  const y = (v: number) => bottom - ((v - low) / (high - low || 1)) * (bottom - top);
  const fmt = new Intl.NumberFormat(currentLocale(), { maximumFractionDigits: 2 });
  const text = (i: number) => data.points[i]!.text ?? fmt.format(data.points[i]!.value);
  const peak = values.indexOf(Math.max(...values)), last = data.points.length - 1;
  const short = (s: string) => (s.length > 18 ? `${s.slice(0, 17)}…` : s);
  const anchor = (i: number) => (x(i) < width / 3 ? 'start' : x(i) > (2 * width) / 3 ? 'end' : 'middle');
  const [picked, setPicked] = useState<number | null>(null);
  // Ad başına düşen yer yetiyorsa hepsi yazılır; yetmezse uçlar, öbürleri noktaya dokununca okunur.
  const slot = (width - 2 * pad) / Math.max(1, last);
  const allFit = data.points.every((p) => short(p.label).length * 6.5 + 8 <= slot);
  const named = data.points.map((_, i) => i).filter((i) => allFit || i === 0 || i === last);
  return (
    <Box sx={{ mt: 1, overflowX: 'auto' }}>
      <Typography variant="caption" component="div" color="text.secondary">{data.column}</Typography>
      <svg direction="ltr" role="img" data-answer-chart aria-label={translate('{column} grafiği', { column: data.column })} viewBox={`0 0 ${width} ${height}`} width="100%" style={{ maxWidth: width }}>
        <line x1={pad} x2={width - pad} y1={y(0)} y2={y(0)} stroke="currentColor" strokeOpacity={0.25} />
        <polyline fill="none" stroke={ASSISTANT_CHART_COLORS.positive} strokeWidth={2} strokeLinejoin="round" points={data.points.map((p, i) => `${x(i)},${y(p.value)}`).join(' ')} />
        {data.points.map((_, i) => (
          <rect key={i} data-point x={x(i) - slot / 2} y={0} width={slot} height={height} fill="transparent" style={{ cursor: 'pointer' }} onClick={() => setPicked(i)} />
        ))}
        {data.points.map((p, i) => (
          <circle key={i} cx={x(i)} cy={y(p.value)} r={4} style={{ cursor: 'pointer' }} onClick={() => setPicked(i)} fill={ASSISTANT_CHART_COLORS.positive}><title>{`${p.label}: ${text(i)}`}</title></circle>
        ))}
        <text x={x(peak)} y={y(values[peak]!) - 9} textAnchor={anchor(peak)} fontSize="11" fill="currentColor">{text(peak)}</text>
        {named.map((i) => (
          <text key={i} x={x(i)} y={height - 6} textAnchor={i === 0 ? 'start' : i === last ? 'end' : 'middle'} fontSize="11" fill="currentColor">{short(data.points[i]!.label)}</text>
        ))}
      </svg>
      {picked !== null && data.points[picked] && (
        <Typography role="status" variant="caption" component="div" sx={{ fontWeight: 600 }}>{`${data.points[picked].label}: ${text(picked)}`}</Typography>
      )}
    </Box>
  );
}

function MessageBubble({ m, turn, superseded, models = [], files, onPick, onRate, disabled }: { m: AiMessage; /** Bu sekmede duruyorsa sorunun dosyaları. */ files?: File[] | null; /** Kişinin sorusunda son yanıt: süre ve toplam kredi. */ turn?: AiMessage; /** Aynı sorunun daha yeni yanıtı ya da düzenlenmiş hâli var. */ superseded?: boolean; models?: AiModel[]; disabled: boolean; onPick(key: string, question: string): void; onRate?(id: string, rating: 1 | -1): void }) {
  const linked = m.sources.filter((s) => isPanelSource(s.path));
  const mine = m.role === 'USER';
  const locale = currentLocale();
  const series = useMemo(() => mine ? [] : chartOptions(m.table), [mine, m.table, locale]);
  const [measure, setMeasure] = useState('');
  const chart = series.find(s => s.column === measure) ?? series[0];
  const [shape, setShape] = useState<'table' | 'chart' | 'line'>('chart');
  const asChart = !!chart && shape !== 'table';
  // Grafik tek ölçü gösterir; başka sütunu olan yanıtta tablo da altında kalır.
  const asTable = !asChart || (m.table?.columns.length ?? 0) > 2;
  const bubble = useRef<HTMLDivElement>(null);
  return (
    <Box ref={bubble} sx={{ alignSelf: mine ? 'flex-end' : 'stretch', maxWidth: mine ? '85%' : '100%' }} data-testid={mine ? 'ai-user-message' : 'ai-answer'}>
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
        {superseded && <Typography variant="overline" component="div" color="text.secondary" sx={{ lineHeight: 1.6 }}>{mine ? translate('Önceki soru') : translate('Önceki yanıt')}</Typography>}
        {m.attachmentName && (
          <Typography variant="caption" color="text.secondary" component="div">
            {translate('Eklenen belge:')}{' '}{files ? <SentFiles files={files} /> : m.attachmentName}
          </Typography>
        )}
        <Typography variant="body2" color={mine && superseded ? 'text.secondary' : undefined} sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {mine ? m.content : <AnswerText content={m.content} sources={m.sources} />}
        </Typography>
        {!mine && m.truncated && <Typography variant="caption" component="div" color="warning.dark">{translate('Yanıt uzunluk sınırında kesildi.')}</Typography>}
        {!mine && <GroundingNote grounding={m.grounding} asOf={m.asOf} intent={m.intent} />}
        {chart && (
          <ToggleButtonGroup size="small" exclusive value={shape} onChange={(_e, v) => v && setShape(v)} sx={{ mt: 1 }} aria-label={translate('Yanıt görünümü')}>
            <ToggleButton value="table">{translate('Tablo')}</ToggleButton>
            <ToggleButton value="chart">{translate('Grafik')}</ToggleButton>
            <ToggleButton value="line">{translate('Çizgi')}</ToggleButton>
          </ToggleButtonGroup>
        )}
        {chart && asChart && (
          <>
            {series.length > 1 && (
              <TextField select fullWidth size="small" label={translate('Ölçü')} value={chart.column}
                onChange={e => setMeasure(e.target.value)} sx={{ mt: 2 }}>
                {series.map(data => <MenuItem key={data.column} value={data.column}>{data.column}</MenuItem>)}
              </TextField>
            )}
            {shape === 'line' ? <AnswerLine key={chart.column} data={chart} /> : <AnswerChart data={chart} />}
            {m.table && chart.points.length < m.table.rows.length && (
              <Typography variant="caption" color="text.secondary">
                {translate('Grafik ilk {n} satırı gösteriyor, {m} satır dışarıda kaldı. Tümü için tabloya geçin.', { n: chart.points.length, m: m.table.rows.length - chart.points.length })}
              </Typography>
            )}
          </>
        )}
        {m.table && m.table.rows.length > 0 && asTable && (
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
              <Chip key={s.key} disabled={disabled} variant="outlined" label={s.question} onClick={() => onPick(s.key, s.question)}
                sx={{ minHeight: 44, height: 'auto', '& .MuiChip-label': { whiteSpace: 'normal', py: 0.5 } }} />
            ))}
          </Stack>
        )}
      </Box>
      {mine && m.editedFrom && <Typography variant="caption" color="text.secondary" component="div" sx={{ textAlign: 'end' }}>{translate('Düzenlendi')}</Typography>}
      {turn && <TurnCost answer={turn} />}
      {!mine && (
        <Stack direction="row" spacing={1} useFlexGap sx={{ mt: 0.5, flexWrap: 'wrap', alignItems: 'center' }}>
          {linked.length > 0 && (
            <Stack role="group" aria-label={translate('Kaynaklar')} direction="row" spacing={0.75} useFlexGap
              sx={{ width: '100%', flexWrap: 'wrap', alignItems: 'center' }}>
              <Typography variant="caption" color="text.secondary">{translate('Kaynaklar')}</Typography>
              {linked.map((s) => (
                <Button key={s.path + s.label + s.ref} size="small" component={RouterLink} to={s.path}
                  sx={{ minWidth: 0, minHeight: 44, overflowWrap: 'anywhere', fontWeight: s.cited ? 700 : undefined }}>
                  {s.ref ? `${s.ref} · ${sourceLabel(s)}` : sourceLabel(s)}
                </Button>
              ))}
            </Stack>
          )}
          {!!m.reports?.length && <ReportsRead reports={m.reports} />}
          {m.intent === 'invoice_draft' && (
            <Button size="small" component={RouterLink} to={AI_PATH + '?sekme=baglantilar'}>{translate('Son yazma işlemleri')}</Button>
          )}
          <Typography variant="caption" color="text.secondary">
            {m.credits > 0 ? translate('{fmtCredits} harcandı', { fmtCredits: fmtCredits(m.credits) }) : translate('Kredi harcanmadı')}
          </Typography>
          <AnswerInfo m={m} models={models} />
          <AnswerCopy m={m} chart={() => bubble.current?.querySelector<SVGSVGElement>('svg[data-answer-chart]') ?? null} />
          <AnswerDownload m={m} chart={() => bubble.current?.querySelector<SVGSVGElement>('svg[data-answer-chart]') ?? null} />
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

type ModelChoice = AiModel | { key: 'auto' };
const AUTO_MODEL: ModelChoice = { key: 'auto' };
/** Model ve sağlayıcı adında arar. */
const findModels = (options: ModelChoice[], { inputValue }: { inputValue: string }) => {
  const q = fold(inputValue.trim());
  return q ? options.filter((m) => fold('provider' in m ? `${m.label} ${m.providerLabel}` : translate('Otomatik')).includes(q)) : options;
};

type AskBody = { text: string; /** Düzenlenen sorunun kimliği. */ editedFrom?: string; tool?: string; conversationId?: string; model?: string; effort?: AiEffort; attachment?: { name: string; text: string } };
type TopicTab = ConversationTopic | 'ALL' | 'ARCHIVE';

/** Öğeyi kaydıran kutu: yan panelde sohbetin kendisi, yapay zekâ sayfasında sayfanın tamamı. */
function scrollParent(el: Element): Element {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (p.scrollHeight > p.clientHeight && /auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
  }
  return document.scrollingElement ?? document.documentElement;
}

/** Bu konuşmanın son tamamlanmış metin çifti; `back` 1 ise bir önceki.
 * Belge, fatura ve eksik yanıtlar yeniden gönderilemez. */
/** `files`: belgeli sorular da sayılır (yalnız düzenleme için). */
function questionPair(messages: AiMessage[], back: number, files = false) {
  if (messages.at(-1)?.role !== 'ASSISTANT') return null;
  const answer = messages.filter((m) => m.role === 'ASSISTANT').at(-1 - back);
  // Yeniden denenen sorunun yanıtları art arda durur; soru kimliğinden bulunur.
  const question = answer && (messages.find((m) => m.id === answer.questionId) ?? messages[messages.indexOf(answer) - 1]);
  if (question?.role !== 'USER' || answer?.role !== 'ASSISTANT' || !question.content.trim()
      || answer.intent === 'invoice_draft' || (!files && (question.attachmentName || answer.attachmentName || answer.intent === 'document'))) return null;
  return { question, answer };
}

function CompareAnswers({ messages, models }: { messages: AiMessage[]; models: { key: string; label: string }[] }) {
  const [open, setOpen] = useState(false);
  const previous = questionPair(messages, 1);
  const latest = questionPair(messages, 0);
  if (!previous || !latest) return null;
  const title = translate('Son iki yanıtı karşılaştır');
  return (
    <>
      <Button sx={{ minHeight: 44 }} onClick={() => setOpen(true)}>{title}</Button>
      <Dialog open={open} onClose={() => setOpen(false)} aria-label={title} maxWidth="lg" fullWidth
        sx={{ '& .MuiDialog-paper': { m: { xs: 1, sm: 4 }, width: { xs: 'calc(100% - 16px)', sm: '100%' } } }}>
        <DialogTitle>{title}</DialogTitle>
        <DialogContent dividers sx={{ px: { xs: 1.5, sm: 3 } }}>
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'repeat(2, minmax(0, 1fr))' } }}>
            {[previous, latest].map(({ question, answer }, i) => (
              <Stack component="section" key={answer.id} spacing={1} sx={{ minWidth: 0 }}>
                <Typography component="h3" variant="subtitle2">
                  {i === 0 ? translate('Önceki yanıt') : translate('Son yanıt')}
                </Typography>
                <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                  {fmtDateTime(answer.createdAt)}
                  {answer.model && ' · ' + (models.find((m) => m.key === answer.model)?.label ?? answer.model)}
                </Typography>
                <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{question.content}</Typography>
                <MessageBubble m={{ ...answer, suggestions: null }} disabled onPick={() => {}} />
              </Stack>
            ))}
          </Box>
        </DialogContent>
        <DialogActions><Button sx={{ minHeight: 44 }} onClick={() => setOpen(false)}>{translate('Kapat')}</Button></DialogActions>
      </Dialog>
    </>
  );
}

/** s-ai: konuşmayı yeniden adlandırma ve konusunu değiştirme penceresi. */
function EditConversationDialog({ row, onClose }: { row: AiConversationRow | null; onClose(): void }) {
  const { api } = useSession();
  const qc = useQueryClient();
  const [title, setTitle] = useState('');
  const [topic, setTopic] = useState<ConversationTopic>('GENERAL');
  useEffect(() => {
    if (row) {
      setTitle(row.title);
      setTopic(row.topic);
    }
  }, [row]);
  const save = useMutation({
    mutationFn: () => api.patch(`/ai/conversations/${row!.id}`, { title: title.trim(), topic }),
    onSuccess: async () => {
      onClose();
      await Promise.all(['ai-conversations', 'ai-conversation'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
    },
  });
  return (
    <Dialog open={!!row} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{translate('Konuşmayı düzenle')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <ErrorAlert error={save.error} />
          <TextField label={translate('Başlık')} value={title} onChange={(e) => setTitle(e.target.value.slice(0, 80))} autoFocus fullWidth />
          <TextField select label={translate('Konu')} value={topic} onChange={(e) => setTopic(e.target.value as ConversationTopic)} fullWidth>
            {TOPIC_KEYS.map((k) => (
              <MenuItem key={k} value={k}>
                {translate(TOPIC_LABEL[k])}
              </MenuItem>
            ))}
          </TextField>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={() => save.mutate()} disabled={!title.trim() || save.isPending}>
          {translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function History({ onOpen, activeId, onDeleted }: { onOpen(id: string): void; activeId: string | null; onDeleted(id: string): void }) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<'newest' | 'oldest'>('newest');
  const [tab, setTab] = useState<TopicTab>('ALL');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const term = useDebounced(q, 250);
  const list = useConversations({ unread: unreadOnly, q: term || undefined, sort, topic: tab === 'ALL' || tab === 'ARCHIVE' ? undefined : tab, archived: tab === 'ARCHIVE' });
  const { api } = useSession();
  const qc = useQueryClient();
  const [deleting, setDeleting] = useState<{ id: string; title: string } | null>(null);
  const [editing, setEditing] = useState<AiConversationRow | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/ai/conversations/${id}`),
    onSuccess: async (_r, id) => {
      setDeleting(null);
      onDeleted(id);
      await qc.invalidateQueries({ queryKey: ['ai-conversations'] });
    },
  });
  const archive = useMutation({
    mutationFn: (v: { id: string; archived: boolean }) => api.patch(`/ai/conversations/${v.id}`, { archived: v.archived }),
    onSuccess: async () => {
      await Promise.all(['ai-conversations', 'ai-conversation'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
    },
  });
  const markRead = useMutation({
    mutationFn: (id?: string) => api.post(id ? `/ai/conversations/${id}/read` : '/ai/conversations/read'),
    onSuccess: async () => {
      await Promise.all(READ_INVALIDATE.map((k) => qc.invalidateQueries({ queryKey: [k] })));
    },
  });
  const unread = list.data?.unread;
  const total = list.data?.topics?.reduce((a, t) => a + t.count, 0) ?? 0;
  const emptyText = term ? translate('Aramaya uyan konuşma yok.') : unreadOnly ? translate('Okunmamış yanıt yok.') : tab === 'ARCHIVE' ? translate('Arşivde konuşma yok.') : tab === 'ALL' ? translate('Henüz konuşma yok.') : translate('Bu konuda konuşma yok.');
  const topics = list.data?.topics ?? TOPIC_KEYS.map((k) => ({ key: k, label: translate(TOPIC_LABEL[k]), count: 0 }));
  return (
    <Stack spacing={1.5}>
      <Stack direction="row" spacing={1} alignItems="center">
        <TextField size="small" fullWidth label={translate('Geçmişte ara')} value={q} onChange={(e) => setQ(e.target.value)} />
        <Select size="small" value={sort} onChange={(e) => setSort(e.target.value as 'newest' | 'oldest')} inputProps={{ 'aria-label': translate('Sıralama') }}>
          <MenuItem value="newest">{translate('En yeni')}</MenuItem>
          <MenuItem value="oldest">{translate('En eski')}</MenuItem>
        </Select>
      </Stack>
      <Tabs value={tab} onChange={(_e, v: TopicTab) => setTab(v)} variant="scrollable" scrollButtons="auto" aria-label={translate('Konu sekmeleri')} sx={{ minHeight: 36 }}>
        <Tab value="ALL" label={translate('Hepsi ({total})', { total })} sx={{ minHeight: 36, py: 0.5 }} />
        {topics.map((t) => (
          <Tab key={t.key} value={t.key} label={`${t.label} (${t.count})`} sx={{ minHeight: 36, py: 0.5 }} />
        ))}
        <Tab value="ARCHIVE" label={translate('Arşiv ({v})', { v: list.data?.archivedCount ?? 0 })} sx={{ minHeight: 36, py: 0.5 }} />
      </Tabs>
      {(unread !== undefined || unreadOnly) && (
        <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
          <ToggleButtonGroup size="small" exclusive value={unreadOnly} onChange={(_e, v: boolean | null) => v !== null && setUnreadOnly(v)} aria-label={translate('Okunma durumu')}>
            <ToggleButton value={false} sx={{ minHeight: 44 }}>{translate('Tümü')}</ToggleButton>
            <ToggleButton value sx={{ minHeight: 44 }}>{translate('Okunmamış ({n})', { n: unread ?? 0 })}</ToggleButton>
          </ToggleButtonGroup>
          {!!unread && <Button sx={{ minHeight: 44 }} disabled={markRead.isPending} onClick={() => markRead.mutate(undefined)}>{translate('Tümünü okundu say')}</Button>}
        </Stack>
      )}
      <ErrorAlert error={list.error ?? archive.error ?? markRead.error} />
      {list.error ? null : list.isPending ? (
        <Loading rows={2} />
      ) : list.data!.items.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {emptyText}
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
              <ButtonBase sx={{ flex: 1, minWidth: 0, minHeight: 44, py: 0.75, display: 'block', textAlign: 'start' }} onClick={() => onOpen(c.id)}>
                <Typography component="span" variant="body2" noWrap fontWeight={c.unreadCount ? 700 : 600} sx={{ display: 'block' }}>
                  {!!c.unreadCount && <Box component="span" aria-hidden sx={{ display: 'inline-block', width: 8, height: 8, borderRadius: '50%', bgcolor: 'success.main', mr: 0.75 }} />}
                  {c.title}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {c.running ? translate('Hazırlanıyor…') + ' · ' : c.unreadCount ? translate('{n} okunmamış', { n: c.unreadCount }) + ' · ' : ''}
                  {translate(TOPIC_LABEL[c.topic] ?? TOPIC_LABEL.GENERAL)} · {fmtDateTime(c.lastMessageAt)} · {translate('{n} mesaj', { n: c.messageCount })} · {c.creditsUsed ? fmtCredits(c.creditsUsed) : translate('kredisiz')}
                </Typography>
              </ButtonBase>
              {!!c.unreadCount && (
                <Tooltip title={translate('Okundu say')}>
                  <span>
                    <IconButton aria-label={translate('{title} konuşmasını okundu say', { title: c.title })} disabled={markRead.isPending} onClick={() => markRead.mutate(c.id)}>
                      <DoneAllIcon fontSize="small" />
                    </IconButton>
                  </span>
                </Tooltip>
              )}
              <Tooltip title={translate('Yeniden adlandır ya da konusunu değiştir')}>
                <IconButton aria-label={translate('{title} konuşmasını düzenle', { title: c.title })} onClick={() => setEditing(c)}>
                  <EditIcon fontSize="small" />
                </IconButton>
              </Tooltip>
              <Tooltip title={c.archivedAt ? translate('Arşivden çıkar') : translate('Arşivle')}>
                <span>
                  <IconButton
                    aria-label={c.archivedAt ? translate('{title} konuşmasını arşivden çıkar', { title: c.title }) : translate('{title} konuşmasını arşivle', { title: c.title })}
                    onClick={() => archive.mutate({ id: c.id, archived: !c.archivedAt })}
                    disabled={archive.isPending}
                  >
                    {c.archivedAt ? <UnarchiveIcon fontSize="small" /> : <ArchiveIcon fontSize="small" />}
                  </IconButton>
                </span>
              </Tooltip>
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
        {translate('Konuşmalar yalnızca size görünür ve son mesajdan sonra {gun} gün saklanır (arşivdekiler dahil). Konu ilk sorudan kendiliğinden seçilir; değiştirebilirsiniz.', { gun: list.data?.retentionDays ?? 90 })}
      </Typography>
      <EditConversationDialog row={editing} onClose={() => setEditing(null)} />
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

/** Sohbet okununca değişen sayaçlar ve listeler. */
const READ_INVALIDATE = ['ai-conversations', 'ai-unread', 'notifications-count', 'notifications'];

type PanelProps = {
  onClose?: () => void;
  compact?: boolean;
  /** Açılışta gösterilecek sohbet; `unread` ilk okunmamış yanıtın sohbetidir. */
  start?: string | null;
  /** Açılınca sorulacak hazır sorunun anahtarı (ana sayfadaki öneri); sorulunca ya da bu kişide yoksa `onAsked` çağrılır. */
  ask?: string | null;
  onAsked?(): void;
  onConversation?: (id: string | null) => void;
  /** Geniş ekranda yana sabitleme düğmesi. */
  pin?: { on: boolean; toggle(): void };
};

export function AssistantPanel(props: PanelProps) {
  const { user, accountId, view } = useSession();
  // Bir hesaptaki metni, eki veya seçili şubeyi diğerine taşımayın.
  return <PanelSession key={JSON.stringify([accountId, user?.id, !!view])} {...props} />;
}

function PanelSession({ onClose, compact = false, start = null, ask: askKey = null, onAsked, onConversation, pin }: PanelProps) {
  const overview = useAiOverview();
  const { api, accountId, user, view: supportView } = useSession();
  const access = useAccess();
  const qc = useQueryClient();
  const [view, setView] = useState<View>('chat');
  const [conversationId, setConversationId] = useState<string | null>(start === 'unread' ? null : start);
  const [seekUnread, setSeekUnread] = useState(start === 'unread');
  const unreadList = useConversations({ unread: true }, seekUnread);
  // Kalan kredinin kaç konuşmaya yeteceği kişinin kendi konuşmalarından hesaplanır.
  // Boş sohbette son konuşmalar da aynı listeden gösterilir.
  const recent = useConversations({}, !!overview.data && !supportView && (!conversationId || (!!overview.data.features?.freeText && !overview.data.ownKey)));
  const [chatWindow, setChatWindow] = useState<{ id: string; last: number } | null>(null);
  const windowSize = chatWindow && chatWindow.id === conversationId ? chatWindow.last : CHAT_WINDOW;
  const conversation = useConversation(conversationId, windowSize);
  // Bu ekranda başlatılan iş; sohbet yeniden açıldıysa sunucunun bildirdiği iş.
  const [startedRun, setStartedRun] = useState<string | null>(null);
  const savedRun = conversation.data?.run ?? null;
  const background = overview.data?.backgroundAnswers;
  const runQuery = useRun(startedRun ?? (runOpen(savedRun) ? savedRun!.id : null), background?.pollSeconds ?? 3);
  const run = runQuery.data ?? (startedRun ? null : savedRun);
  const preparing = runOpen(run);
  const request = useRef<{ key: string; id: string } | null>(null);
  /** Belgenin metni sunucuda saklanmaz: yeniden denemede aynı belge yeniden gönderilir. */
  const sentAttachment = useRef<{ questionId: string; attachment: Attachment; docs: Attachment[] } | null>(null);
  const [pending, setPending] = useState<AiMessage[]>([]);
  const [text, setText] = useState('');
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [model, setModel] = useState('auto');
  const [chosenEffort, setEffort] = useState<AiEffort | null>(null);
  const [rated, setRated] = useState<Record<string, 1 | -1 | null>>({});
  const dictation = useDictation((said) => said && setText((v) => `${v ? `${v} ` : ''}${said}`.slice(0, MAX_QUESTION)));
  const listening = dictation.listening;
  /** Dinleme başlamadan önceki metin; dinlerken elle yazılırsa o metin. İptalde buna dönülür. */
  const beforeDictation = useRef('');
  const [micCheck, setMicCheck] = useState(false);
  const rate = useMutation({
    mutationFn: (v: { id: string; rating: 1 | -1 }) => api.post<{ rating: 1 | -1 | null }>(`/ai/messages/${v.id}/rating`, { rating: v.rating }),
    onSuccess: (res, v) => setRated((r) => ({ ...r, [v.id]: res.rating })),
  });
  const [docs, setDocs] = useState<Attachment[]>([]);
  const attachment = useMemo(() => joinAttachments(docs), [docs]);
  const [attachError, setAttachError] = useState<string | null>(null);
  // Fotoğraf kaldırılınca geri dönen belgeler birlikte sığmayabilir: biri kaldırılana kadar soru gitmez.
  const docsTooLong = (attachment?.text.length ?? 0) > ATTACHMENT_MAX_BYTES;
  const [readingFile, setReadingFile] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const invoiceRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  // s-ai: sohbete yüklenen fotoğraf / PDF faturadan taslak.
  const [invoiceFile, setInvoiceFile] = useState<File | null>(null);
  const [invoiceBranch, setInvoiceBranch] = useState('');
  const [invoiceKind, setInvoiceKind] = useState<'PURCHASE' | 'SALES'>('PURCHASE');
  const canInvoice = !supportView && can(access.data, 'INVOICE_CREATE') && !!overview.data?.features.invoiceRead;
  const branches = useBranches(canInvoice && !!invoiceFile);
  const branchList = (branches.data ?? []).filter((b) => !b.archivedAt);
  const draftBranch = branchList.length === 1 ? branchList[0]!.id : branchList.find((b) => b.id === invoiceBranch)?.id ?? '';
  const [reading, setReading] = useState<{ messageId: string; value: InvoiceReading } | null>(null);
  type InvoiceRequest = { file: File; branchId: string; kind: 'PURCHASE' | 'SALES'; exchangeRate?: number };
  const [fx, setFx] = useState<(InvoiceRequest & { pair: string; text: string; approved: boolean }) | null>(null);
  const retry = fx && fx.file === invoiceFile ? fx : null;
  const sameScope = retry?.branchId === draftBranch && retry.kind === invoiceKind;
  const invoiceRate = sameScope ? documentRate(retry.text) : null;
  useEffect(() => {
    setFx(current => current?.file === invoiceFile
      ? (current.branchId === draftBranch && current.kind === invoiceKind ? current : { ...current, approved: false })
      : null);
  }, [invoiceFile, draftBranch, invoiceKind]);
  const invoiceDraft = useMutation({
    mutationFn: (v: InvoiceRequest) => {
      const form = new FormData();
      form.append('file', v.file);
      const q = new URLSearchParams({ branchId: v.branchId, kind: v.kind, ...(conversationId ? { conversationId } : {}) });
      if (v.exchangeRate) q.set('exchangeRate', String(v.exchangeRate));
      return api.upload<InvoiceDraftResponse>(`/ai/invoice-draft?${q.toString()}`, form);
    },
    onMutate: () => setFx(current => current ? { ...current, approved: false } : null),
    onSuccess: async (res, request) => {
      setConversationId(res.conversation.id);
      setPending(res.messages);
      const answer = res.messages.filter((m) => m.role === 'ASSISTANT').at(-1);
      setReading(res.reading && answer ? { messageId: answer.id, value: res.reading } : null);
      const result = res.result;
      if (result.status === 'FAILED' && result.code === 'CURRENCY_MISMATCH' && result.documentCurrency && result.businessCurrency) {
        const suggested = String(result.suggestedRate ?? '');
        setFx({ ...request, pair: result.documentCurrency + ' → ' + result.businessCurrency,
          text: documentRate(suggested) ? suggested.replace('.', ',') : '', approved: false });
      } else {
        setFx(null);
        setInvoiceFile(null);
      }
      await Promise.all([...AI_INVALIDATE, 'ledger-invoices'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
    },
  });

  const ask = useMutation({
    mutationFn: (body: AskBody) => api.post<AskResponse>('/ai/ask', body),
    onSuccess: async (res, body) => {
      const asked = res.messages.find((m) => m.role === 'USER');
      if (body.attachment && asked) {
        sentAttachment.current = { questionId: asked.id, attachment: body.attachment, docs };
        fileQuestion.remember(asked.id, docs);
      }
      setConversationId(res.conversation.id);
      setPending(res.messages);
      if (!body.tool || editingId) {
        setEditingId(null);
        setText('');
        setDocs([]);
      }
      await Promise.all(AI_INVALIDATE.map((k) => qc.invalidateQueries({ queryKey: [k] })));
    },
  });

  /** Aynı istek bağlantı koptuktan sonra aynı kimlikle gider: sunucu ikinci kez çalıştırmaz, kredi düşmez. */
  const requestId = (body: object) => {
    const key = JSON.stringify(body);
    if (request.current?.key !== key) request.current = { key, id: newOpId() };
    return request.current.id;
  };
  const accepted = async (res: AiRun) => {
    request.current = null;
    qc.setQueryData(['ai-run', accountId, res.id], res);
    setConversationId(res.conversationId);
    setStartedRun(res.id);
    if (res.question) setPending([res.question]);
    await Promise.all(['ai-conversations', 'ai-conversation'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
  };
  const refused = (e: unknown) => {
    // Sunucu isteği gördü ve kabul etmedi: sonraki deneme yeni istektir.
    if (e instanceof ApiError && e.status >= 400 && e.status < 500) request.current = null;
    if (e instanceof ApiError && e.code === 'AI_RUN_ACTIVE') void qc.invalidateQueries({ queryKey: ['ai-conversation'] });
  };
  const askRun = useMutation({
    mutationFn: (body: AskBody) => api.post<AiRun>('/ai/runs', { ...body, requestId: requestId(body) }),
    onSuccess: async (res, body) => {
      if (body.attachment) {
        sentAttachment.current = { questionId: res.questionId, attachment: body.attachment, docs };
        fileQuestion.remember(res.questionId, docs);
      }
      if (!body.tool || editingId) {
        setEditingId(null);
        setText('');
        setDocs([]);
      }
      await accepted(res);
    },
    onError: refused,
  });
  const retryRun = useMutation({
    mutationFn: ({ id, ...body }: { id: string; model?: string; attachment?: { name: string; text: string } }) =>
      api.post<AiRun>(`/ai/runs/${id}/retry`, { ...body, requestId: requestId({ id, ...body }) }),
    onSuccess: accepted,
    onError: refused,
  });

  const activeModel = overview.data?.models.find((m) => m.key === (model === 'auto' ? overview.data?.autoModel : model)) ?? overview.data?.models[0];
  const efforts = effortsOf(activeModel);
  // Seçilmediyse yöneticinin asistan için belirlediği derinlik; modelde yoksa en yakını gider.
  const effort = nearestEffort(efforts, chosenEffort ?? activeModel?.defaultEffort ?? 'medium');
  const files = background && overview.data?.fileQuestions?.types.length ? overview.data.fileQuestions : null;
  const limits = files && activeModel?.readsPdf === false ? { ...files, types: files.types.filter((x) => x !== 'application/pdf') } : files;
  const fileQuestion = useFileQuestion({
    limits,
    choice: { text, model, effort, conversationId, editedFrom: editingId },
    onAccepted: async (res, retried) => {
      if (!retried) {
        setText('');
        setEditingId(null);
      }
      await accepted(res);
    },
    onRefused: refused,
    onDocumentsOnly: setDocs,
  });
  const retryFileRef = useRef<HTMLInputElement>(null);
  const retryFileOf = useRef<{ runId: string; text: string } | null>(null);
  const settled = useRef<string | null>(null);
  useEffect(() => {
    if (!run || runOpen(run) || settled.current === run.id) return;
    settled.current = run.id;
    const fresh = [run.question, run.answer].filter((m): m is AiMessage => !!m);
    if (fresh.length) setPending((items) => [...items.filter((m) => !fresh.some((f) => f.id === m.id)), ...fresh]);
    // Sohbetin yeniden okunması yanıtı okundu sayar.
    void Promise.all(AI_INVALIDATE.map((k) => qc.invalidateQueries({ queryKey: [k] })));
  }, [run, qc]);

  useEffect(() => {
    if (!seekUnread || !unreadList.data) return;
    setSeekUnread(false);
    const first = unreadList.data.items[0];
    if (first) setConversationId(first.id);
  }, [seekUnread, unreadList.data]);

  useEffect(() => onConversation?.(conversationId), [conversationId]); // eslint-disable-line react-hooks/exhaustive-deps

  const savedEffort = conversation.data?.effort;
  useEffect(() => { if (savedEffort) setEffort(savedEffort); }, [conversationId, savedEffort]);

  // Sohbeti açmak yanıtını okundu sayar: düğmedeki nokta ve zil tazelenir.
  // Açıkken gelen yanıt da sohbet yeniden okununca okunmuş olur.
  const opened = conversation.data && `${conversation.data.id}:${conversation.data.messages.at(-1)?.id}`;
  useEffect(() => {
    if (opened) void Promise.all(READ_INVALIDATE.map((k) => qc.invalidateQueries({ queryKey: [k] })));
  }, [opened, qc]);

  // Sohbet ilk kez okunurken yanıt hazır olduysa okunan sohbette yanıt yoktur: bir kez daha okunur, yanıt okundu sayılır.
  const reread = useRef<string | null>(null);
  useEffect(() => {
    const saved = conversation.data;
    if (!saved || run?.status !== 'READY' || !run.answer || run.conversationId !== saved.id || reread.current === run.id) return;
    if (saved.messages.some((m) => m.id === run.answer!.id)) return;
    reread.current = run.id;
    void qc.invalidateQueries({ queryKey: ['ai-conversation'] });
  }, [conversation.data, run, qc]);

  useEffect(() => {
    // Sunucudaki konuşma gelince geçici mesajlar bırakılır.
    const saved = conversation.data?.messages;
    if (saved) setPending((items) => items.length && items.every((m) => saved.some((s) => s.id === m.id)) ? [] : items);
  }, [conversation.data]);

  // Eski iletiler üste eklenince okunan yer kaymaz: ilk görünen ileti ekranda aynı yerde kalır.
  const chatRef = useRef<HTMLDivElement>(null);
  const keepPlace = useRef<{ row: Element; top: number } | null>(null);
  const [olderError, setOlderError] = useState<{ id: string; error: Error } | null>(null);
  const loadOlder = () => {
    if (!conversationId) return;
    const row = chatRef.current?.firstElementChild;
    keepPlace.current = row ? { row, top: row.getBoundingClientRect().top } : null;
    setOlderError(null);
    setChatWindow({ id: conversationId, last: windowSize + CHAT_WINDOW });
  };
  // Eskiler gelmezse okunan pencereye dönülür; sohbet boşalmaz, düğme yeniden denenir.
  const windowError = conversationId && windowSize > CHAT_WINDOW && !conversation.data ? conversation.error : null;
  useLayoutEffect(() => {
    if (!windowError || !conversationId) return;
    keepPlace.current = null;
    setOlderError({ id: conversationId, error: windowError });
    setChatWindow({ id: conversationId, last: windowSize - CHAT_WINDOW });
  }, [windowError, conversationId, windowSize]);
  const older = conversation.data?.older;
  const olderCount = older?.count ?? 0;
  useLayoutEffect(() => {
    const place = keepPlace.current;
    if (place && !conversation.isPlaceholderData) scrollParent(place.row).scrollTop += place.row.getBoundingClientRect().top - place.top;
  }, [conversation.data, conversation.isPlaceholderData]);

  useEffect(() => {
    if (keepPlace.current !== null) {
      if (!conversation.isPlaceholderData) keepPlace.current = null;
      return;
    }
    if (conversationId || invoiceFile || ask.error || askRun.error || attachError) endRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [conversationId, conversation.data, conversation.isPlaceholderData, pending, invoiceFile, ask.error, askRun.error, run?.status, invoiceDraft.error, attachError]);

  const messages = useMemo(() => {
    const saved = conversation.data?.messages ?? [];
    const ids = new Set(saved.map((m) => m.id));
    return [...saved, ...pending.filter((m) => !ids.has(m.id))];
  }, [conversation.data, pending]);

  const asked = useRef<string | null>(null);
  const sendRef = useRef<((body: { text: string; tool?: string }) => void) | null>(null);
  useEffect(() => {
    if (!askKey || !overview.data || asked.current === askKey) return;
    asked.current = askKey;
    const preset = overview.data.presets.find((p) => p.key === askKey);
    if (preset) sendRef.current?.({ text: preset.question, tool: preset.key });
    onAsked?.();
  }, [askKey, overview.data]); // eslint-disable-line react-hooks/exhaustive-deps

  if (overview.isPending || overview.error || (seekUnread && unreadList.isPending)) {
    return (
      <Stack spacing={1}>
        {onClose && (
          <IconButton sx={{ alignSelf: 'flex-end' }} aria-label={translate('Asistanı kapat')} onClick={onClose}>
            <CloseIcon />
          </IconButton>
        )}
        {overview.error ? <ErrorAlert error={overview.error} onRetry={() => overview.refetch()} /> : <Loading rows={3} />}
      </Stack>
    );
  }
  const o = overview.data!;
  const firstName = (user?.fullName ?? '').split(/\s+/)[0];
  const canFree = o.features.freeText;
  const canDoc = o.features.document;
  const left = canFree && recent.data?.items ? estimateConversations(o.balance.balance, o.me.used, o.me.limit, recent.data.items.map((c) => c.creditsUsed)) : null;
  const sending = ask.isPending || askRun.isPending || retryRun.isPending;
  const busy = sending || invoiceDraft.isPending || readingFile || fileQuestion.sending;
  const disabled = busy || preparing || !o.features.assistant || !!supportView;
  const composingInvoice = !!invoiceFile && canInvoice;
  const last = questionPair(messages, 0);
  const editable = questionPair(messages, 0, true);
  const editing = editable && editingId === editable.question.id ? editable : null;
  /** Düzenlenen soru belgeliydi, belge bu ekranda yok: yeniden eklenmesi istenir. */
  const missingFile = editing?.question.attachmentName && !attachment && !fileQuestion.picked ? editing.question.attachmentName : null;
  const stopEditing = () => {
    setEditingId(null);
    setText('');
    if (editing?.question.attachmentName) {
      setDocs([]);
      fileQuestion.clear();
    }
  };
  const startEditing = (asked: AiMessage) => {
    setText(asked.content);
    setEditingId(asked.id);
    setAttachError(null);
    // Belge sunucuda saklanmaz; bu ekranda duruyorsa soruyla birlikte geri gelir.
    const files = asked.fileType && limits ? fileQuestion.kept(asked.id) : null;
    if (files) setAttachError(fileQuestion.pick(files));
    else if (canDoc && sentAttachment.current?.questionId === asked.id) setDocs(sentAttachment.current.docs);
    inputRef.current?.focus();
  };
  const repeatTool = editing && text.trim() === editing.question.content.trim() && !attachment
    ? o.presets.find((p) => p.key === editing.answer.intent)?.key : undefined;

  const send = (body: { text: string; tool?: string }) => {
    if (disabled || composingInvoice || (!body.tool && attachment && (!canDoc || docsTooLong))) return;
    dictation.cancel();
    // Hazır soruyu daima kredisiz çalıştır. Eki sadece yazılı soruyla gönder.
    if (body.tool && !o.presets.some((p) => p.key === body.tool)) return;
    const deliver = background ? askRun : ask;
    ask.reset();
    askRun.reset();
    retryRun.reset();
    deliver.mutate({
      ...body,
      ...(conversationId ? { conversationId } : {}),
      ...(!body.tool && model !== 'auto' ? { model } : {}),
      // Arka planda verilmeyen derinlik sohbette saklanandan alınır: seçim her zaman yazılır.
      ...(!body.tool && (background || effort !== 'medium') ? { effort } : {}),
      ...(!body.tool && attachment ? { attachment } : {}),
      ...(!body.tool && editing && conversationId && body.text !== editing.question.content.trim() ? { editedFrom: editing.question.id } : {}),
    });
  };
  sendRef.current = send;
  /** Belgeli soru aynı belgeyle yeniden denenir; belge bu ekranda değilse ya da dosyaysa denenemez. */
  const retryOf = (runId: string, asked: AiMessage | undefined) => {
    if (!asked || asked.fileType) return undefined;
    const kept = sentAttachment.current?.questionId === asked.id ? sentAttachment.current.attachment : undefined;
    if (asked.attachmentName && !kept) return undefined;
    return (retryModel?: string) => {
      if (disabled) return;
      ask.reset();
      askRun.reset();
      retryRun.mutate({ id: runId, ...(retryModel ? { model: retryModel } : {}), ...(kept ? { attachment: kept } : {}) });
    };
  };
  /** Dosya bu sekmede duruyorsa tutar hemen sorulur; durmuyorsa önce yeniden seçilir. */
  const retryFile = (f: AiRun, asked: AiMessage) => {
    const target = { runId: f.id, text: asked.content };
    const kept = fileQuestion.kept(asked.id);
    if (kept) setAttachError(fileQuestion.pick(kept, target));
    else {
      retryFileOf.current = target;
      retryFileRef.current?.click();
    }
  };
  /** Fotoğraf ve PDF olduğu gibi, öteki belgeler metne çevrilerek gider. */
  const askable = async (files: File[]) => {
    const out: File[] = [];
    for (const f of files) out.push(questionFileType(f, limits) ? f : documentFile(await readAttachment(f)));
    return out;
  };
  const readInto = async (use: () => Promise<string | null>) => {
    setReadingFile(true);
    try {
      setAttachError(await use());
    } catch (err) {
      setAttachError(err instanceof AttachmentError ? err.message : translate('Belge okunamadı.'));
    } finally {
      setReadingFile(false);
    }
  };
  const onRetryFile = (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    const target = retryFileOf.current;
    if (!files.length || !target || disabled) return;
    if (!limits?.textTotalBytes || files.every((f) => questionFileType(f, limits))) setAttachError(fileQuestion.pick(files, target));
    else void readInto(async () => fileQuestion.pick(await askable(files), target));
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    if (fileQuestion.picked) {
      if (!disabled) fileQuestion.askPrice();
      return;
    }
    send({ text: t, ...(repeatTool ? { tool: repeatTool } : {}) });
  };
  const onInvoiceFile = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f || disabled || !canInvoice) return;
    if (!isInvoiceFile(f) && !isInvoiceText(f)) {
      setAttachError(translate('Fatura için fotoğraf (JPEG, PNG, WebP, GIF), PDF, e-Fatura XML, CSV, JSON, HTML ya da metin dosyası seçin.'));
      return;
    }
    setAttachError(null);
    invoiceDraft.reset();
    setInvoiceFile(f);
  };
  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    const f = files[0];
    if (!f || disabled) return;
    const asking = files.filter((x) => questionFileType(x, limits)).length;
    const mixed = asking < files.length ? asking || fileQuestion.picked : docs.length;
    if (mixed && canDoc && limits?.textTotalBytes) {
      await readInto(async () => {
        const problem = fileQuestion.add([...docs.map(documentFile), ...(await askable(files))]);
        if (!problem) setDocs([]);
        return problem;
      });
      return;
    }
    if (mixed) {
      setAttachError(translate('Fotoğraf ve PDF, başka tür belgeyle aynı soruya eklenmez. Önce öteki belgeleri kaldırın.'));
      return;
    }
    const single = asking ? undefined : files.find((x) => canInvoice && isInvoiceFile(x));
    if (single && (files.length > 1 || docs.length)) {
      setAttachError(translate('{ad} tek başına eklenir. Önce öteki belgeleri kaldırın.', { ad: single.name }));
      return;
    }
    // Sağlayıcı okuyabiliyorsa dosyayla soru sorulur; fatura taslağı karttaki düğmededir.
    if (asking) {
      setAttachError(fileQuestion.add(files));
      return;
    }
    // Fotoğraf ve PDF metin olarak okunmaz: fatura taslağı yoluna gider.
    // CSV ve metin soruya eklenebiliyorsa soruya gider; faturası kendi düğmesinden seçilir.
    if (canInvoice && (isInvoiceFile(f) || (!canDoc && isInvoiceText(f)))) {
      if (editing) stopEditing();
      setAttachError(null);
      invoiceDraft.reset();
      setInvoiceFile(f);
      return;
    }
    if (!canDoc) {
      setAttachError(translate('Fatura için fotoğraf (JPEG, PNG, WebP, GIF), PDF, e-Fatura XML, CSV, JSON, HTML ya da metin dosyası seçin.'));
      return;
    }
    await readInto(async () => {
      const next = [...docs];
      for (const x of files) next.push(await readAttachment(x));
      if (next.length > ATTACHMENT_MAX_FILES) return translate('Bir soruya en çok {n} belge eklenir.', { n: ATTACHMENT_MAX_FILES });
      if ((joinAttachments(next)?.text.length ?? 0) > ATTACHMENT_MAX_BYTES) return translate('Belgeler birlikte tek soruya sığmıyor. Birini kaldırıp ayrı sorun.');
      setDocs(next);
      return null;
    });
  };
  const failed = run?.status === 'FAILED' ? run : null;
  const retryAnswer = last?.answer.runId && background ? retryOf(last.answer.runId, last.question) : undefined;
  const selectConversation = (id: string | null) => {
    dictation.cancel();
    dictation.clearError();
    setConversationId(id);
    setEditingId(null);
    setText('');
    setDocs([]);
    setAttachError(null);
    setInvoiceFile(null);
    setInvoiceBranch('');
    setInvoiceKind('PURCHASE');
    invoiceDraft.reset();
    setReading(null);
    rate.reset();
    setPending([]);
    setStartedRun(null);
    setView('chat');
    ask.reset();
    askRun.reset();
    retryRun.reset();
    fileQuestion.clear();
  };
  const failedQuestion = failed ? failed.question ?? messages.find((m) => m.id === failed.questionId) : undefined;
  const failedFile = failedQuestion?.fileType && limits ? (fileQuestion.kept(failedQuestion.id) ? 'kept' as const : 'missing' as const) : undefined;

  return (
    <Stack spacing={1.25} sx={{ height: '100%', minHeight: 0, minWidth: 0 }}>
      <Stack direction="row" alignItems="center" spacing={0.5} useFlexGap flexWrap="wrap">
        <Typography component="h2" variant="h6" sx={{ flex: 1 }}>
          {translate('Asistan')}
        </Typography>
        <Tooltip title={[
          translate('Bu ay kalan: {fmtCredits} (aylık {fmtCredits2})', { fmtCredits: fmtCredits(o.balance.balance), fmtCredits2: fmtCredits(o.balance.monthly.granted) }),
          left !== null && translate('Yaklaşık {n} konuşma yeter.', { n: left.toLocaleString(currentLocale()) }),
        ].filter(Boolean).join(' · ')}>
          <span>
            <StatusBadge status={balanceTone(o.balance)} label={fmtCredits(o.balance.balance)} />
          </span>
        </Tooltip>
        {!supportView && (
          <>
            <Tooltip title={translate('Yeni konuşma')}>
              <span>
                <IconButton aria-label={translate('Yeni konuşma')} disabled={busy} onClick={() => selectConversation(null)}>
                  <AddCommentIcon fontSize="small" />
                </IconButton>
              </span>
            </Tooltip>
            <Tooltip title={translate('Geçmiş')}>
              <span>
                <IconButton aria-label={translate('Konuşma geçmişi')} disabled={busy} aria-pressed={view === 'history'} onClick={() => setView(view === 'history' ? 'chat' : 'history')}>
                  <HistoryIcon fontSize="small" />
                </IconButton>
              </span>
            </Tooltip>
          </>
        )}
        {pin && (
          <Tooltip title={pin.on ? translate('Yandan ayır') : translate('Yanda açık tut')}>
            <IconButton aria-label={pin.on ? translate('Yandan ayır') : translate('Yanda açık tut')} aria-pressed={pin.on} color={pin.on ? 'primary' : 'default'} onClick={pin.toggle}>
              <DockIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        )}
        {onClose && (
          <IconButton aria-label={translate('Asistanı kapat')} onClick={onClose}>
            <CloseIcon fontSize="small" />
          </IconButton>
        )}
      </Stack>

      {supportView && <Alert severity="info">{translate('Salt okunur görüntüleme')}</Alert>}
      {!o.features.assistant && <Alert severity="info">{translate('Asistan yapay zekâ ayarlarında kapatılmış.')}</Alert>}

      {view === 'history' ? (
        <Box sx={{ minHeight: 0, overflowY: 'auto' }}>
          <History activeId={conversationId} onOpen={selectConversation}
            onDeleted={(id) => id === conversationId && selectConversation(null)} />
        </Box>
      ) : (
        <>
          <Stack spacing={1.5} sx={{ flex: 1, minHeight: compact ? 0 : 280, overflowY: 'auto', overflowX: 'hidden',
            overscrollBehavior: compact ? 'contain' : 'auto', '& > *': { flexShrink: 0 } }}>
            {!messages.length && <AssistantActions compact={compact} enabled={o.features.assistant} />}
            {conversationId && !messages.length && conversation.isFetching ? (
              <Loading rows={2} />
            ) : messages.length === 0 ? (
              <>
                <AssistantStart overview={o} name={firstName} disabled={disabled || composingInvoice}
                  onAsk={(p) => send({ text: p.question, tool: p.key })} />
                {!supportView && !!recent.data?.items?.length && (
                  <Box>
                    <Stack direction="row" alignItems="center" justifyContent="space-between">
                      <Typography variant="subtitle2">{translate('Son konuşmalar')}</Typography>
                      <Button size="small" sx={{ minHeight: 44 }} disabled={busy} onClick={() => setView('history')}>{translate('Tümünü gör')}</Button>
                    </Stack>
                    <Stack component="ul" aria-label={translate('Son konuşmalar')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
                      {recent.data.items.slice(0, 3).map((c) => (
                        <li key={c.id}>
                          <ButtonBase disabled={busy} onClick={() => selectConversation(c.id)} sx={{ width: '100%', minHeight: 44, px: 1, borderRadius: 1, justifyContent: 'flex-start' }}>
                            <Typography variant="body2" noWrap fontWeight={c.unreadCount ? 700 : 400}>{c.title}</Typography>
                          </ButtonBase>
                        </li>
                      ))}
                    </Stack>
                  </Box>
                )}
              </>
            ) : (
              <>
              {olderCount > 0 && (
                <Box sx={{ textAlign: 'center' }}>
                  <Button color="inherit" sx={{ minHeight: 44 }} disabled={conversation.isPlaceholderData} onClick={loadOlder}>
                    {conversation.isPlaceholderData ? translate('Yükleniyor…') : translate('Eski mesajları göster ({n})', { n: numberFormat().format(olderCount) })}
                  </Button>
                </Box>
              )}
              <Stack ref={chatRef} spacing={1.5} aria-live="polite">
                {messages.map((m) => (
                  <Fragment key={m.id}>
                  <MessageBubble
                    models={o.models}
                    files={m.role === 'USER' ? fileQuestion.kept(m.id) : null}
                    turn={m.role === 'USER' ? messages.filter((a) => a.role === 'ASSISTANT' && a.questionId === m.id).at(-1) : undefined}
                    superseded={m.role === 'USER' ? messages.some((q) => q.editedFrom === m.id) : !!m.questionId && messages.filter((a) => a.role === 'ASSISTANT' && a.questionId === m.questionId).at(-1) !== m}
                    disabled={disabled || composingInvoice || !!editing}
                    m={{
                      ...m,
                      rating: m.id in rated ? rated[m.id] : m.rating,
                      suggestions: m.suggestions?.filter((s) => o.presets.some((p) => p.key === s.key)) ?? null,
                    }}
                    onPick={(key, question) => send({ text: question, tool: key })}
                    onRate={!supportView && m.role === 'ASSISTANT' ? (id, rating) => rate.mutate({ id, rating }) : undefined}
                  />
                  {reading?.messageId === m.id && <InvoiceReadingCard reading={reading.value} models={o.models} />}
                  </Fragment>
                ))}
              </Stack>
              </>
            )}
            {editable && !supportView && !conversation.error && !preparing && !failed && (
              <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
                {(editable.question.attachmentName ? canDoc : canFree) && !invoiceFile && !attachment && !fileQuestion.picked && !text && !listening && (
                  <Button startIcon={<EditIcon />} disabled={disabled} sx={{ minHeight: 44 }} onClick={() => startEditing(editable.question)}>{translate('Soruyu düzenle')}</Button>
                )}
                {retryAnswer && last && !text && !invoiceFile && <RetryAnswer answer={last.answer} models={o.models} disabled={disabled} onRetry={retryAnswer} />}
                <CompareAnswers key={editable.answer.id} messages={messages} models={o.models} />
              </Stack>
            )}
            {preparing ? <RunProgress run={run!} /> : sending && <Typography variant="body2" role="status">{translate('Hazırlanıyor…')}</Typography>}
            {failed && !sending && (
              <RunFailed run={failed} disabled={disabled || !!fileQuestion.picked} file={failedFile} fileCount={failedQuestion?.fileCount} onFresh={() => selectConversation(null)}
                onRetry={supportView ? undefined : failedFile ? () => retryFile(failed, failedQuestion!) : retryOf(failed.id, failedQuestion)} />
            )}
            {!preparing && <ChatUsage messages={messages} older={older} disabled={busy} onFresh={() => selectConversation(null)} />}
            {!!messages.length && <AssistantActions compact={compact} enabled={o.features.assistant} />}

            <ErrorAlert error={ask.error ?? askRun.error ?? retryRun.error ?? (startedRun && !runQuery.data ? runQuery.error : null) ?? conversation.error ?? (olderError?.id === conversationId ? olderError?.error : null) ?? rate.error} />
            {(attachError || docsTooLong) && <Alert severity="warning">{attachError ?? translate('Belgeler birlikte tek soruya sığmıyor. Birini kaldırıp ayrı sorun.')}</Alert>}
            {!canFree && o.features.assistant && (
              <Box>
                <Typography variant="caption" color="text.secondary">
                  {o.providerAvailable
                    ? translate('Serbest soru yapay zekâ ayarlarında kapalı; hazır sorular çalışır.')
                    : translate('Serbest soru ve belge okuma için bir yapay zekâ sağlayıcısı tanımlı değil; hazır sorular ve onlara benzeyen sorular yanıtlanır.')}
                </Typography>
                {o.canManage && !supportView && (
                  <Button component={RouterLink} to={AI_PATH + '?sekme=ayarlar'} sx={{ minHeight: 44, display: 'flex', width: 'fit-content' }}>{translate('Yapay zekâ ayarlarını aç')}</Button>
                )}
              </Box>
            )}
            {canInvoice && !invoiceFile && !attachment && (
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                <Button size="small" startIcon={<ReceiptIcon fontSize="small" />} onClick={() => invoiceRef.current?.click()} disabled={disabled}>
                  {translate('Fatura fotoğrafı ya da PDF\'inden taslak')}
                </Button>
                <Button size="small" component={RouterLink} to="/panel/finans/faturalar/yeni">
                  {translate('Fatura formunda oku')}
                </Button>
              </Stack>
            )}
            {composingInvoice && (
              <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 1.5 }} data-testid="ai-invoice-draft">
                <Stack spacing={1}>
                  <Typography variant="subtitle2">{translate('Önizleme')}</Typography>
                  <Chip size="small" sx={{ maxWidth: '100%', alignSelf: 'flex-start' }} icon={<ReceiptIcon fontSize="small" />} label={translate('Fatura: {name}', { name: invoiceFile.name })} disabled={busy} onDelete={() => { setInvoiceFile(null); invoiceDraft.reset(); }} />
                  <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                    <ToggleButtonGroup size="small" disabled={busy} exclusive value={invoiceKind} onChange={(_e, v) => v && setInvoiceKind(v)} aria-label={translate('Fatura türü')}>
                      <ToggleButton value="PURCHASE">{translate('Alış')}</ToggleButton>
                      <ToggleButton value="SALES">{translate('Satış')}</ToggleButton>
                    </ToggleButtonGroup>
                    <ErrorAlert error={branches.error} onRetry={() => branches.refetch()} />
                    {branches.isPending && <Loading rows={1} />}
                    {!branches.isPending && !branches.error && !branchList.length && <Alert severity="warning">{translate('Şube yok')}</Alert>}
                    {branchList.length === 1 && <Typography variant="body2">{translate('Şube')} · {branchList[0]!.name}</Typography>}
                    {branchList.length > 1 && (
                      <TextField select size="small" label={translate('Şube')} disabled={busy} value={draftBranch} onChange={(e) => setInvoiceBranch(e.target.value)} sx={{ minWidth: 180 }}>
                        {branchList.map((b) => (
                          <MenuItem key={b.id} value={b.id}>
                            {b.name}
                          </MenuItem>
                        ))}
                      </TextField>
                    )}
                  </Stack>
                  <Typography variant="caption" color="text.secondary">
                    {translate('Belge fatura okuyucusuyla okunur (kredi ya da hesabınızın kendi yapay zekâ anahtarı). Taslak kesinleşmez; açıp kontrol edersiniz, geri alınabilir.')}
                  </Typography>
                  {invoiceKind === 'PURCHASE' && <Alert severity="info">{translate('Alış faturasında tedarikçi bulunamazsa yeni cari kart açılabilir.')}</Alert>}
                  {retry && (
                    <>
                      {sameScope && (
                        <TextField label={translate('Döviz kuru')} value={retry.text} disabled={busy}
                          inputProps={{ inputMode: 'decimal' }} helperText={retry.pair} error={!!retry.text && !invoiceRate}
                          onChange={e => setFx({ ...retry, text: e.target.value, approved: false })} />
                      )}
                      <FormControlLabel label={translate('Belgenin tekrar okunmasını ve olası kredi kullanımını onaylıyorum.')}
                        control={<Checkbox checked={retry.approved} disabled={busy || (sameScope && !invoiceRate)}
                          onChange={e => setFx({ ...retry, approved: e.target.checked })} />} />
                    </>
                  )}
                  <ErrorAlert error={invoiceDraft.error} />
                  <Button variant="contained" onClick={() => invoiceDraft.mutate({ file: invoiceFile, branchId: draftBranch, kind: invoiceKind, ...(invoiceRate ? { exchangeRate: invoiceRate } : {}) })}
                    disabled={!!retry && (!retry.approved || (sameScope && !invoiceRate)) || !draftBranch || disabled || !!branches.error || branches.isFetching}>
                    {invoiceDraft.isPending ? translate('Okunuyor…') : translate('Taslak çıkar')}
                  </Button>
                </Stack>
              </Box>
            )}
            {o.balance.exhausted && !o.ownKey && (
              <Alert severity="warning">
                {translate('Bu ayın kredisi bitti. Hazır sorular kredi harcamadan çalışmaya devam eder.')}
                {!o.canManage && !supportView && <>{' '}{translate('Kredi için hesap sahibine başvurun.')}</>}
                {o.canManage && !supportView && (
                  <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1}>
                    {isOwner(access.data) && <Button component={RouterLink} to={AI_PATH + '?sekme=kredi'} color="inherit" sx={{ minHeight: 44 }}>{translate('Kredi satın al')}</Button>}
                    <Button component={RouterLink} to={AI_PATH + '?sekme=ayarlar'} color="inherit" sx={{ minHeight: 44 }}>{translate('Kendi anahtarımı kullan')}</Button>
                  </Stack>
                )}
              </Alert>
            )}

            {canFree && !composingInvoice && (
              <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
                <Typography variant="caption" color="text.secondary">
                  {translate('Yanıt')}
                </Typography>
                <ToggleButtonGroup size="small" exclusive value={effort} onChange={(_e, v: AiEffort | null) => v && setEffort(v)} aria-label={translate('Yanıt ayrıntısı')} sx={{ flexWrap: 'wrap' }}>
                  {efforts.map((k) => (
                    <ToggleButton key={k} value={k}>
                      {translate(EFFORT_LABEL[k])}
                    </ToggleButton>
                  ))}
                </ToggleButtonGroup>
                {(effort === 'xhigh' || effort === 'max') && (
                  <Typography variant="caption" color="text.secondary" sx={{ flexBasis: '100%' }}>
                    {translate('Yanıt birkaç dakika sürebilir. Ücreti sağlayıcınız alır.')}
                  </Typography>
                )}
              </Stack>
            )}
            {o.models.length > 0 && !composingInvoice && (
              <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
                <Typography variant="caption" color="text.secondary">
                  {translate('Model')}
                </Typography>
                <Autocomplete size="small" disableClearable autoHighlight sx={{ width: 240, maxWidth: '100%' }}
                  options={[AUTO_MODEL, ...modelsByProvider(o.models).flatMap((g) => g.models)]}
                  value={o.models.find((m) => m.key === model) ?? AUTO_MODEL}
                  onChange={(_e, m) => setModel(m.key)}
                  isOptionEqualToValue={(a, b) => a.key === b.key}
                  getOptionLabel={(m) => ('provider' in m ? m.label : translate('Otomatik'))}
                  groupBy={(m) => ('provider' in m ? m.providerLabel : '')}
                  filterOptions={findModels}
                  noOptionsText={translate('Model bulunamadı')}
                  renderOption={({ key: _key, ...props }, m) => (
                    <li key={m.key} {...props}>
                      {'provider' in m ? `${m.label}${o.ownKey ? '' : ` · ${multiplierLabel(m.creditMultiplier)}`}${m.recommended ? translate(' · Önerilen') : ''}` : translate('Otomatik')}
                    </li>
                  )}
                  renderInput={(params) => <TextField {...params} inputProps={{ ...params.inputProps, 'aria-label': translate('Model') }} />}
                />
              </Stack>
            )}
            <div ref={endRef} />
          </Stack>
          <Box component="form" onSubmit={submit} sx={{ flexShrink: 0 }}>
            {editing && text && !composingInvoice && (
              <Stack direction="row" alignItems="center" sx={{ mb: 1, gap: 1 }}>
                <Typography variant="caption" role="status" color="text.secondary" sx={{ flex: 1 }}>
                  {missingFile ? translate('Bu soruda "{ad}" vardı. Belge saklanmadığı için yeniden ekleyin.', { ad: missingFile }) : repeatTool ? translate('Hazır sorular kredi harcamaz.') : translate('Önceki yanıt korunur. Tekrar göndermek kredi harcayabilir.')}
                </Typography>
                <Button sx={{ minHeight: 44 }} disabled={busy} onClick={stopEditing}>
                  {translate('Vazgeç')}
                </Button>
              </Stack>
            )}
            <FileQuestionCard q={fileQuestion} disabled={disabled} onAdd={() => fileRef.current?.click()}
              onInvoice={canInvoice ? (f) => { if (editing) stopEditing(); fileQuestion.clear(); invoiceDraft.reset(); setInvoiceFile(f); } : undefined} />
            {docs.length > 0 && (
              <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap" sx={{ mb: 1 }}>
                {docs.map((d, i) => (
                  <Chip key={`${i}-${d.name}`} size="small" sx={{ maxWidth: '100%' }} disabled={busy} label={translate('Belge: {name}', { name: d.name })} onDelete={() => setDocs(docs.filter((_, n) => n !== i))} />
                ))}
              </Stack>
            )}
            {listening && (
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
                <Typography variant="body2" color="error">{translate('Dinleniyor…')}</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{dictation.interim}</Typography>
                <Button sx={{ minHeight: 44, flexShrink: 0 }} aria-label={translate('Dinlemeyi iptal et')} onClick={() => { dictation.cancel(); setText(beforeDictation.current); inputRef.current?.focus(); }}>{translate('Vazgeç')}</Button>
              </Stack>
            )}
            {dictation.error && (
              <Alert severity="warning" sx={{ mb: 1 }} onClose={dictation.clearError}>
                {translate(dictation.error)}
              </Alert>
            )}
            {micCheck && <MicCheck onClose={() => setMicCheck(false)} />}
            {text.trim() && !disabled && !listening && !micCheck && !editing && !invoiceFile && !attachment &&
              !docs.length && !fileQuestion.picked && !access.isError && !access.isFetching && (
                <AssistantGuide text={text} access={access.data} />
              )}
            <TextField
              fullWidth
              size="small"
              multiline
              maxRows={4}
              inputRef={inputRef}
              label={translate('Sorunuzu yazın')}
              value={text}
              onChange={(e) => {
                setText(e.target.value.slice(0, MAX_QUESTION));
                beforeDictation.current = e.target.value.slice(0, MAX_QUESTION);
                // Belgesi ekli düzenleme, metin baştan yazılırken bırakılmaz.
                if (!e.target.value && !attachment && !fileQuestion.picked) setEditingId(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e);
                if (e.key === 'Escape' && editing) {
                  // Asistan penceresi kapanmasın; yalnız düzenlemeden çıkılır.
                  e.stopPropagation();
                  stopEditing();
                }
              }}
              disabled={disabled || composingInvoice}
              slotProps={{
                input: {
                  endAdornment: (
                    <InputAdornment position="end">
                      <Tooltip title={canDoc ? (canInvoice ? translate('Belge ekle (Excel, metin, CSV; fatura fotoğrafı ya da PDF)') : limits ? translate('Belge, fotoğraf ya da PDF ekle') : translate('Belge ekle (Excel, metin, CSV, HTML)')) : canInvoice ? translate('Fatura fotoğrafı ya da PDF\'inden taslak') : translate('Belge okuma için sağlayıcı gerekir')}>
                        <span>
                          <IconButton aria-label={translate('Belge ekle')} onClick={() => fileRef.current?.click()} disabled={disabled || composingInvoice || (!!editing && !canDoc) || (!canDoc && !canInvoice) || docs.length >= ATTACHMENT_MAX_FILES || (!!fileQuestion.picked && !fileQuestion.canAdd)}>
                            <AttachFileIcon fontSize="small" />
                          </IconButton>
                        </span>
                      </Tooltip>
                      {dictation.supported && (
                        <Tooltip title={listening ? translate('Dinlemeyi bitir') : translate('Sesle sor')}>
                          <span>
                            <IconButton aria-label={listening ? translate('Dinlemeyi bitir') : translate('Sesle sor')} color={listening ? 'error' : 'default'} onClick={listening ? dictation.stop : () => { beforeDictation.current = text; dictation.start(); }} disabled={disabled || composingInvoice}>
                              {listening ? <StopIcon fontSize="small" /> : <MicIcon fontSize="small" />}
                            </IconButton>
                          </span>
                        </Tooltip>
                      )}
                      <IconButton type="submit" aria-label={translate('Gönder')} disabled={!text.trim() || disabled || composingInvoice || (!!attachment && (!canDoc || docsTooLong))}>
                        <SendIcon fontSize="small" />
                      </IconButton>
                    </InputAdornment>
                  ),
                },
              }}
            />
            <Stack direction="row" useFlexGap flexWrap="wrap">
              {!!navigator.mediaDevices?.getUserMedia && (
                <Button type="button" size="small" color="inherit" startIcon={<GraphicEqIcon />}
                  sx={{ minHeight: 44 }} disabled={listening || micCheck} onClick={() => setMicCheck(true)}>
                  {translate('Mikrofonu dene')}
                </Button>
              )}
              {dictation.supported && <SpeechLanguageButton disabled={listening} onChange={dictation.clearError} />}
            </Stack>
            <input
              ref={fileRef}
              type="file"
              multiple={canDoc || fileQuestion.maxFiles > 1}
              hidden
              accept={[canDoc && ATTACHMENT_ACCEPT, limits?.types.join(','), canInvoice && INVOICE_FILE_ACCEPT, canInvoice && !canDoc && INVOICE_TEXT_ACCEPT].filter(Boolean).join(',')}
              onChange={onFile}
              data-testid="ai-file"
            />
            {limits && <input ref={retryFileRef} type="file" hidden multiple={(failedQuestion?.fileCount ?? 1) > 1} accept={[...limits.types, ...(limits.textTotalBytes ? [ATTACHMENT_ACCEPT] : [])].join(',')} onChange={onRetryFile} data-testid="ai-retry-file" />}
            <input ref={invoiceRef} type="file" hidden accept={`${INVOICE_FILE_ACCEPT},${INVOICE_TEXT_ACCEPT}`} onChange={onInvoiceFile} data-testid="ai-invoice-file" />
          </Box>
        </>
      )}
    </Stack>
  );
}
