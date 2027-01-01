/**
 * Uzun pencerede hata uyarısı kaydırılan alanın dışında kalabiliyordu: "Kaydet" hiçbir şey yapmıyor gibi görünürdü.
 * Pencerede yeni çıkan ya da düğmeye yeniden basılınca süren hata görünür yere kaydırılır.
 */
import { useEffect } from 'react';

const BOX = '.MuiDialog-root, .MuiDrawer-root';
const ERROR = '.MuiAlert-colorError';

function show(alert: Element) {
  const area = alert.closest('.MuiDialogContent-root') ?? alert.closest('.MuiPaper-root.MuiDialog-paper, .MuiDrawer-paper');
  const a = alert.getBoundingClientRect();
  const b = area?.getBoundingClientRect();
  if (!b || (a.top >= b.top && a.bottom <= b.bottom)) return;
  alert.scrollIntoView?.({ block: 'nearest' });
}

export function useDialogErrorsInView() {
  useEffect(() => {
    const seen = new MutationObserver((changes) => {
      for (const c of changes) {
        for (const n of c.addedNodes) {
          if (!(n instanceof Element) || !n.closest(BOX)) continue;
          const alert = n.matches(ERROR) ? n : n.querySelector(ERROR);
          if (alert) return show(alert);
        }
      }
    });
    seen.observe(document.body, { childList: true, subtree: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Aynı hata ikinci kez çıkınca sayfa değişmez; düğmeye basılması yeter.
    const again = (e: MouseEvent) => {
      const box = e.target instanceof Element && e.target.closest('.MuiDialogActions-root button') ? e.target.closest(BOX) : null;
      if (!box) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        const alert = box.isConnected && box.querySelector(ERROR);
        if (alert) show(alert);
      }, 100);
    };
    document.addEventListener('click', again);
    return () => {
      seen.disconnect();
      clearTimeout(timer);
      document.removeEventListener('click', again);
    };
  }, []);
}
