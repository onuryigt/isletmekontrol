import { Prisma } from '@prisma/client';

import { runWithRequestLanguage } from '../i18n/language';
import { StockBranchLevelsService } from './stock-branch-levels.service';
import { StockRecipesService } from './stock-recipes.service';

describe('stok uyarılarında çok kelimeli adlar', () => {
  it.each(['tr', 'en', 'fr', 'es', 'de', 'ar', 'ru'])('%s ürün, şube, seçenek ve sıra numarasını korur', async (lang) => {
    const db = { run: async () => ({ critical: false, product: { name: 'Türk Kahvesi' }, branch: { name: 'İzmir Merkez' } }) };
    const levels = new StockBranchLevelsService(db as never, null as never, null as never);
    const recipe = Object.create(StockRecipesService.prototype) as StockRecipesService;
    const empty = { findMany: async () => [] };
    await runWithRequestLanguage({ headers: { 'accept-language': lang } }, undefined, async () => {
      const transfer = levels.criticalTransfer({ has: () => true } as never, {} as never);
      const lines = recipe['prepareLines']({ stockUnit: empty, stockProduct: empty } as never, 'a', [{ productId: 'p' } as never], 'Büyük Boy / Soya Sütü', new Map(), () => ({ wastePercent: new Prisma.Decimal(0), wasteQuantity: new Prisma.Decimal(0) }));
      const tr = 'Türk Kahvesi İzmir Merkez şubesinde kritik seviyede değil.';
      const trLine = 'Büyük Boy / Soya Sütü 1. satır: ürün bulunamadı.';
      await expect(transfer).rejects.toThrow(lang === 'tr' ? tr : /(?=.*Türk Kahvesi)(?=.*İzmir Merkez)/);
      await expect(lines).rejects.toThrow(lang === 'tr' ? trLine : /(?=.*Büyük Boy \/ Soya Sütü)(?=.*1)/);
      if (lang !== 'tr') {
        await expect(transfer).rejects.not.toThrow(tr);
        await expect(lines).rejects.not.toThrow(trLine);
      }
    });
  });
});
