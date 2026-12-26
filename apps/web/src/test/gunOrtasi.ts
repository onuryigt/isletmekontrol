/**
 * Saati bugünün öğlesinde tutar. "Bugün" ya da "bu hafta" dosya açılırken bir kez hesaplanan
 * testler gece yarısını geçen koşuda ekranın hesapladığı günden ayrılmasın diye içe aktarılır.
 * Yalnız Date sabitlenir; zamanlayıcılar gerçektir.
 */
import { afterAll, vi } from 'vitest';

const noon = new Date();
noon.setHours(12, 0, 0, 0);
vi.useFakeTimers({ toFake: ['Date'], now: noon });
afterAll(() => void vi.useRealTimers());
