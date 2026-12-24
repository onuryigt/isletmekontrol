import { dispatchTickMs } from './webhook-dispatcher';

describe('dispatchTickMs', () => {
  it.each([
    [{ NODE_ENV: 'production' }, 5000],
    [{ NODE_ENV: 'production', WEBHOOK_DISPATCH_TICK_MS: '' }, 5000],
    [{ NODE_ENV: 'production', WEBHOOK_DISPATCH_TICK_MS: '0' }, 0],
    [{ NODE_ENV: 'production', WEBHOOK_DISPATCH_TICK_MS: 'x' }, 0],
    [{ NODE_ENV: 'production', WEBHOOK_DISPATCH_TICK_MS: '20' }, 1000],
    [{ NODE_ENV: 'test' }, 0],
    [{ WEBHOOK_DISPATCH_TICK_MS: '3000' }, 3000],
  ])('%j → %d', (env, ms) => expect(dispatchTickMs(env as NodeJS.ProcessEnv)).toBe(ms));
});
