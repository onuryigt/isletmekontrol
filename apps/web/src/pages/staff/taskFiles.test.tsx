import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Task, TaskFile } from '../../api/types';
import { ACCOUNT_ID, BRANCH_ID, reply, signedInRoutes, staffAccess, type Route } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const file = (over: Partial<TaskFile> = {}): TaskFile => ({ id: 'd1', name: 'Klima bakımı.pdf', mimeType: 'application/pdf', sizeBytes: 48213, createdAt: '2026-12-01T00:00:00Z', uploadedByName: 'Ali', canRemove: true, ...over });
const task = (over: Partial<Task> = {}): Task =>
  ({
    id: 'g1', branchId: BRANCH_ID, branchName: 'Kadıköy', assigneeId: null, assigneeName: null, title: 'Klima', description: null, checklist: [], dueAt: null,
    status: 'OPEN', completedAt: null, completedByName: null, canComplete: true, canManage: false, photoRequired: false, photos: [], recurrenceLabel: null, createdAt: '2026-12-01T00:00:00Z', ...over,
  }) as Task;
const mount = (t: Task, extra: Record<string, Route> = {}) =>
  renderApp('/m/gorevler', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(staffAccess()), 'GET /tasks': (req: { query: URLSearchParams }) => (req.query.get('status') === 'DONE' ? [] : [t]), ...extra } });

afterEach(() => vi.restoreAllMocks());

describe('görev dosyaları', () => {
  it('dosya eklenir; sunucunun reddi ekranda yazılır', async () => {
    const { api } = mount(task({ files: [] }), { 'POST /tasks/g1/files': reply(400, { statusCode: 400, code: 'FILE_UNSAFE', message: 'Bu PDF eklenemez.' }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Klima: fotoğraf ya da not ekle' }));
    expect(await screen.findByRole('button', { name: 'PDF ya da görsel ekle' })).toBeEnabled();
    fireEvent.change(screen.getByTestId('dosya-g1'), { target: { files: [new File(['%PDF-'], 'a.pdf', { type: 'application/pdf' })] } });
    await waitFor(() => expect(api.find('POST', '/tasks/g1/files')).toHaveLength(1));
    expect(await screen.findByText('Bu PDF eklenemez.')).toBeVisible();
  });

  it('10 MB üstü dosya gönderilmez', async () => {
    const { api } = mount(task({ files: [] }));
    await userEvent.click(await screen.findByRole('button', { name: 'Klima: fotoğraf ya da not ekle' }));
    await screen.findByRole('button', { name: 'PDF ya da görsel ekle' });
    const big = new File(['x'], 'b.pdf', { type: 'application/pdf' });
    Object.defineProperty(big, 'size', { value: 11 * 1024 * 1024 });
    fireEvent.change(screen.getByTestId('dosya-g1'), { target: { files: [big] } });
    expect(await screen.findByText(/^Dosya en çok 10/)).toBeVisible();
    expect(api.find('POST', '/tasks/g1/files')).toHaveLength(0);
  });

  it('istenmeyen ekler düğmenin ardındadır, zorunlu olan açık durur', async () => {
    mount(task({ files: [], completionNote: null, checklist: [{ id: 'a', text: 'Filtre', done: false }, { id: 'b', text: 'Gaz', done: false, photoRequired: true }] }));
    expect(await screen.findByRole('button', { name: 'Tamamladım' })).toBeDisabled();
    expect(screen.getAllByText('Fotoğraf')).toHaveLength(1);
    expect(screen.queryByLabelText('Klima açıklaması')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Klima: fotoğraf ya da not ekle' }));
    expect(screen.getByLabelText('Klima açıklaması')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Klima: fotoğraf ya da not ekle' })).not.toBeInTheDocument();
  });

  it('yalnız kaldırabileceği dosyada kaldırma çıkar ve onay ister; dolu görevde ekleme yok', async () => {
    const user = userEvent.setup();
    const files = [1, 2, 3, 4, 5].map((n) => file({ id: `d${n}`, name: `Belge ${n}.pdf`, canRemove: n === 1 }));
    const { api } = mount(task({ files }), { 'DELETE /tasks/g1/files/d1': task({ files: files.slice(1) }) });
    expect(await screen.findAllByRole('button', { name: /^Dosyayı aç/ })).toHaveLength(5);
    expect(screen.queryByRole('button', { name: 'PDF ya da görsel ekle' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Dosyayı kaldır/ })).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Dosyayı kaldır: Belge 1.pdf' }));
    expect(api.find('DELETE', '/tasks/g1/files/d1')).toHaveLength(0);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Kaldır' }));
    await waitFor(() => expect(api.find('DELETE', '/tasks/g1/files/d1')).toHaveLength(1));
  });

  it('dosya açılamazsa boş sekme kapanır ve neden yazılır', async () => {
    const tab = { close: vi.fn(), location: { replace: vi.fn() }, opener: null };
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    mount(task({ files: [file()] }), { 'GET /tasks/g1/files/d1': reply(404, { statusCode: 404, message: 'Dosya bulunamadı.' }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Dosyayı aç: Klima bakımı.pdf' }));
    expect(await screen.findByText('Dosya bulunamadı.')).toBeVisible();
    expect(tab.close).toHaveBeenCalled();
    expect(tab.location.replace).not.toHaveBeenCalled();
  });

  it('eski sunucuda dosya bölümü yoktur', async () => {
    mount(task());
    await userEvent.click(await screen.findByRole('button', { name: 'Klima: fotoğraf ya da not ekle' }));
    await screen.findByRole('button', { name: 'Fotoğraf ekle' });
    expect(screen.queryByRole('button', { name: 'PDF ya da görsel ekle' })).not.toBeInTheDocument();
  });
});

it('personel görev fotoğrafı açılamayınca adlandırılmış pencerede nedeni gösterir', async () => {
  mount(task({ photos: [{ id: 'p1', createdAt: '2026-12-01T00:00:00Z', uploadedByName: 'Ali', mine: false }] }), {
    'GET /tasks/g1/photos/p1': reply(404, { statusCode: 404, message: 'Görev fotoğrafı bulunamadı.' }),
  });
  await userEvent.click(await screen.findByRole('button', { name: /^Fotoğraf: Ali/ }));
  const dialog = within(await screen.findByRole('dialog'));
  expect(screen.getByRole('dialog')).toHaveAccessibleName('Fotoğraf');
  expect(await dialog.findByText('Görev fotoğrafı bulunamadı.')).toBeVisible();
  await userEvent.click(dialog.getByRole('button', { name: 'Kapat' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});
