import { useState } from 'react';
import { Package } from 'lucide-react';
import { Sheet, cx } from '@/design-system';
import { packageLabel } from '@/services/units';
import type { Product } from '@/types';

/**
 * Miniatura do produto (foto ou ícone). Com `zoom`, tocar abre a foto grande;
 * sem `zoom` é só imagem, para usar dentro de linhas que já são link.
 */
export function ProductThumb({ product, size = 44, zoom = false, className }: { product?: Product; size?: number; zoom?: boolean; className?: string }) {
  const [open, setOpen] = useState(false);
  const box = cx('grid shrink-0 place-items-center overflow-hidden rounded-md', className);
  const style = { width: size, height: size };
  if (!product?.image)
    return (
      <span className={cx(box, 'bg-sunken text-muted')} style={style} aria-hidden>
        <Package style={{ width: size * 0.45, height: size * 0.45 }} />
      </span>
    );
  const img = <img src={product.image} alt="" className="h-full w-full object-contain" loading="lazy" />;
  if (!zoom)
    return (
      <span className={cx(box, 'bg-white ring-1 ring-line')} style={style} aria-hidden>
        {img}
      </span>
    );
  return (
    <>
      <button type="button" className={cx(box, 'bg-white ring-1 ring-line')} style={style} onClick={() => setOpen(true)} aria-label={`Ver foto de ${product.name}`}>
        {img}
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={product.name} description={packageLabel(product)}>
        <img src={product.image} alt={product.name} className="mx-auto max-h-[60dvh] w-full rounded-lg bg-white object-contain" />
      </Sheet>
    </>
  );
}
