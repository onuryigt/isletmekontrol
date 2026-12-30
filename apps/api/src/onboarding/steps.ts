/**
 * İlk kurulum sihirbazının adımları (saf mantık).
 *
 * EMAIL adımı kişiden okunur (e-posta doğrulandı mı); diğerleri hesabın
 * kurulum kaydında tamamlandı ya da atlandı olarak tutulur. Atlanan adım
 * sonradan yapılabilir; sıradaki adım ilk "yapılmadı" adımdır, yoksa ilk
 * atlanan adımdır.
 *
 * Şube ve satış adımı yoktur (26. aşama): kayıtta işletme adıyla tek bir
 * şube açılır, ek şubeler Şubeler sayfasından eklenir; satış ve kasa
 * bağlantısı isteğe bağlı bir modüldür. Eski hesapların kaydında kalan
 * BRANCH ve SALES değerleri sayılmaz.
 */
import { t } from '../i18n/dictionary';
import { currentLanguage } from '../i18n/language';

export const SAVED_STEPS = ['BUSINESS', 'TEAM'] as const;
export type SavedStep = (typeof SAVED_STEPS)[number];
export type StepKey = 'EMAIL' | SavedStep;
export type StepStatus = 'DONE' | 'SKIPPED' | 'TODO';

export const STEP_TITLES: Record<StepKey, string> = {
  EMAIL: 'E-posta adresinizi doğrulayın',
  BUSINESS: 'İşletme bilgileri',
  TEAM: 'Ekibinizi davet edin',
};

export function isSavedStep(v: string): v is SavedStep {
  return (SAVED_STEPS as readonly string[]).includes(v);
}

export interface ProgressInput {
  emailVerified: boolean;
  completed: string[];
  skipped: string[];
  dismissed: boolean;
}

export function progress(p: ProgressInput) {
  const statusOf = (k: SavedStep): StepStatus => (p.completed.includes(k) ? 'DONE' : p.skipped.includes(k) ? 'SKIPPED' : 'TODO');
  const steps: { key: StepKey; title: string; status: StepStatus }[] = [
    { key: 'EMAIL', title: t(currentLanguage(), STEP_TITLES.EMAIL), status: p.emailVerified ? 'DONE' : 'TODO' },
    ...SAVED_STEPS.map((k) => ({ key: k, title: t(currentLanguage(), STEP_TITLES[k]), status: statusOf(k) })),
  ];
  const saved = steps.filter((s) => s.key !== 'EMAIL');
  const next = saved.find((s) => s.status === 'TODO') ?? saved.find((s) => s.status === 'SKIPPED') ?? null;
  const doneCount = steps.filter((s) => s.status === 'DONE').length;
  const touched = saved.some((s) => s.status !== 'TODO');
  return {
    steps,
    /** Sihirbazın açılacağı adım (kaldığı yerden devam). E-posta adımı ayrı gösterilir. */
    nextStep: next?.key ?? null,
    doneCount,
    total: steps.length,
    /** Bütün adımlar ya yapıldı ya atlandı (e-posta doğrulaması hariç). */
    finished: saved.every((s) => s.status !== 'TODO'),
    /** Her şey yapıldı (atlanan yok, e-posta doğrulandı). */
    complete: steps.every((s) => s.status === 'DONE'),
    /** Hiçbir adıma dokunulmadıysa sihirbaz girişte kendiliğinden açılır. */
    autoOpen: !touched && !p.dismissed,
  };
}

/** Bir adımı tamamlandı işaretler (atlananlardan çıkarır). */
export function markDone(state: { completed: string[]; skipped: string[] }, step: SavedStep) {
  return {
    completed: state.completed.includes(step) ? state.completed : [...state.completed, step],
    skipped: state.skipped.filter((s) => s !== step),
  };
}

/** Bir adımı atlar; tamamlanmış adım atlanmaz. */
export function markSkipped(state: { completed: string[]; skipped: string[] }, step: SavedStep) {
  if (state.completed.includes(step)) return { completed: state.completed, skipped: state.skipped };
  return { completed: state.completed, skipped: state.skipped.includes(step) ? state.skipped : [...state.skipped, step] };
}
