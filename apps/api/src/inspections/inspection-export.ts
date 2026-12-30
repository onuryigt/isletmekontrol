import type { Tx } from '../db/prisma.service';

/**
 * Hesap verisi dışa aktarımına (gizlilik) giren operasyon denetimi
 * kayıtları (44. aşama). Fotoğrafların dosyaları değil, kayıtları (tür,
 * boyut, yükleyen) yer alır.
 */
export async function inspectionExport(tx: Tx) {
  const inspections = await tx.inspection.findMany({ orderBy: [{ plannedDay: 'asc' }, { createdAt: 'asc' }] });
  const answers = await tx.inspectionAnswer.findMany({ orderBy: [{ inspectionId: 'asc' }, { sortOrder: 'asc' }] });
  const photos = await tx.inspectionPhoto.findMany({ omit: { storageKey: true }, orderBy: { createdAt: 'asc' } });
  const photosByAnswer = new Map<string, typeof photos>();
  for (const p of photos) photosByAnswer.set(p.answerId, [...(photosByAnswer.get(p.answerId) ?? []), p]);
  const appeals = await tx.inspectionAppeal.findMany({ orderBy: { createdAt: 'asc' } });
  const responses = new Map((await tx.inspectionResponse.findMany({ orderBy: { createdAt: 'asc' } })).map((r) => [r.answerId, r]));
  const signatures = await tx.inspectionSignature.findMany({ orderBy: { signedAt: 'asc' } });
  const answersByInspection = new Map<string, unknown[]>();
  for (const a of answers) answersByInspection.set(a.inspectionId, [...(answersByInspection.get(a.inspectionId) ?? []), { ...a, photos: photosByAnswer.get(a.id) ?? [], response: responses.get(a.id) ?? null }]);
  return {
    sections: await tx.inspectionSection.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
    questions: await tx.inspectionQuestion.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
    forms: await tx.inspectionForm.findMany({ orderBy: { createdAt: 'asc' } }),
    schedules: await tx.inspectionSchedule.findMany({ orderBy: { createdAt: 'asc' } }),
    inspections: inspections.map((i) => ({ ...i, answers: answersByInspection.get(i.id) ?? [], appeals: appeals.filter((a) => a.inspectionId === i.id), signatures: signatures.filter((s) => s.inspectionId === i.id) })),
  };
}
