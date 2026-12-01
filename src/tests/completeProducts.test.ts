import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/db/database';
import { SEG_MERCADO } from '@/db/defaults';
import { applyBarcodeData, mergeProducts, saveProduct } from '@/repositories/catalog';
import { savePlace } from '@/repositories/places';
import { savePrice } from '@/repositories/prices';
import { addListItem, createList } from '@/repositories/lists';
import { saveReview } from '@/repositories/reviews';
import { savePurchase } from '@/repositories/purchases';
import { draftFromReceipt, importReceipt } from '@/repositories/receipts';
import { barcodeName } from '@/app/barcodeData';
import type { Receipt } from '@/services/nfce';
import { resetDb } from './db-helpers';

const IMG = 'data:image/webp;base64,AAAA';

describe('completar produtos pelo código de barras', () => {
  beforeEach(resetDb);

  it('grava código, foto e marca; troca nome e embalagem só quando pedido; recusa código de outro produto', async () => {
    const agua = await saveProduct({ name: 'Agua Mineral', unit: 'un', packageSize: 1 });
    const outra = await saveProduct({ name: 'Água Crystal', unit: 'L', packageSize: 1.5, barcode: '7894900530001' });
    await applyBarcodeData(agua, { barcode: '7891000100103', brand: 'Minalba', image: IMG, unit: 'L', packageSize: 5 });
    let p = (await db.products.get(agua))!;
    expect([p.barcode, p.image, p.name, p.unit, p.packageSize]).toEqual(['7891000100103', IMG, 'Agua Mineral', 'un', 1]);
    expect((await db.brands.get(p.brandId!))?.name).toBe('Minalba');
    await applyBarcodeData(agua, { barcode: '7891000100103' }, { name: 'Água Mineral sem Gás Minalba', unit: 'L', packageSize: 5 });
    p = (await db.products.get(agua))!;
    expect([p.name, p.nameKey, p.unit, p.packageSize]).toEqual(['Água Mineral sem Gás Minalba', 'agua mineral sem gas minalba', 'L', 5]);
    await expect(applyBarcodeData(agua, { barcode: '7894900530001' })).rejects.toThrow(/Água Crystal/);
    expect(outra).toBeTruthy();
  });

  it('junta dois cadastros: preços, compras, listas (somando), vínculos da nota e avaliação vão para o que fica', async () => {
    const store = await savePlace({ segmentId: SEG_MERCADO, name: 'Mercado', color: '#2563EB', active: true });
    const keep = await saveProduct({ name: 'Água Crystal 1,5 L', unit: 'L', packageSize: 1.5, barcode: '7894900530001' });
    const drop = await saveProduct({ name: 'Agua Mineral', unit: 'un', packageSize: 1, image: IMG });
    await savePrice({ productId: drop, storeId: store, price: 3, date: '2026-11-20T12:00:00Z' });
    await savePrice({ productId: keep, storeId: store, price: 3.2, date: '2026-11-21T12:00:00Z' });
    await savePurchase({ storeId: store, date: '2026-11-20T12:00:00Z', items: [{ productId: drop, quantity: 2, unitPrice: 3 }] });
    const list = await createList('Semana');
    await addListItem(list, keep, 1);
    await addListItem(list, drop, 2);
    await db.receiptLinks.add({ id: 'l1', placeId: store, key: 'c:678120', description: 'AGUA MINERAL', productId: drop, createdAt: '2026-11-20T12:00:00Z', updatedAt: '2026-11-20T12:00:00Z' });
    await saveReview({ targetType: 'product', targetId: drop, overall: 4, favorite: true, avoid: false });

    await mergeProducts(keep, drop);

    expect(await db.products.get(drop)).toBeUndefined();
    expect((await db.prices.where('productId').equals(keep).count())).toBe(3);
    expect((await db.purchaseItems.where('productId').equals(keep).count())).toBe(1);
    const items = await db.listItems.where('listId').equals(list).toArray();
    expect(items.map((i) => [i.productId, i.quantity])).toEqual([[keep, 3]]);
    expect((await db.receiptLinks.get('l1'))?.productId).toBe(keep);
    expect((await db.reviews.where('[targetType+targetId]').equals(['product', keep]).first())?.overall).toBe(4);
    expect((await db.products.get(keep))?.image).toBe(IMG);
  });

  it('nota: código lido cria o produto completo ou completa o já ligado', async () => {
    const ligado = await saveProduct({ name: 'Agua Mineral', unit: 'un', packageSize: 1, segmentId: SEG_MERCADO });
    const item = (description: string, code: string) => ({ description, code, quantity: 1, unit: 'UN', unitPrice: 3, total: 3 });
    const receipt: Receipt = {
      accessKey: '42261199999999000199650010000000031000000031',
      store: { name: 'Mercado Nota', cnpj: '99999999000399' },
      items: [item('AGUA MINERAL', '678120'), item('REFRIG COLA', '4000331')],
    };
    const draft = await draftFromReceipt(receipt);
    const decisions = draft.items.map((i) => i.decision);
    decisions[0] = { action: 'link', productId: ligado, enrich: { barcode: '7891000100103', brand: 'Minalba', unit: 'L', packageSize: 5, image: IMG } };
    decisions[1] = { action: 'new', name: 'Refrigerante Cola 2 L', unit: 'L', packageSize: 2, barcode: '7894900530001', brandName: 'Cola', image: IMG };
    await importReceipt({ receipt, newPlace: { name: 'Mercado Nota', segmentId: SEG_MERCADO, color: '#2563EB' }, date: '2026-11-30T12:00:00Z', decisions });
    const a = (await db.products.get(ligado))!;
    expect([a.barcode, a.image, a.unit, a.packageSize]).toEqual(['7891000100103', IMG, 'L', 5]);
    const r = (await db.products.where('barcode').equals('7894900530001').first())!;
    expect([r.name, r.image, r.packageSize]).toEqual(['Refrigerante Cola 2 L', IMG, 2]);
    const again = await draftFromReceipt({ ...receipt, accessKey: '42261199999999000199650010000000041000000041' });
    expect(again.items.map((i) => [i.matchedBy, i.decision.action === 'link' && i.decision.productId])).toEqual([
      ['link', ligado],
      ['link', r.id],
    ]);
  });

  it('nome da base pública ganha a marca quando ela não aparece', () => {
    expect(barcodeName({ name: 'Água Mineral sem Gás', brand: 'Minalba' })).toBe('Água Mineral sem Gás Minalba');
    expect(barcodeName({ name: 'Leite Piracanjuba Integral', brand: 'Piracanjuba' })).toBe('Leite Piracanjuba Integral');
  });
});
