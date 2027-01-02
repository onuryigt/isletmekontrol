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
import { answerLost } from './safePost';
import { useSession } from './session';

const PREFIX = 'ik.formDraft.';
const KEEP_MS = 7 * 86_400_000;

interface Stored<V> {
  v: V;
  at: string;
  /** Kaydetme isteği gitti, sonucu öğrenilemedi. */
  sent?: boolean;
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
    return { v: d.v, at: d.at!, sent: d.sent === true, raw };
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

export function useFormDraft<V extends object>({ form, value, save, restore, usable }: {
  /** Formun adı; düzenleme ya da hazır gelen kayıtta null (taslak tutulmaz). */
  form: string | null;
  /** Saklanacak alanlar; yazılmaya değer bir şey yoksa null. */
  value: V | null;
  save: { isPending: boolean; error: unknown };
  restore(v: V): void;
  /** Taslak şu an açılabilir mi (ör. deposu seçili şubede mi); açılamıyorsa sorulmaz, üzerine de yazılmaz. */
  usable?(v: V): boolean;
}): { notice: ReactNode; /** Kayıt yazıldı ya da kişi vazgeçti: taslak silinir. */ clear(): void } {
  const { accountId, user, view } = useSession();
  const key = form && accountId && user && !view ? `${PREFIX}${accountId}.${user.id}.${form}` : null;
  const [found, setFound] = useState(() => readDraft<V>(key));
  const mine = useRef<string | null>(null);
  const done = useRef(false);
  const content = value && JSON.stringify(value);
  const sent = save.isPending || (!!save.error && answerLost(save.error));

  useEffect(() => {
    // Eskisi için karar verilmeden üzerine yazılmaz.
    if (!key || found || done.current) return;
    if (content === null) {
      dropDraft(key, mine.current);
      mine.current = null;
      return;
    }
    const raw = `{"v":${content},"at":${JSON.stringify(new Date().toISOString())}${sent ? ',"sent":true' : ''}}`;
    try {
      localStorage.setItem(key, raw);
      mine.current = raw;
    } catch {
      // Depolama dolu ya da kapalı: form eskisi gibi çalışır.
    }
  }, [key, found, content, sent]);

  const clear = () => {
    done.current = true;
    dropDraft(key, mine.current);
  };

  const notice = found && !save.isPending && (usable?.(found.v) ?? true) && (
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
      {found.sent ? ` ${t('Gönderilmişti ama sonucu öğrenilemedi; önce listede olup olmadığına bakın.')}` : ''}
      {content !== null ? ` ${t('Devam ederseniz şu an yazdıklarınızın yerine geçer.')}` : ''}
    </Alert>
  );
  return { notice, clear };
}
