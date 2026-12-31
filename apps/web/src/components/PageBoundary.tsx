/**
 * Sayfa çizilemezse ekran boş kalmaz: ne olduğu yazar, menü yerinde durur.
 *
 * En sık neden yeni sürümdür: açık sekme, sunucudan kalkmış eski bir dosyayı ister.
 * Kişi sayfaya yeni geçtiyse yenileme bir kez kendiliğinden yapılır. Sonradan açılan
 * bir parça inmediyse yalnız düğme çıkar: yarım kalan form haber vermeden silinmez.
 */
import { Button } from '@mui/material';
import { Component, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';

import { t } from '../i18n';
import { EmptyState } from './common';

const MISSING_FILE = /dynamically imported module|importing a module script failed|unable to preload css/i;
export const isMissingFile = (error: unknown) => error instanceof Error && MISSING_FILE.test(error.message);

/** Sayfaya geçişten bu kadar sonrasına dek hata, geçişin kendi hatası sayılır. */
const JUST_OPENED_MS = 10_000;
const RELOAD_GAP_MS = 60_000;
const RELOADED = 'ik.sayfa.yenilendi';

/** Testler değiştirir. */
export const page = { reload: () => window.location.reload() };

/** Yenileme işe yaramadıysa döngüye girmez; depo kapalıysa kendiliğinden yenilemez. */
function reloadOnce(): boolean {
  try {
    if (navigator.onLine === false || Date.now() - Number(sessionStorage.getItem(RELOADED) ?? 0) < RELOAD_GAP_MS) return false;
    sessionStorage.setItem(RELOADED, String(Date.now()));
  } catch {
    return false;
  }
  page.reload();
  return true;
}

interface Props { children: ReactNode; /** Değişince hata unutulur ve sayfa yeniden çizilir. */ at: string; auto: boolean; head?: ReactNode }
interface State { error: unknown; failed: boolean; reloading: boolean }
const CLEAR: State = { error: null, failed: false, reloading: false };

class Boundary extends Component<Props, State> {
  override state = CLEAR;
  private openedAt = Date.now();

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error, failed: true };
  }

  override componentDidCatch(error: unknown) {
    if (this.props.auto && isMissingFile(error) && Date.now() - this.openedAt < JUST_OPENED_MS && reloadOnce()) this.setState({ reloading: true });
  }

  override componentDidUpdate(before: Props) {
    if (before.at === this.props.at) return;
    this.openedAt = Date.now();
    if (this.state.failed) this.setState(CLEAR);
  }

  override render() {
    const { error, failed, reloading } = this.state;
    if (!failed) return this.props.children;
    if (reloading) return null;
    const missing = isMissingFile(error);
    return (
      <>
      {this.props.head}
      <div role="alert">
        <EmptyState
          title={missing ? t('Sayfa açılamadı') : t('Bu sayfada bir sorun oluştu')}
          text={missing ? t('Yeni bir sürüm çıkmış ya da bağlantı kopmuş olabilir. Sayfayı yenileyin.') : t('Kaydettikleriniz duruyor. Sayfayı yenileyin; sürerse destek ekibine yazın.')}
          action={<Button variant="contained" sx={{ minHeight: 44 }} onClick={() => page.reload()}>{t('Sayfayı yenile')}</Button>}
        />
      </div>
      </>
    );
  }
}

/** `auto`: yeni açılan sayfanın dosyası inmediyse bir kez kendiliğinden yenile. Satış ekranı hiç kendiliğinden yenilenmez. `head`: hatanın üstünde duran satır (pencerede kapat düğmesi). */
export function PageBoundary({ children, auto = true, head }: { children: ReactNode; auto?: boolean; head?: ReactNode }) {
  const { key, pathname } = useLocation();
  return <Boundary at={key + pathname} auto={auto && !pathname.startsWith('/satis')} head={head}>{children}</Boundary>;
}
