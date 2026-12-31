import { useEffect, useState } from 'react';
import { errorText } from '../../../components/common';
import { useSteadyText } from '../terminalLanguage';
import type { Client } from './types';

type Quote = { zonesActive: boolean; zone: { name: string } | null; minimum: number; fee: number };
type Result = { addressId: string; quote?: Quote; error?: string };
const money = (n: number) => Number.isSafeInteger(n) && n >= 0;

export function useDeliveryQuote(api: Client, addressId?: string) {
  const say = useSteadyText();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result>();
  useEffect(() => {
    setResult(undefined);
    if (!addressId) return;
    let live = true;
    api.post<Quote>('/quote', { addressId }).then(quote => {
      if (!live) return;
      if (!quote || !money(quote.minimum) || !money(quote.fee) ||
          !(quote.zonesActive === true ? typeof quote.zone?.name === 'string' && quote.zone.name.trim() :
            quote.zonesActive === false && quote.zone === null && quote.fee === 0)) {
        setResult({ addressId, error: say('Teslimat tutarı doğrulanamadı.', 'The delivery fee could not be verified.') });
      } else setResult({ addressId, quote });
    }, e => {
      if (live) setResult({ addressId, error: errorText(e) || say('Teslimat tutarı alınamadı.', 'The delivery fee could not be read.') });
    });
    return () => { live = false; };
  }, [api, addressId, attempt, say]);
  const current = result?.addressId === addressId ? result : undefined;
  return { quote: current?.quote, quoteError: current?.error, retryQuote: () => {
    setResult(undefined);
    setAttempt(n => n + 1);
  } };
}
