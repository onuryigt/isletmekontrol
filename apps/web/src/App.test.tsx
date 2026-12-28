import { notifyManager } from '@tanstack/react-query';
import { expect, it } from 'vitest';

import './App';

it('kaydetme durumu bir sonraki tura kalmadan ekrana bildirilir', async () => {
  let told = false;
  notifyManager.schedule(() => { told = true; });
  await Promise.resolve();
  await Promise.resolve();
  expect(told).toBe(true);
});
