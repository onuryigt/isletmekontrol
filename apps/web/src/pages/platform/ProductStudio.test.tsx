import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import { ProductStudio, type StudioWorkspace } from './ProductStudio';

const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), post: vi.fn() }));
vi.mock('./platformApi', () => ({ usePlatform: () => api }));
const path = '/platform/product-studio/QR';
const item = { key: 'QR', label: 'QR menü', kind: 'integration', category: 'Menü', description: 'Menü', version: '1.0',
  status: 'pilot', requires: ['POS'], monthlyKurus: null, open: true } as const;
const files = [{ name: 'product.json', content: '{"key":"QR"}' }, { name: 'acceptance.json', content: '{"branches":1}' }];
const base: StudioWorkspace = {
  key: 'QR', revision: 5, publishedRevision: 3, files, publishedFiles: files,
  lastRun: null, history: [], runs: [],
};
const run = { revision: 5, ok: true, stale: false, createdAt: '2026-12-18T12:00:00Z', actor: 'admin', durationMs: 42,
  lines: [{ file: 'acceptance.json', message: 'Fiyat geçerli.', code: 'PRICE', level: 'info' as const, durationMs: 12 }] };
const reason = 'Şube sayısı değişti.';
beforeEach(() => { vi.resetAllMocks(); });
const button = (name: string) => screen.getByRole('button', { name });
const edit = (field: string, value: string) => fireEvent.change(screen.getByLabelText(field), { target: { value } });

async function open(state = base) {
  const onClose = vi.fn(), onChange = vi.fn();
  api.get.mockResolvedValueOnce(state);
  render(<ProductStudio item={{...item, requires: ['POS']}} onClose={onClose} onChange={onChange} />);
  await screen.findByLabelText('product.json içeriği');
  expect(api.get).toHaveBeenCalledWith(path);
  return { onClose, onChange };
}
function confirm(name: string) {
  expect(button(name)).toBeDisabled();
  edit('İşlem gerekçesi', reason);
  fireEvent.click(button(name));
}

it('test dosyası ekler, dosya değiştirirken yazılanları korur ve tek sürüm olarak kaydeder', async () => {
  const { onChange } = await open();
  fireEvent.click(button('Yeni dosya'));
  edit('Dosya adı', '../app.env');
  expect(button('Dosyayı ekle')).toBeDisabled();
  edit('Dosya adı', 'grup.test.json');
  fireEvent.click(button('Dosyayı ekle'));
  const draft = '{"branches":30,"period":"MONTHLY"}';
  edit('grup.test.json içeriği', draft);
  await waitFor(() => expect(button('Testi çalıştır')).toBeDisabled());
  fireEvent.click(button('acceptance.json'));
  edit('acceptance.json içeriği', '{"branches":9}');
  fireEvent.click(screen.getByRole('button', { name: /^grup.test.json/ }));
  expect(screen.getByLabelText('grup.test.json içeriği')).toHaveValue(draft);
  const next = [files[0], {name:'acceptance.json', content:'{"branches":9}'}, { name:'grup.test.json', content:draft }];
  api.put.mockResolvedValueOnce({ ...base, files:next, revision:6 });
  fireEvent.keyDown(screen.getByLabelText('grup.test.json içeriği'), { key:'s', ctrlKey:true });
  confirm('Kaydı onayla');
  await screen.findByText(/Taslak kaydedildi/);
  expect(api.put).toHaveBeenCalledWith(path, { revision:5, files:next, reason });
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(api.post).not.toHaveBeenCalled();
});

it('409 durumunda otomatik üzerine yazmaz ve yerel metni onay verilene kadar korur', async () => {
  const { onClose } = await open();
  api.put.mockRejectedValueOnce(new ApiError(409,'Sürüm değişti.'));
  edit('product.json içeriği','{"key":"taslak"}');
  fireEvent.click(button('Taslağı kaydet'));
  confirm('Kaydı onayla');
  await screen.findByText(/Taslak korunuyor/);
  expect(button('Taslağı kaydet')).toBeDisabled();
  expect(button('Testi çalıştır')).toBeDisabled();
  fireEvent.click(button('Markete dön'));
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(button('Vazgeç'));
  expect(screen.getByLabelText('product.json içeriği')).toHaveValue('{"key":"taslak"}');
  api.get.mockResolvedValueOnce({ ...base, revision:6 });
  fireEvent.click(button('Sunucu sürümünü aç'));
  fireEvent.click(button('Değişiklikleri bırak'));
  await screen.findByText('Dosya sürümü · 6');
  expect(screen.getByLabelText('product.json içeriği')).toHaveValue(files[0].content);
  expect(api.put).toHaveBeenCalledTimes(1);
});

it('eski sonuçla onaylamaz, yeni testten dosyaya geçer ve gerekçeli onayı yalnız bir kez gönderir', async () => {
  const old = { ...run, stale:true };
  await open({ ...base, lastRun:old, runs:[old] });
  expect(button('Sürümü onayla')).toBeDisabled();
  const passed = { ...base, lastRun:run, runs:[run] };
  api.post.mockResolvedValueOnce(passed).mockResolvedValueOnce({ ...passed, publishedRevision:5 });
  fireEvent.click(button('Testi çalıştır'));
  await waitFor(() => expect(button('Sürümü onayla')).toBeEnabled());
  expect(api.post).toHaveBeenCalledWith(path + '/test',{ revision:5 });
  const log = within(screen.getByRole('region',{ name:'Test çıktısı' }));
  fireEvent.click(log.getByRole('button',{ name:'acceptance.json dosyasını aç' }));
  expect(screen.getByLabelText('acceptance.json içeriği')).toHaveValue(files[1].content);
  fireEvent.click(button('Sürümü onayla'));
  confirm('Onayı tamamla');
  await screen.findByText(/Dosya sürümü onaylandı/);
  expect(api.post).toHaveBeenLastCalledWith(path + '/publish',{ revision:5, reason });
  expect(api.post).toHaveBeenCalledTimes(2);
  expect(button('Sürümü onayla')).toBeDisabled();
});

it('geçmişten geri alma yeni taslağa yapılır, otomatik test veya onay göndermez', async () => {
  await open({ ...base, history:[{ action:'save', revision:2, createdAt:run.createdAt, actor:'admin', reason }] });
  api.post.mockResolvedValueOnce({ ...base, revision:6 });
  fireEvent.click(screen.getByRole('tab', { name:'İşlem geçmişi' }));
  fireEvent.click(button('Taslağa geri al'));
  confirm('Geri yükle');
  await screen.findByText(/Dosyalar yeni bir taslağa/);
  expect(api.post).toHaveBeenCalledWith(path + '/restore',{ revision:5, sourceRevision:2, reason });
  expect(api.post).toHaveBeenCalledTimes(1);
  expect(button('Sürümü onayla')).toBeDisabled();
});

it('eksik zorunlu dosya için taslak oluşturur ve metin belgesini silmeden geri alır', async () => {
  await open({ ...base, files: [files[0], { name:'destek.md', content:'Kayıtlı metin' }] });
  fireEvent.click(button('destek.md'));
  fireEvent.click(button('Seçili dosyayı çıkar'));
  fireEvent.click(button('Dosyayı çıkar'));
  fireEvent.click(button('destek.md silme işlemini geri al'));
  expect(screen.getByLabelText('destek.md içeriği')).toHaveValue('Kayıtlı metin');
  expect(button('Taslağı kaydet')).toBeDisabled();
  fireEvent.click(button('Yeni dosya'));
  fireEvent.click(button('acceptance.json'));
  fireEvent.click(button('Dosyayı ekle'));
  expect(screen.getByLabelText('acceptance.json içeriği')).toHaveValue(JSON.stringify({ branches:1, period:'MONTHLY' }, null, 2));
  expect(api.put).not.toHaveBeenCalled();
});
