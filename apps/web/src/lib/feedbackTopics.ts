/** Misafirin ve üyenin yazdıklarında aranan konular (sunucu `pos/qr/feedback-topics.ts`). Ad yargı bildirmez: yorumda övgü de olabilir. */
import { tx } from '../i18n';

export type FeedbackTopic = 'WAIT' | 'COLD' | 'TASTE' | 'PRICE' | 'PORTION' | 'CLEAN' | 'STAFF' | 'WRONG' | 'NOISE';
export interface FeedbackTopicCounts { comments: number; topics: { key: FeedbackTopic; count: number }[] }

export const FEEDBACK_TOPIC_LABEL: Record<FeedbackTopic, string> = {
  WAIT: tx('Bekleme süresi'), COLD: tx('Yemeğin sıcaklığı'), TASTE: tx('Yemeğin tadı'), PRICE: tx('Fiyatlar hakkında'), PORTION: tx('Porsiyonun büyüklüğü'),
  CLEAN: tx('Temizlik ve hijyen'), STAFF: tx('Garson ve hizmet'), WRONG: tx('Yanlış ya da eksik ürün'), NOISE: tx('Gürültü ve müzik'),
};
