// pos-boy-carpani.e2e-spec.ts içine, "menü bileşeni de..." denemesinden sonra eklenir. Bugün ikisi de kırmızıdır.
it('set zayisi bileşenin reçetesini düşer', async () => {
  let t = await open();
  t = (await k.kit.cmd(k.M(), t, { type: 'ADD_ITEM', menuItemId: menu, components: [{ slotId: slot, menuItemId: k.items.kebap, options: [{ optionId: bucuk }] }] })).ticket;
  t = await save(await add(t, [tek]));
  t = (await k.kit.cmd(k.M(), t, { type: 'WASTE_LINE', lineId: t.lines[0].id, reason: 'Kırılma ya da dökülme' })).ticket;
  await pay(t);
  expect({ satis: await moves(t.id), zayi: await moves(t.id, 'SALE_WASTE') }).toEqual({ satis: { et: -2, ekmek: -1 }, zayi: { et: -3, ekmek: -1.5 } });
});
it('zayide ek seçeneğin reçetesi de düşer', async () => {
  const g = (await post('/pos/option-groups', { name: 'Ek', minSelect: 0, maxSelect: 1, options: [{ name: 'Ekstra ekmek', priceDelta: 500 }] })).id;
  const o = (await group(g)).options[0].id;
  const adet = (await api().get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'adet').id;
  await api().put(`/pos/menu/items/${k.items.kebap}/option-groups`).send({ groupIds: [boy, g] }).expect(200);
  await api().put(`/pos/option-groups/${g}/options/${o}/recipe`).send({ lines: [{ productId: ekmek, quantity: 5, unitId: adet }] }).expect(200);
  const s1 = await pay(await add(await open(), [tek, o]));
  let t = await save(await add(await add(await open(), [tek, o]), [tek]));
  t = (await k.kit.cmd(k.M(), t, { type: 'WASTE_LINE', lineId: t.lines[0].id, reason: 'Kırılma ya da dökülme' })).ticket;
  await pay(t);
  expect({ satis: await moves(s1.id), zayi: await moves(t.id, 'SALE_WASTE') }).toEqual({ satis: { et: -2, ekmek: -6 }, zayi: { et: -2, ekmek: -6 } });
});
