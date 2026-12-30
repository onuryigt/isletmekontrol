import { ASSISTANT_CHANGES } from './assistant-changes';
import { GRANTABLE_WRITE_TOOLS } from './write-tools';

describe('dış asistan bağlantısının yenilikleri', () => {
  it('her yazma aracı tam bir kez duyurulur; yeni araç eklenince buraya da yazılır', () => {
    expect(ASSISTANT_CHANGES.flatMap((c) => c.tools ?? []).sort()).toEqual([...GRANTABLE_WRITE_TOOLS].sort());
  });

  it('en yenisi üsttedir, anahtarlar tektir', () => {
    const days = ASSISTANT_CHANGES.map((c) => c.at);
    expect(days).toEqual([...days].sort().reverse());
    expect(new Set(ASSISTANT_CHANGES.map((c) => c.key)).size).toBe(ASSISTANT_CHANGES.length);
  });
});
