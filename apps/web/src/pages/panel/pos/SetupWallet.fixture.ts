import type { SetupWallet } from './SetupWallet';
import { tx } from '../../../i18n';

export const wallet: SetupWallet = {
  balance: 42, low: false, period: '2026-12', reserved: 3, enabled: true,
  memberRemaining: 20, reason: null, models: [
    { id: 'gpt-4.1-mini', label: tx('GPT-4.1 mini'), feature: 'guide', credits: 1 },
    { id: 'gpt-4.1', label: 'GPT-4.1', feature: 'guide', credits: 5 },
    { id: 'gpt-4.1-mini', label: tx('GPT-4.1 mini'), feature: 'extract', credits: 2 },
    { id: 'gpt-4.1', label: 'GPT-4.1', feature: 'extract', credits: 7 },
    { id: 'gpt-image-1.5:low', label: tx('GPT Image 1.5 · Ekonomik'), feature: 'style', credits: 10 },
    { id: 'gpt-image-1.5:high', label: tx('GPT Image 1.5 · Yüksek'), feature: 'style', credits: 20 },
  ],
};
