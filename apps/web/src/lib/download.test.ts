import { afterEach, expect, it, vi } from 'vitest';
import { saveBlob } from './download';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('geçici bağlantıyı onu oluşturan ortamda, indirme başladıktan bir saniye sonra bırakır', () => {
  vi.useFakeTimers();
  const release = vi.fn();
  const other = vi.fn();
  const original = URL;
  vi.stubGlobal('URL', class extends original {
    static createObjectURL = () => 'blob:rapor';
    static revokeObjectURL = release;
  });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  saveBlob(new Blob(['rapor']), 'gun.pdf');
  expect(click).toHaveBeenCalledOnce();
  expect(document.querySelector('a[download="gun.pdf"]')).toBeNull();
  vi.stubGlobal('URL', class extends original { static revokeObjectURL = other; });
  vi.advanceTimersByTime(999);
  expect(release).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(release).toHaveBeenCalledExactlyOnceWith('blob:rapor');
  expect(other).not.toHaveBeenCalled();
});

it('tarayıcı indirmeyi reddederse bağlantıyı temizler ve hatayı çağırana iletir', () => {
  vi.useFakeTimers();
  const release = vi.fn();
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = () => 'blob:ret';
    static revokeObjectURL = release;
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => { throw new Error('İndirme engellendi'); });
  expect(() => saveBlob(new Blob(['rapor']), 'ret.pdf')).toThrow('İndirme engellendi');
  expect(document.querySelector('a[download="ret.pdf"]')).toBeNull();
  vi.advanceTimersByTime(1000);
  expect(release).toHaveBeenCalledExactlyOnceWith('blob:ret');
});
