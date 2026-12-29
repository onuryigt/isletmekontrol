/** Sesle yazma: durdurana kadar dinler; hata olunca ne yapılacağını söyler. */
import { useEffect, useRef, useState } from 'react';

import { currentLocale, tx } from '../../i18n';
import { speechRecognitionCtor } from '../../lib/ai';

interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  start(): void;
  stop(): void;
  abort?(): void;
}

const MESSAGES: Record<string, string> = {
  'not-allowed': tx('Mikrofon izni verilmedi. Tarayıcının adres çubuğundaki izinlerden mikrofonu açıp yeniden deneyin.'),
  'service-not-allowed': tx('Tarayıcınız sesle yazmaya izin vermiyor. Sorunuzu yazarak sorabilirsiniz.'),
  'audio-capture': tx('Mikrofon bulunamadı. Mikrofonun takılı ve açık olduğunu denetleyin.'),
  network: tx('Sesle yazma için internet bağlantısı gerekiyor. Bağlantıyı denetleyip yeniden deneyin.'),
  'language-not-supported': tx('Tarayıcınız bu dilde sesle yazmayı desteklemiyor.'),
  'no-speech': tx('Ses duyulmadı. Mikrofona yaklaşıp yeniden deneyin.'),
};
const OTHER = tx('Sesle yazma durdu. Yeniden deneyin ya da sorunuzu yazın.');

/** Ses tanıma dili: panelin etkin dili (Arapçada bölge etiketi gerekir). */
const speechLocale = () => (currentLocale() === 'ar' ? 'ar-SA' : currentLocale());

export function useDictation(onText: (said: string) => void) {
  const Speech = speechRecognitionCtor();
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);
  const active = useRef<Recognition | null>(null);
  const deliver = useRef(onText);
  deliver.current = onText;

  const finish = (rec: Recognition) => {
    if (active.current !== rec) return;
    active.current = null;
    setListening(false);
    setInterim('');
  };
  const start = () => {
    if (!Speech || active.current) return;
    const rec = new Speech() as Recognition;
    rec.lang = speechLocale();
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      if (active.current !== rec) return;
      let pending = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const said = e.results[i]![0]?.transcript ?? '';
        if (e.results[i]!.isFinal) deliver.current(said.trim());
        else pending += said;
      }
      setInterim(pending.trim());
    };
    rec.onerror = (e) => {
      // Kişinin kendi durdurması hata değildir.
      if (active.current === rec && e.error !== 'aborted') setError(MESSAGES[e.error] ?? OTHER);
    };
    rec.onend = () => finish(rec);
    active.current = rec;
    setError(null);
    setListening(true);
    try {
      rec.start();
    } catch {
      setError(OTHER);
      finish(rec);
    }
  };
  const stop = () => active.current?.stop();
  /** Sohbet kapanınca ya da soru gidince gelen sözler başka soruya yazılmaz. */
  const cancel = () => {
    const rec = active.current;
    if (!rec) return;
    finish(rec);
    rec.abort?.();
  };
  useEffect(() => () => { const rec = active.current; active.current = null; rec?.abort?.(); }, []);
  return { supported: !!Speech, listening, interim, error, start, stop, cancel, clearError: () => setError(null) };
}
