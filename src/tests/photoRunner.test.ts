import { describe, expect, it } from 'vitest';
import { needsPhoto } from '@/app/photoRunner';
import { receiptGtin } from '@/repositories/receipts';
import type { Product } from '@/types';

const base: Product = { id: 'p', name: 'Água', nameKey: 'agua', unit: 'L', packageSize: 5, archived: false, createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z' };

describe('fotos pelo código de barras', () => {
  it('só busca para produto ativo, com código válido e sem foto, e não repete antes de 30 dias', () => {
    const now = Date.parse('2026-12-01T12:00:00Z');
    expect(needsPhoto({ ...base, barcode: '7894900530001' }, now)).toBe(true);
    expect(needsPhoto({ ...base }, now)).toBe(false);
    expect(needsPhoto({ ...base, barcode: '7894900530002' }, now)).toBe(false);
    expect(needsPhoto({ ...base, barcode: '7894900530001', image: 'data:image/webp;base64,AA' }, now)).toBe(false);
    expect(needsPhoto({ ...base, barcode: '7894900530001', archived: true }, now)).toBe(false);
    expect(needsPhoto({ ...base, barcode: '7894900530001', photoAt: '2026-11-20T00:00:00Z' }, now)).toBe(false);
    expect(needsPhoto({ ...base, barcode: '7894900530001', photoAt: '2026-10-20T00:00:00Z' }, now)).toBe(true);
  });

  it('aceita o código do item da nota só quando é um EAN/GTIN válido', () => {
    expect(receiptGtin('7894900530001')).toBe('7894900530001');
    expect(receiptGtin(' 7894900530002 ')).toBeUndefined();
    expect(receiptGtin('210')).toBeUndefined();
    expect(receiptGtin(undefined)).toBeUndefined();
  });
});
