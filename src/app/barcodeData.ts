import type { BarcodeData } from '@/repositories/catalog';
import { isValidGtin, lookupBarcode } from '@/services/productLookup';
import { imageFromUrl } from '@/utils/image';

export class InvalidBarcode extends Error {}

/** Abre o leitor do app. null = a pessoa cancelou. */
export async function scanBarcode(): Promise<string | null> {
  const { scanProductBarcode, ScanCancelled } = await import('./nfceNative');
  try {
    return normalizeBarcode(await scanProductBarcode());
  } catch (err) {
    if (err instanceof ScanCancelled) return null;
    throw err;
  }
}

export function normalizeBarcode(raw: string): string {
  const code = raw.replace(/\D/g, '');
  if (!isValidGtin(code)) throw new InvalidBarcode('Código incompleto ou com número errado. Tente de novo, com o código reto e bem iluminado.');
  return code;
}

/** Busca nome, marca, embalagem e foto pelo código. Sem internet ou não achou: só o código, com found = false. */
export async function fetchBarcodeData(code: string): Promise<BarcodeData & { found: boolean; offline?: boolean }> {
  try {
    const info = await lookupBarcode(code);
    if (!info || (!info.name && !info.brand && !info.unit && !info.imageUrl)) return { barcode: code, found: false };
    const image = info.imageUrl ? await imageFromUrl(info.imageUrl) : undefined;
    return { barcode: code, name: info.name, brand: info.brand, unit: info.unit, packageSize: info.packageSize, image, found: true };
  } catch {
    return { barcode: code, found: false, offline: true };
  }
}

/** Nome para o produto: o da base pública, com a marca quando ela não aparece no nome. */
export function barcodeName(d: { name?: string; brand?: string }): string {
  const name = (d.name ?? '').trim();
  const brand = (d.brand ?? '').trim();
  if (!brand || name.toLowerCase().includes(brand.toLowerCase())) return name;
  return `${name} ${brand}`.trim();
}
