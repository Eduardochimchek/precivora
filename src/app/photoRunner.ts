import { db } from '@/db/database';
import { ensureBrand } from '@/repositories/catalog';
import { getSettings } from '@/repositories/settings';
import { isValidGtin, lookupBarcode } from '@/services/productLookup';
import { imageFromUrl } from '@/utils/image';
import type { Product } from '@/types';

const GAP_MS = 1500;
const RETRY_DAYS = 30;
export const PHOTO_EVENT = 'precivora:fotos';

export const needsPhoto = (p: Product, now = Date.now()) =>
  !p.archived && !p.image && !!p.barcode && isValidGtin(p.barcode) && (!p.photoAt || now - Date.parse(p.photoAt) > RETRY_DAYS * 86_400_000);

export const photosPending = async () => (await db.products.toArray()).filter((p) => needsPhoto(p)).length;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let running = false;
const emit = async () => window.dispatchEvent(new CustomEvent(PHOTO_EVENT, { detail: { pending: await photosPending(), running } }));

/**
 * Para produtos com código de barras e sem foto: busca no Open Food Facts a foto, a embalagem (se ainda estiver
 * no "1 un" padrão) e a marca (se faltar). Um por vez, só o número do código sai do aparelho.
 */
export async function runPhotos(): Promise<void> {
  if (running || !navigator.onLine) return;
  running = true;
  try {
    await emit();
    for (;;) {
      if (!navigator.onLine || !(await getSettings()).photoAuto) break;
      const next = (await db.products.toArray()).find((p) => needsPhoto(p));
      if (!next) break;
      const patch: Partial<Product> = { photoAt: new Date().toISOString() };
      const info = await lookupBarcode(next.barcode!);
      if (info?.imageUrl) patch.image = await imageFromUrl(info.imageUrl);
      if (info?.unit && info.packageSize && next.unit === 'un' && next.packageSize === 1) Object.assign(patch, { unit: info.unit, packageSize: info.packageSize });
      if (info?.brand && !next.brandId) patch.brandId = await ensureBrand(info.brand);
      const cur = await db.products.get(next.id);
      if (cur) await db.products.update(next.id, cur.image ? { photoAt: patch.photoAt } : Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)));
      await emit();
      await sleep(GAP_MS);
    }
  } catch {
    /* sem internet ou serviço fora: tenta de novo na próxima abertura */
  } finally {
    running = false;
    await emit();
  }
}
