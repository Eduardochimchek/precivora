import { db } from '@/db/database';
import type { Brand, Category, ID, Product, Unit } from '@/types';
import { newId } from '@/utils/id';
import { nowISO } from '@/utils/date';
import { cleanText, searchKey } from '@/utils/text';
import { brandSchema, categorySchema, productSchema } from '@/services/schemas';
import { validate, ValidationError } from './errors';
import { logActivity } from './activity';

export interface ProductInput {
  name: string;
  segmentId?: ID;
  brandName?: string;
  brandId?: ID;
  categoryId?: ID;
  subcategory?: string;
  barcode?: string;
  unit: Unit;
  packageSize: number;
  image?: string;
  description?: string;
  notes?: string;
}

/** Encontra a marca pelo nome (sem diferenciar acentos/maiúsculas) ou cria uma nova. */
export async function ensureBrand(name: string): Promise<ID | undefined> {
  const clean = cleanText(name, 80);
  if (!clean) return undefined;
  const key = searchKey(clean);
  const existing = await db.brands.where('nameKey').equals(key).first();
  if (existing) return existing.id;
  const now = nowISO();
  const brand: Brand = validate(brandSchema, { id: newId(), name: clean, nameKey: key, createdAt: now, updatedAt: now });
  await db.brands.add(brand);
  return brand.id;
}

export async function renameBrand(id: ID, name: string): Promise<void> {
  const clean = cleanText(name, 80);
  if (!clean) throw new ValidationError('Informe o nome da marca');
  const key = searchKey(clean);
  const dup = await db.brands.where('nameKey').equals(key).first();
  if (dup && dup.id !== id) throw new ValidationError('Já existe uma marca com esse nome');
  await db.brands.update(id, { name: clean, nameKey: key, updatedAt: nowISO() });
}

export async function deleteBrand(id: ID): Promise<void> {
  await db.transaction('rw', [db.brands, db.products, db.reviews], async () => {
    await db.products.where('brandId').equals(id).modify({ brandId: undefined });
    await db.reviews.where('[targetType+targetId]').equals(['brand', id]).delete();
    await db.brands.delete(id);
  });
}

export async function saveCategory(input: { id?: ID; name: string; color: string; segmentId?: ID }): Promise<ID> {
  const now = nowISO();
  const name = cleanText(input.name, 60);
  if (!name) throw new ValidationError('Informe o nome da categoria');
  if (input.id) {
    await db.categories.update(input.id, { name, color: input.color, segmentId: input.segmentId || undefined, updatedAt: now });
    return input.id;
  }
  const c: Category = validate(categorySchema, { id: newId(), name, color: input.color, segmentId: input.segmentId || undefined, createdAt: now, updatedAt: now });
  await db.categories.add(c);
  return c.id;
}

export async function deleteCategory(id: ID): Promise<void> {
  await db.transaction('rw', [db.categories, db.products, db.categoryBudgets], async () => {
    await db.products.where('categoryId').equals(id).modify({ categoryId: undefined });
    await db.categoryBudgets.where('categoryId').equals(id).delete();
    await db.categories.delete(id);
  });
}

export async function saveProduct(input: ProductInput, id?: ID): Promise<ID> {
  const name = cleanText(input.name, 120);
  if (!name) throw new ValidationError('Informe o nome do produto');
  if (!(input.packageSize > 0)) throw new ValidationError('Informe a quantidade da embalagem');
  const barcode = cleanText(input.barcode, 14)?.replace(/\D/g, '') || undefined;
  if (barcode) {
    const dup = await db.products.where('barcode').equals(barcode).first();
    if (dup && dup.id !== id) throw new ValidationError(`Código de barras já usado em "${dup.name}"`);
  }
  const brandId = input.brandId ?? (input.brandName ? await ensureBrand(input.brandName) : undefined);
  const now = nowISO();
  const prev = id ? await db.products.get(id) : undefined;
  const product: Product = validate(productSchema, {
    id: id ?? newId(),
    name,
    nameKey: searchKey(name),
    segmentId: input.segmentId || undefined,
    brandId,
    categoryId: input.categoryId || undefined,
    subcategory: cleanText(input.subcategory, 60),
    barcode,
    unit: input.unit,
    packageSize: input.packageSize,
    image: input.image,
    description: cleanText(input.description, 1000),
    notes: cleanText(input.notes, 1000),
    archived: prev?.archived ?? false,
    createdAt: prev?.createdAt ?? now,
    updatedAt: now,
  });
  await db.products.put(product);
  if (!id) await logActivity('product', `Produto cadastrado: ${name}`, product.id);
  return product.id;
}

export async function setProductArchived(id: ID, archived: boolean): Promise<void> {
  await db.products.update(id, { archived, updatedAt: nowISO() });
}

/** Exclui o produto e tudo o que depende dele (preços, avaliações, itens de lista). Itens de compras passadas são mantidos. */
export async function deleteProduct(id: ID): Promise<void> {
  await db.transaction('rw', [db.products, db.prices, db.reviews, db.listItems, db.purchaseItems, db.receiptLinks], async () => {
    await db.receiptLinks.where('productId').equals(id).delete();
    const used = await db.purchaseItems.where('productId').equals(id).count();
    if (used > 0) throw new ValidationError('Este produto aparece em compras registradas. Arquive em vez de excluir.');
    await db.prices.where('productId').equals(id).delete();
    await db.reviews.where('[targetType+targetId]').equals(['product', id]).delete();
    await db.listItems.where('productId').equals(id).delete();
    await db.products.delete(id);
  });
}

/** Dados de um produto achados pelo código de barras (Open Food Facts), já com a foto baixada. */
export interface BarcodeData {
  barcode: string;
  name?: string;
  brand?: string;
  unit?: Unit;
  packageSize?: number;
  image?: string;
}

/**
 * Completa um produto com o que veio do código de barras. Grava o código, a foto (se não tinha) e a marca
 * (se faltava); troca nome e embalagem só quando pedido.
 */
export async function applyBarcodeData(id: ID, data: BarcodeData, opts: { name?: string; unit?: Unit; packageSize?: number } = {}): Promise<void> {
  const p = await db.products.get(id);
  if (!p) throw new ValidationError('Produto não encontrado');
  const dup = await db.products.where('barcode').equals(data.barcode).first();
  if (dup && dup.id !== id) throw new ValidationError(`Código de barras já usado em "${dup.name}"`);
  const patch: Partial<Product> = { barcode: data.barcode, updatedAt: nowISO() };
  if (data.image && !p.image) patch.image = data.image;
  if (data.brand && !p.brandId) patch.brandId = await ensureBrand(data.brand);
  const name = cleanText(opts.name, 120);
  if (name) Object.assign(patch, { name, nameKey: searchKey(name) });
  if (opts.unit && opts.packageSize && opts.packageSize > 0) Object.assign(patch, { unit: opts.unit, packageSize: opts.packageSize });
  await db.products.update(id, patch);
}

/** Junta dois cadastros do mesmo produto: preços, compras, listas, vínculos da nota e avaliações passam para `keepId`. */
export async function mergeProducts(keepId: ID, dropId: ID): Promise<void> {
  if (keepId === dropId) return;
  await db.transaction('rw', [db.products, db.prices, db.reviews, db.listItems, db.purchaseItems, db.receiptLinks], async () => {
    const keep = await db.products.get(keepId);
    const drop = await db.products.get(dropId);
    if (!keep || !drop) throw new ValidationError('Produto não encontrado');
    const now = nowISO();
    await db.prices.where('productId').equals(dropId).modify({ productId: keepId, updatedAt: now });
    await db.purchaseItems.where('productId').equals(dropId).modify({ productId: keepId });
    await db.receiptLinks.where('productId').equals(dropId).modify({ productId: keepId, updatedAt: now });
    for (const li of await db.listItems.where('productId').equals(dropId).toArray()) {
      const same = await db.listItems.where('listId').equals(li.listId).filter((x) => x.productId === keepId).first();
      if (same) {
        await db.listItems.update(same.id, { quantity: same.quantity + li.quantity, checked: same.checked && li.checked, updatedAt: now });
        await db.listItems.delete(li.id);
      } else await db.listItems.update(li.id, { productId: keepId, updatedAt: now });
    }
    const keepReview = await db.reviews.where('[targetType+targetId]').equals(['product', keepId]).first();
    if (keepReview) await db.reviews.where('[targetType+targetId]').equals(['product', dropId]).delete();
    else await db.reviews.where('[targetType+targetId]').equals(['product', dropId]).modify({ targetId: keepId, updatedAt: now });
    const fill: Partial<Product> = { updatedAt: now };
    if (!keep.image && drop.image) fill.image = drop.image;
    if (!keep.brandId && drop.brandId) fill.brandId = drop.brandId;
    if (!keep.categoryId && drop.categoryId) fill.categoryId = drop.categoryId;
    if (!keep.segmentId && drop.segmentId) fill.segmentId = drop.segmentId;
    await db.products.update(keepId, fill);
    await db.products.delete(dropId);
  });
}
