/**
 * Yarım kalan yeni kayıt: pencere kapanır, sayfa yenilenir ya da oturum düşerse
 * yazılanlar bu cihazda kalır. Form yeniden açılınca sürdürmek ya da silmek sorulur.
 * Kayıt gönderilip yanıtı gelmediyse bunu da söyler: aynı iş iki kez yazılmasın.
 */
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import { type ReactNode, useEffect, useRef, useState } from 'react';

import { t } from '../i18n';
import { fmtDateTime } from './format';
import { answerLost, neverSent } from './safePost';
import { useSession } from './session';

const PREFIX = 'ik.formDraft.';
const KEEP_MS = 7 * 86_400_000;

interface Stored<V> {
  v: V;
  at: string;
  /** Kaydetme isteği gitti, sonucu öğrenilemedi. */
  sent?: boolean;
  /** Giden isteğin kimliği: aynı kimlikle sürerse sunucu ikinci kayıt açmaz. */
  id?: string;
  /** Ekli dosya vardı; cihazda saklanmaz. */
  files?: boolean;
}

function readDraft<V>(key: string | null): (Stored<V> & { raw: string }) | null {
  if (!key) return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const d = JSON.parse(raw) as Partial<Stored<V>> | null;
    const age = Date.now() - Date.parse(d?.at ?? '');
    if (!d || typeof d.v !== 'object' || d.v === null || !(age < KEEP_MS)) {
      localStorage.removeItem(key);
      return null;
    }
    return { v: d.v, at: d.at!, sent: d.sent === true, id: typeof d.id === 'string' ? d.id : undefined, files: d.files === true, raw };
  } catch {
    return null;
  }
}

/** Başka sekmede yazılan taslağı silmemek için yalnız bilinen içerik silinir. */
function dropDraft(key: string | null, raw: string | null) {
  if (!key || raw === null) return;
  try {
    if (localStorage.getItem(key) === raw) localStorage.removeItem(key);
  } catch {
    // Tarayıcı depolaması kapalı: saklanmış taslak da yoktur.
  }
}

export function useFormDraft<V extends object>({ form, value, save, restore, usable, request, files = false }: {
  /** Formun adı; düzenleme ya da hazır gelen kayıtta null (taslak tutulmaz). */
  form: string | null;
  /** Saklanacak alanlar; yazılmaya değer bir şey yoksa null. */
  value: V | null;
  save: { isPending: boolean; error: unknown };
  restore(v: V): void;
  /** Taslak şu an açılabilir mi (ör. deposu seçili şubede mi); açılamıyorsa sorulmaz, üzerine de yazılmaz. */
  usable?(v: V): boolean;
  /** Tekrarı sunucunun tanıdığı kayıtlarda isteğin kimliği. */
  request?: { id: string | null; resume(id: string): void };
  /** Formda ekli dosya ya da fotoğraf var mı. */
  files?: boolean;
}): { notice: ReactNode; /** Kayıt yazıldı ya da kişi vazgeçti: taslak silinir. */ clear(): void } {
  const { accountId, user, view } = useSession();
  const key = form && accountId && user && !view ? `${PREFIX}${accountId}.${user.id}.${form}` : null;
  const [found, setFound] = useState(() => readDraft<V>(key));
  const mine = useRef<string | null>(null);
  const done = useRef(false);
  const content = value && JSON.stringify(value);
  /** Sürdürülen taslak: uyarısı form kapanana kadar görünür. */
  const [resumed, setResumed] = useState<{ sent: boolean; files: boolean } | null>(null);
  // Sonucu bir kez belirsiz kalan kayıt, sonraki ret (yetki, çakışma) ile kesinleşmez; kaydedilene ya da silinene kadar belirsizdir.
  const lost = !!save.error && answerLost(save.error) && !neverSent(save.error);
  const [unsure, setUnsure] = useState(false);
  if (lost && !unsure) setUnsure(true);
  const sent = save.isPending || lost || unsure;
  const requestId = (sent && request?.id) || null;

  useEffect(() => {
    // Eskisi için karar verilmeden üzerine yazılmaz.
    if (!key || found || done.current) return;
    if (content === null) {
      dropDraft(key, mine.current);
      mine.current = null;
      return;
    }
    const raw = `{"v":${content},"at":${JSON.stringify(new Date().toISOString())}${sent ? ',"sent":true' : ''}${requestId ? `,"id":${JSON.stringify(requestId)}` : ''}${files || resumed?.files ? ',"files":true' : ''}}`;
    try {
      // Başka sekmede gönderilip sonucu beklenen taslak ezilmez.
      if (localStorage.getItem(key) !== mine.current && readDraft<V>(key)?.sent) return;
      localStorage.setItem(key, raw);
      mine.current = raw;
    } catch {
      // Depolama dolu ya da kapalı: form eskisi gibi çalışır.
    }
  }, [key, found, content, sent, requestId, files, resumed]);

  const clear = () => {
    done.current = true;
    dropDraft(key, mine.current);
  };

  const SENT = t('Gönderilmişti ama sonucu öğrenilemedi; önce listede olup olmadığına bakın.');
  const FILES = t('Eklenen dosya ve fotoğraflar saklanmadı; yeniden ekleyin.');
  const open = found && !save.isPending && (usable?.(found.v) ?? true) && (
    <Alert
      severity={found.sent ? 'warning' : 'info'}
      role="status"
      sx={{ mb: 2, flexWrap: { xs: 'wrap', sm: 'nowrap' }, '& .MuiAlert-message': { flex: '1 1 200px' } }}
      action={
        <>
          <Button
            color="inherit"
            sx={{ minHeight: 44 }}
            onClick={() => {
              mine.current = found.raw;
              restore(found.v);
              if (found.id) request?.resume(found.id);
              setUnsure(!!found.sent);
              setResumed({ sent: !!found.sent, files: !!found.files });
              setFound(null);
            }}
          >
            {t('Devam et')}
          </Button>
          <Button
            color="inherit"
            sx={{ minHeight: 44 }}
            onClick={() => {
              dropDraft(key, found.raw);
              setFound(null);
            }}
          >
            {t('Sil')}
          </Button>
        </>
      }
    >
      {t('Yarım kalan kaydınız var ({zaman}).', { zaman: fmtDateTime(found.at) })}
      {found.sent ? ` ${SENT}` : ''}
      {found.files ? ` ${FILES}` : ''}
      {content !== null ? ` ${t('Karar verene kadar yeni yazdıklarınız saklanmaz; devam ederseniz onların yerine geçer.')}` : ''}
    </Alert>
  );
  // Kaybolan yanıtın kendi hatası formda zaten yazar; sonraki hata onu örterse burada kalır.
  const warn = resumed?.sent || (unsure && !lost && !save.isPending);
  const after = !found && (warn || resumed?.files) && (
    <Alert severity={warn ? 'warning' : 'info'} role="status" sx={{ mb: 2 }}>
      {[warn && SENT, resumed?.files && FILES].filter(Boolean).join(' ')}
    </Alert>
  );
  return { notice: open || after, clear };
}
