/**
 * Belgelerim, personel ekranı (45. aşama). Kişi kendisine sunulan belgeleri
 * görür, okur ve parolasını yeniden girerek okundu onayı verir. Bu bir
 * uygulama içi onay kaydıdır; elektronik imza değildir.
 */
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import {
  Alert,
  Box,
  Button,
  Card,
  CardActionArea,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';

import { ApiError } from '../../api/client';
import type { AckConfirmResult, AckResponseKind, MyAckDocument, MyAckDocumentDetail } from '../../api/types';
import { AckBody } from '../../components/AckBody';
import { EmptyState, ErrorAlert, Loading } from '../../components/common';
import { StatusBadge } from '../../components/ui';
import { useDs } from '../../design/ds';
import { ACK_STAFF_PATH, ACK_STATE, fmtBytes, MY_ACK_STATE, shortHash } from '../../lib/ackDocuments';
import { saveBlob } from '../../lib/download';
import { fmtDate, fmtDateTime } from '../../lib/format';
import { MY_ACK_INVALIDATE, useAccountMutation, useMyAckDocument, useMyAckDocuments } from '../../lib/queries';
import { useSession } from '../../lib/session';
import { StaffShell } from './StaffShell';

// ---------------------------------------------------------------------------
// Liste
// ---------------------------------------------------------------------------

export function MyDocumentsPage() {
  const my = useMyAckDocuments();
  const docs = my.data?.documents ?? [];
  const waiting = docs.filter((d) => d.canConfirm);
  const others = docs.filter((d) => !d.canConfirm);

  return (
    <StaffShell title="Belgelerim">
      <ErrorAlert error={my.error} onRetry={() => void my.refetch()} />
      {my.isPending ? (
        <Loading />
      ) : docs.length === 0 ? (
        !my.error && <EmptyState icon={<DescriptionIcon />} title="Size sunulan bir belge yok" text="İşyeriniz bir sözleşme, yönetmelik ya da talimat yayınladığında burada görünür." />
      ) : (
        <Stack spacing={2.5}>
          {waiting.length > 0 && (
            <Box component="section" aria-label="Onayınızı bekleyenler">
              <SectionTitle text={`Onayınızı bekleyenler (${waiting.length})`} />
              <Stack spacing={1.25}>
                {waiting.map((d) => (
                  <DocCard key={d.id} doc={d} />
                ))}
              </Stack>
            </Box>
          )}
          {others.length > 0 && (
            <Box component="section" aria-label="Diğer belgeler">
              <SectionTitle text={waiting.length ? 'Onayladıklarınız ve bilgilendirmeler' : 'Belgeler'} />
              <Stack spacing={1.25}>
                {others.map((d) => (
                  <DocCard key={d.id} doc={d} />
                ))}
              </Stack>
            </Box>
          )}
        </Stack>
      )}
    </StaffShell>
  );
}

function SectionTitle({ text }: { text: string }) {
  return (
    <Typography component="h2" sx={{ fontSize: 13, fontWeight: 600, color: 'text.secondary', mb: 1 }}>
      {text}
    </Typography>
  );
}

function docNote(d: MyAckDocument): string {
  if (d.state === 'CONFIRMED' && d.confirmation) return `${fmtDateTime(d.confirmation.confirmedAt)} tarihinde onayladınız (sürüm ${d.confirmation.versionNumber}).`;
  if (d.archived) return 'Belge arşivlendi.';
  if (d.updatedSinceConfirm) return 'Belge güncellendi; yeni sürümü yeniden onaylamanız bekleniyor.';
  if (d.dueDate) return `Son onay günü: ${fmtDate(d.dueDate)}`;
  if (d.state === 'INFO') return 'Okumanız yeterli; onay istenmiyor.';
  return `Yayın: ${fmtDateTime(d.publishedAt)}`;
}

function DocCard({ doc }: { doc: MyAckDocument }) {
  const navigate = useNavigate();
  return (
    <Card>
      <CardActionArea onClick={() => navigate(`${ACK_STAFF_PATH}/${doc.id}`)} sx={{ p: 2 }} aria-label={`${doc.title}: ${MY_ACK_STATE[doc.state]}`}>
        <Stack direction="row" spacing={1.5} alignItems="center">
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>
              {doc.title}
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
              {[doc.type?.name, `Sürüm ${doc.versionNumber}`].filter(Boolean).join(' · ')}
            </Typography>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
              <StatusBadge status={ACK_STATE[doc.state].status} label={MY_ACK_STATE[doc.state]} />
              <Typography variant="body2" color="text.secondary">
                {docNote(doc)}
              </Typography>
            </Stack>
          </Box>
          <ChevronRightIcon color="action" />
        </Stack>
      </CardActionArea>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Belge: okuma ve onay
// ---------------------------------------------------------------------------

export function MyDocumentPage() {
  const { id } = useParams<{ id: string }>();
  const doc = useMyAckDocument(id);
  return (
    <StaffShell title="Belge" back={ACK_STAFF_PATH}>
      <ErrorAlert error={doc.error} onRetry={() => void doc.refetch()} />
      {doc.isPending ? <Loading /> : doc.data ? <Reader key={doc.data.version.id} doc={doc.data} onChanged={() => void doc.refetch()} /> : null}
    </StaffShell>
  );
}

const IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'];

function Reader({ doc, onChanged }: { doc: MyAckDocumentDetail; onChanged(): void }) {
  const ds = useDs();
  const { api } = useSession();
  const v = doc.version;
  const hasBody = v.body.trim().length > 0;

  // Okuma koşulu: metin sonuna kadar kaydırılmış, ek dosya açılmış olmalı.
  const boxRef = useRef<HTMLDivElement>(null);
  const [readEnd, setReadEnd] = useState(!hasBody);
  const [fileSeen, setFileSeen] = useState(!v.file);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [fileError, setFileError] = useState<unknown>(null);
  const [fileBusy, setFileBusy] = useState(false);
  const checkEnd = useCallback(() => {
    const el = boxRef.current;
    if (el && el.scrollTop + el.clientHeight >= el.scrollHeight - 24) setReadEnd(true);
  }, []);
  // Kısa belge kutuya sığar: kaydırmaya gerek kalmaz.
  useEffect(() => {
    checkEnd();
    window.addEventListener('resize', checkEnd);
    return () => window.removeEventListener('resize', checkEnd);
  }, [checkEnd]);

  // Belgenin açıldığı an sunucuya bildirilir (onayın ön koşulu ve kayıtta "ilk açılış").
  const [opened, setOpened] = useState(!!doc.openedAt);
  useEffect(() => {
    if (opened || !doc.inAudience || doc.archived) return;
    let cancelled = false;
    api
      .post(`/ack-documents/my/${doc.id}/open`, { versionId: v.id })
      .then(() => !cancelled && setOpened(true))
      .catch((e) => {
        if (!cancelled && e instanceof ApiError && e.code === 'VERSION_CHANGED') onChanged();
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id, v.id]);

  useEffect(() => () => void (imageUrl && URL.revokeObjectURL(imageUrl)), [imageUrl]);

  async function openFile() {
    if (!v.file) return;
    setFileError(null);
    setFileBusy(true);
    try {
      const { blob } = await api.download(`/ack-documents/my/${doc.id}/file`, v.file.name);
      // Tür sunucunun dosya içeriğinden belirlediği türdür; tarayıcının tahminine bırakılmaz.
      const typed = new Blob([blob], { type: v.file.mime });
      if (IMAGE_MIMES.includes(v.file.mime)) {
        if (typeof URL.createObjectURL === 'function') setImageUrl(URL.createObjectURL(typed));
      } else if (typeof URL.createObjectURL === 'function') {
        const url = URL.createObjectURL(typed);
        const win = window.open(url, '_blank', 'noopener');
        if (!win) saveBlob(typed, v.file.name);
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
      setFileSeen(true);
    } catch (e) {
      setFileError(e);
    } finally {
      setFileBusy(false);
    }
  }

  const ready = readEnd && fileSeen;
  const state = ACK_STATE[doc.state];

  return (
    <Stack spacing={2}>
      <Box>
        <Typography variant="h6" component="h2" sx={{ overflowWrap: 'anywhere' }}>
          {v.title}
        </Typography>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 0.75 }}>
          <StatusBadge status={state.status} label={MY_ACK_STATE[doc.state]} />
          <Typography variant="body2" color="text.secondary">
            {[doc.type?.name, `Sürüm ${v.number}`, `Yayın: ${fmtDateTime(v.publishedAt)}`].filter(Boolean).join(' · ')}
          </Typography>
        </Stack>
      </Box>

      {doc.archived && <Alert severity="info">Bu belge arşivlendi. Onay kaydınız saklanıyor.</Alert>}
      {doc.updatedSinceConfirm && doc.canConfirm && (
        <Alert severity="warning">
          Belge güncellendi; önceki onayınız eski sürüme ait. Yeni sürümü okuyup yeniden onaylamanız bekleniyor.
          {v.changeNote ? ` Değişiklik: ${v.changeNote}` : ''}
        </Alert>
      )}
      {!doc.updatedSinceConfirm && v.changeNote && v.number > 1 && <Alert severity="info">Bu sürümde değişen: {v.changeNote}</Alert>}
      {doc.canConfirm && doc.dueDate && (
        <Alert severity={doc.state === 'OVERDUE' ? 'error' : 'info'}>
          {doc.state === 'OVERDUE' ? `Son onay günü ${fmtDate(doc.dueDate)} idi; süre geçti. Belgeyi yine de onaylayabilirsiniz.` : `Son onay günü: ${fmtDate(doc.dueDate)}`}
        </Alert>
      )}

      {hasBody && (
        <Card>
          <Box
            ref={boxRef}
            onScroll={checkEnd}
            tabIndex={0}
            role="document"
            aria-label="Belge metni"
            data-testid="ack-body"
            sx={{ maxHeight: '58dvh', overflowY: 'auto', p: 2.25, borderRadius: 'inherit' }}
          >
            <AckBody text={v.body} />
          </Box>
          {doc.canConfirm && !readEnd && (
            <Box sx={{ px: 2.25, py: 1, borderTop: `1px solid ${ds.line}`, bgcolor: ds.surface2, fontSize: 12.5, color: ds.ink2 }}>
              Onaylayabilmek için metni sonuna kadar kaydırın.
            </Box>
          )}
        </Card>
      )}

      {v.file && (
        <Card sx={{ p: 2 }}>
          <Stack direction="row" spacing={1.5} alignItems="center">
            <DescriptionIcon color="action" />
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>
                {v.file.name}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Ek dosya · {v.file.mime === 'application/pdf' ? 'PDF' : 'Resim'} · {fmtBytes(v.file.size)}
              </Typography>
            </Box>
            <Button variant="outlined" startIcon={<OpenInNewIcon />} onClick={() => void openFile()} disabled={fileBusy}>
              {fileSeen && (imageUrl || v.file.mime === 'application/pdf') ? 'Yeniden aç' : 'Dosyayı aç'}
            </Button>
          </Stack>
          <ErrorAlert error={fileError} />
          {imageUrl && <Box component="img" src={imageUrl} alt={v.file.name} sx={{ display: 'block', width: '100%', mt: 2, borderRadius: 1.5, border: `1px solid ${ds.line}` }} />}
          {doc.canConfirm && !fileSeen && (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              Onaylayabilmek için ek dosyayı açıp okuyun.
            </Typography>
          )}
        </Card>
      )}

      {doc.confirmation && doc.state === 'CONFIRMED' && <ConfirmedCard record={doc.confirmation} />}
      {doc.canConfirm && <ConfirmForm doc={doc} ready={ready && opened} onChanged={onChanged} />}
      {doc.state === 'INFO' && doc.inAudience && <Alert severity="info">Bu belge bilgilendirme amaçlıdır; onay istenmiyor.</Alert>}

      <Responses doc={doc} onChanged={onChanged} />

      {doc.history.length > (doc.confirmation && doc.state === 'CONFIRMED' ? 1 : 0) && (
        <Card sx={{ p: 2 }}>
          <Typography component="h3" fontWeight={600} sx={{ mb: 1 }}>
            Onay geçmişiniz
          </Typography>
          <Stack divider={<Divider flexItem />} spacing={1}>
            {doc.history.map((h) => (
              <Stack key={h.recordNo} direction="row" justifyContent="space-between" spacing={2}>
                <Typography variant="body2">Sürüm {h.versionNumber}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {fmtDateTime(h.confirmedAt)} · Kayıt no {h.recordNo}
                </Typography>
              </Stack>
            ))}
          </Stack>
        </Card>
      )}

      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
        {doc.legalNote}
      </Typography>
    </Stack>
  );
}

function ConfirmedCard({ record }: { record: NonNullable<MyAckDocumentDetail['confirmation']> }) {
  const ds = useDs();
  return (
    <Card sx={{ p: 2, borderColor: ds.good }} role="status">
      <Typography fontWeight={600} sx={{ color: ds.good }}>
        Bu belgeyi onayladınız
      </Typography>
      <Typography variant="body2" sx={{ mt: 0.5 }}>
        {fmtDateTime(record.confirmedAt)} · Sürüm {record.versionNumber}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
        Kayıt no {record.recordNo} · İçerik özeti {shortHash(record.contentHash)}
      </Typography>
    </Card>
  );
}

function ConfirmForm({ doc, ready, onChanged }: { doc: MyAckDocumentDetail; ready: boolean; onChanged(): void }) {
  const [accepted, setAccepted] = useState(false);
  const [password, setPassword] = useState('');
  const confirm = useAccountMutation(
    (api, body: { versionId: string; password: string; accepted: true }) => api.post<AckConfirmResult>(`/ack-documents/my/${doc.id}/confirm`, body),
    MY_ACK_INVALIDATE,
  );
  const wrongPassword = confirm.error instanceof ApiError && confirm.error.code === 'WRONG_PASSWORD';
  const stale = confirm.error instanceof ApiError && confirm.error.code === 'VERSION_CHANGED';

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!ready || !accepted || !password) return;
    confirm.mutate({ versionId: doc.version.id, password, accepted: true }, { onSuccess: () => setPassword('') });
  }

  return (
    <Card component="form" onSubmit={onSubmit} sx={{ p: 2 }} aria-label="Okundu onayı">
      <Typography component="h3" fontWeight={600}>
        Okundu onayı
      </Typography>
      {!ready && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          Onay alanı, belgeyi sonuna kadar okuduğunuzda açılır.
        </Typography>
      )}
      {stale ? (
        <Alert severity="warning" sx={{ mt: 1.5 }} action={<Button color="inherit" size="small" onClick={onChanged}>Yenile</Button>}>
          Belge siz okurken güncellendi. Yeni sürümü okuyup onaylayın.
        </Alert>
      ) : (
        !wrongPassword && <ErrorAlert error={confirm.error} />
      )}
      <FormControlLabel
        sx={{ mt: 1, alignItems: 'flex-start' }}
        control={<Checkbox checked={accepted} onChange={(e) => setAccepted(e.target.checked)} disabled={!ready} sx={{ mt: -0.75 }} />}
        label={doc.statement}
      />
      <TextField
        label="Hesap parolanız"
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        disabled={!ready}
        error={wrongPassword}
        helperText={wrongPassword ? 'Parola yanlış. Onay kaydedilmedi.' : 'Onayı sizin verdiğinizi doğrulamak için parolanızı yeniden girin.'}
        fullWidth
        sx={{ mt: 1.5 }}
      />
      <Button type="submit" variant="contained" fullWidth size="large" disabled={!ready || !accepted || !password || confirm.isPending} sx={{ mt: 2 }}>
        Okudum, onaylıyorum
      </Button>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
        Onayınız adınız, tarih ve saat, cihaz ve bağlantı bilginiz ve belgenin bu sürümünün özetiyle birlikte kaydedilir.
      </Typography>
    </Card>
  );
}

function Responses({ doc, onChanged }: { doc: MyAckDocumentDetail; onChanged(): void }) {
  const ds = useDs();
  const [kind, setKind] = useState<AckResponseKind | null>(null);
  const [note, setNote] = useState('');
  const respond = useAccountMutation(
    (api, body: { versionId: string; kind: AckResponseKind; note: string }) => api.post(`/ack-documents/my/${doc.id}/respond`, body),
    MY_ACK_INVALIDATE,
  );
  const close = () => {
    setKind(null);
    setNote('');
    respond.reset();
  };
  const waiting = doc.responses.some((r) => !r.answeredAt);
  if (!doc.inAudience && doc.responses.length === 0) return null;

  return (
    <Card sx={{ p: 2 }} component="section" aria-label="Soru ve itiraz">
      <Typography component="h3" fontWeight={600}>
        Soru ve itiraz
      </Typography>
      {doc.responses.length === 0 ? (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          Anlamadığınız ya da katılmadığınız bir yer varsa yöneticinize yazabilirsiniz.
        </Typography>
      ) : (
        <Stack spacing={1.5} sx={{ mt: 1.5 }}>
          {doc.responses.map((r) => (
            <Box key={r.id} sx={{ p: 1.5, borderRadius: 2, bgcolor: ds.surface2, border: `1px solid ${ds.line}` }}>
              <Typography variant="body2" color="text.secondary">
                {r.kind === 'REJECTION' ? 'İtirazınız' : 'Sorunuz'} · {fmtDateTime(r.createdAt)} · Sürüm {r.versionNumber}
              </Typography>
              <Typography sx={{ mt: 0.5, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{r.note}</Typography>
              {r.answeredAt ? (
                <Box sx={{ mt: 1, pl: 1.5, borderLeft: `2px solid ${ds.line2}` }}>
                  <Typography variant="body2" color="text.secondary">
                    {r.answeredByName} yanıtladı · {fmtDateTime(r.answeredAt)}
                  </Typography>
                  <Typography sx={{ mt: 0.25, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{r.answer}</Typography>
                </Box>
              ) : (
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
                  Yanıt bekleniyor.
                </Typography>
              )}
            </Box>
          ))}
        </Stack>
      )}
      {doc.inAudience && (
        <>
          <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
            <Button variant="outlined" onClick={() => setKind('QUESTION')} disabled={!doc.canRespond}>
              Soru sor
            </Button>
            {doc.canReject && (
              <Button variant="outlined" color="inherit" onClick={() => setKind('REJECTION')} disabled={!doc.canRespond}>
                İtiraz et
              </Button>
            )}
          </Stack>
          {waiting && (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              Yanıt bekleyen bir yazınız var; yanıtlanınca yenisini yazabilirsiniz.
            </Typography>
          )}
        </>
      )}
      <Dialog open={kind !== null} onClose={close} fullWidth maxWidth="xs">
        <DialogTitle>{kind === 'REJECTION' ? 'Belgeye itiraz et' : 'Belge hakkında soru sor'}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={respond.error} />
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            {kind === 'REJECTION'
              ? 'İtirazınız yöneticinize iletilir ve belgeyi onaylamadığınız kayda geçer. Dilerseniz sonradan onaylayabilirsiniz.'
              : 'Sorunuz yöneticinize iletilir. Yanıt gelince bildirim alırsınız.'}
          </Typography>
          <TextField
            label={kind === 'REJECTION' ? 'İtiraz gerekçeniz' : 'Sorunuz'}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            multiline
            minRows={3}
            fullWidth
            autoFocus
            slotProps={{ htmlInput: { maxLength: 1000 } }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={close}>Vazgeç</Button>
          <Button
            variant="contained"
            disabled={note.trim().length < 3 || respond.isPending}
            onClick={() =>
              kind &&
              respond.mutate(
                { versionId: doc.version.id, kind, note: note.trim() },
                {
                  onSuccess: () => {
                    close();
                    onChanged();
                  },
                },
              )
            }
          >
            Gönder
          </Button>
        </DialogActions>
      </Dialog>
    </Card>
  );
}
