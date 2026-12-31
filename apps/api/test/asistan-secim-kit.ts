import type { HttpRequest, HttpResponse, HttpTransport } from '../src/ai/own-key/providers';
import { CHOICE_PROMPT } from '../src/ai/report-choice';

/** Claude biçiminde rapor seçimi yanıtı. */
export const choiceReply = (raporlar: unknown[] = [], input = 0, output = 0): HttpResponse => ({
  status: 200,
  json: { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ raporlar }) }], usage: { input_tokens: input, output_tokens: output } },
});

/** Serbest sorudaki rapor seçme isteğini ayrı yanıtlar; asıl istekleri sayan testler yalnız yanıt isteğini görür. */
export const withChoice = (answer: HttpTransport, choice: (r: HttpRequest) => HttpResponse = () => choiceReply()): HttpTransport =>
  async (r) => ((r.body as { system?: unknown } | undefined)?.system === CHOICE_PROMPT ? choice(r) : answer(r));
