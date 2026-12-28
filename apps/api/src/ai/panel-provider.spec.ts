/** Müşterinin asistanda gördüğü modeller HQ'daki katalogdan gelir. Anahtarlar sahtedir, sağlayıcıya gidilmez. */
import { suggestedCredits } from '../platform/ai-prices';
import type { AssistantOffer } from '../platform/ai-settings.controller';
import { completionCredits } from './credits';
import type { HttpRequest } from './own-key/providers';
import { PanelAiProvider, panelProvider } from './panel-provider';

const OPENAI = 'sk-proj-SAHTEANAHTAR00000000001';
const CLAUDE = 'sk-ant-api03-SAHTEANAHTAR000002';
const LUNA: AssistantOffer = { provider: 'openai', id: 'gpt-6-luna', label: 'Hızlı', multiplier: 0.5 };
const ASTRA: AssistantOffer = { provider: 'openai', id: 'gpt-6.3-astra', label: 'En güçlü', multiplier: 4 };
const HAIKU: AssistantOffer = { provider: 'claude', id: 'claude-haiku-5-5', label: 'Claude', multiplier: 1 };

function kur(first: AssistantOffer[]) {
  const state = { offers: first, reads: 0, fail: false, now: 0 };
  const calls: HttpRequest[] = [];
  const keys = { reset: jest.fn(async () => undefined), read: async () => ({ managed: true, keys: { openai: { key: OPENAI, enabled: true }, claude: { key: CLAUDE, enabled: true } } }) };
  const p = new PanelAiProvider(async () => {
    state.reads++;
    if (state.fail) throw new Error('veritabanı yok');
    return state.offers;
  }, keys, () => state.now);
  p.transport = async (req) => {
    calls.push(req);
    return { status: 200, json: req.url.includes('anthropic')
      ? { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Tamam' }], usage: { input_tokens: 100, output_tokens: 100 } }
      : { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'Tamam' }] }], usage: { input_tokens: 100, output_tokens: 100 } } };
  };
  return { p, state, calls, keys };
}
const ask = (model: string) => ({ model, system: 's', messages: [{ role: 'user' as const, content: 'Ciro?' }] });

describe('HQ kataloğundan asistan sağlayıcısı', () => {
  it('yalnız AI_PANEL_CATALOG=on iken kurulur', async () => {
    const db = { run: jest.fn() };
    expect(await panelProvider(db as never, {})).toBeNull();
    expect(await panelProvider(db as never, { AI_PANEL_CATALOG: 'off' })).toBeNull();
    expect(db.run).not.toHaveBeenCalled();
  });

  it('HQ modeli açana kadar kapalıdır; açılınca müşteri listeden seçer', async () => {
    const { p, state, keys } = kur([]);
    await p.reload();
    expect(p.available).toBe(false);
    state.offers = [LUNA, ASTRA, HAIKU];
    await p.reload();
    expect(keys.reset).toHaveBeenCalledTimes(2);
    expect(p.available).toBe(true);
    expect(p.models().map((m) => [m.key, m.label, m.provider, m.creditMultiplier, m.recommended])).toEqual([
      ['gpt-6-luna', 'Hızlı', 'openai', 0.5, true], ['claude-haiku-5-5', 'Claude', 'claude', 1, false], ['gpt-6.3-astra', 'En güçlü', 'openai', 4, false],
    ]);
  });

  it('seçim yapmamış müşteri en ucuz modeli kullanır; eşitlikte HQ sırası kalır', async () => {
    const { p, state } = kur([ASTRA, LUNA]);
    await p.reload();
    expect(p.models().find((m) => m.recommended)!.key).toBe('gpt-6-luna');
    state.offers = [ASTRA, HAIKU, { ...HAIKU, id: 'claude-sonnet-5' }];
    await p.reload();
    expect(p.models().map((m) => m.key)).toEqual(['claude-haiku-5-5', 'claude-sonnet-5', 'gpt-6.3-astra']);
  });

  it('istek seçilen modele ve onun sağlayıcısının anahtarıyla gider; listede olmayan model gitmez', async () => {
    const { p, calls } = kur([ASTRA, HAIKU]);
    await p.reload();
    await p.complete(ask('gpt-6.3-astra'));
    await p.complete(ask('claude-haiku-5-5'));
    expect(calls[0]).toMatchObject({ url: 'https://api.openai.com/v1/responses', headers: { Authorization: 'Bearer ' + OPENAI }, body: { model: 'gpt-6.3-astra' } });
    expect(calls[1]).toMatchObject({ url: 'https://api.anthropic.com/v1/messages', headers: { 'x-api-key': CLAUDE }, body: { model: 'claude-haiku-5-5' } });
    await expect(p.complete(ask('gpt-6-luna'))).rejects.toMatchObject({ response: { code: 'AI_PROVIDER_MODEL_NOT_FOUND' } });
    expect(calls).toHaveLength(2);
  });

  it('okuma hatasında son liste kalır, süre dolunca arkada yenilenir', async () => {
    const { p, state } = kur([LUNA]);
    await p.reload();
    state.fail = true;
    state.now = 31_000;
    expect(p.models()).toHaveLength(1);
    await new Promise(setImmediate);
    expect(state.reads).toBe(2);
    state.fail = false;
    state.offers = [LUNA, ASTRA];
    expect(p.models()).toHaveLength(1); // aynı süre içinde yeniden okunmaz
    state.now = 62_000;
    p.models();
    await new Promise(setImmediate);
    expect(p.models()).toHaveLength(2);
  });
});

describe('önerilen kredi model fiyatını izler', () => {
  it('pahalı model ucuzdan daha çok düşer, bilinmeyen modelde öneri yoktur', () => {
    expect(suggestedCredits('gpt-4.1-mini')).toEqual({ guide: 1, extract: 4, assistant: 0.5 });
    expect(suggestedCredits('gpt-6-luna')).toEqual({ guide: 1, extract: 1, assistant: 0.5 });
    expect(suggestedCredits('gpt-6.2-sol')).toEqual({ guide: 6, extract: 25, assistant: 1 });
    expect(suggestedCredits('gpt-6.3-astra')).toEqual({ guide: 25, extract: 100, assistant: 4 });
    expect(suggestedCredits('gpt-4o-2024-08-06')).toEqual(suggestedCredits('gpt-4o'));
    expect(suggestedCredits('gpt-9-yeni')).toBeNull();
    expect(suggestedCredits('constructor')).toBeNull();
    const cost = (id: string) => completionCredits(4000, 1000, suggestedCredits(id)!.assistant);
    expect([cost('gpt-6-luna'), cost('gpt-6.2-sol'), cost('gpt-6.3-astra')]).toEqual([9, 18, 72]);
  });
});
