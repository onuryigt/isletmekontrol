import { describe, expect, it } from 'vitest';

import { parseKurus } from './ChannelSettlementsDialog';
import { historyText } from './RoyaltyRatesDialog';

describe('hakediş tutarı', () => {
  it('Türkçe yazımı kuruşa çevirir', () => {
    expect(parseKurus('1.250,50')).toBe(125050);
    expect(parseKurus('80')).toBe(8000);
    expect(parseKurus('')).toBeNull();
    expect(parseKurus('on lira')).toBe('invalid');
  });
});

describe('royalty geçmişi', () => {
  it('tek tarihsiz oran için not yok; tarihli değişim okunur', () => {
    expect(historyText({ history: [{ percent: 5, validFrom: null }] } as never)).toBeNull();
    const t = historyText({ history: [{ percent: 5, validFrom: null }, { percent: 10, validFrom: '2026-03-01' }] } as never);
    expect(t).toContain('bütün dönemler');
    expect(t).toContain('→');
  });
});
