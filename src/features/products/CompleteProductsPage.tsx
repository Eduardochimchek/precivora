import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ChevronRight, Combine, ScanBarcode } from 'lucide-react';
import { db } from '@/db/database';
import { PageHeader } from '@/components/PageHeader';
import { Button, Card, EmptyState, SelectField, Sheet, TextField, useFeedback } from '@/design-system';
import { isNative } from '@/app/native';
import { barcodeName, fetchBarcodeData, InvalidBarcode, normalizeBarcode, scanBarcode } from '@/app/barcodeData';
import { useProducts } from '@/hooks/useData';
import { applyBarcodeData, mergeProducts, type BarcodeData } from '@/repositories/catalog';
import { packageLabel, UNIT_INFO } from '@/services/units';
import { parseDecimal, toInputDecimal } from '@/utils/format';
import { searchKey } from '@/utils/text';
import { UNITS, type Product, type Unit } from '@/types';
import { ProductThumb } from './ProductThumb';

/** Produtos sem código de barras (em geral vindos da nota, que só traz uma descrição curta): ler o código e completar. */
export default function CompleteProductsPage() {
  const products = useProducts();
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<Product | null>(null);
  const missing = useMemo(() => (products ?? []).filter((p) => !p.archived && !p.barcode).sort((a, b) => a.name.localeCompare(b.name)), [products]);
  const shown = useMemo(() => (q.trim() ? missing.filter((p) => p.nameKey.includes(searchKey(q))) : missing), [missing, q]);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader back="/produtos" title="Completar produtos" subtitle="Leia o código de barras da embalagem: o app traz nome, marca, tamanho e foto." />
      {products && !missing.length ? (
        <EmptyState icon={<CheckCircle2 className="h-6 w-6" />} title="Tudo completo">
          Todos os produtos já têm código de barras.
        </EmptyState>
      ) : (
        <>
          <p className="text-sm text-muted">
            {missing.length} {missing.length === 1 ? 'produto sem código' : 'produtos sem código'}. A nota fiscal só traz uma descrição curta e o código interno do mercado; com o código de barras o
            app sabe exatamente qual é o produto, e o mercado continua reconhecendo o item nas próximas notas.
          </p>
          <TextField label="Buscar" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ex.: água" />
          <Card className="divide-y divide-line overflow-hidden">
            {shown.map((p) => (
              <button key={p.id} type="button" onClick={() => setEditing(p)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-sunken">
                <ProductThumb product={p} size={40} />
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 break-words font-semibold leading-snug">{p.name}</span>
                  <span className="block text-xs text-muted">{packageLabel(p)}</span>
                </span>
                <ScanBarcode className="h-5 w-5 shrink-0 text-accent" aria-hidden />
                <ChevronRight className="h-4 w-4 shrink-0 text-muted" aria-hidden />
              </button>
            ))}
            {!shown.length && <p className="px-4 py-6 text-center text-sm text-muted">Nenhum produto com esse nome.</p>}
          </Card>
        </>
      )}
      <CompleteProductSheet product={editing} onClose={() => setEditing(null)} />
    </div>
  );
}

type Found = BarcodeData & { found: boolean; offline?: boolean; owner?: Product };

export function CompleteProductSheet({ product, onClose }: { product: Product | null; onClose: () => void }) {
  const { toast, confirm } = useFeedback();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [data, setData] = useState<Found | null>(null);
  const [name, setName] = useState('');
  const [unit, setUnit] = useState<Unit>('un');
  const [size, setSize] = useState('1');
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!product) return;
    setTyped('');
    setData(null);
    setError(undefined);
    setName(product.name);
    setUnit(product.unit);
    setSize(toInputDecimal(product.packageSize, 3).replace(/,?0+$/, '') || '1');
  }, [product]);

  async function lookup(raw: string | null) {
    if (!raw || !product) return;
    setError(undefined);
    let code: string;
    try {
      code = normalizeBarcode(raw);
    } catch (err) {
      setError((err as InvalidBarcode).message);
      return;
    }
    setBusy(true);
    try {
      const owner = await db.products.where('barcode').equals(code).first();
      if (owner && owner.id !== product.id) {
        setData({ barcode: code, found: true, owner });
        return;
      }
      const d = await fetchBarcodeData(code);
      setData(d);
      if (d.name) setName(barcodeName(d));
      if (d.unit && d.packageSize) {
        setUnit(d.unit);
        setSize(toInputDecimal(d.packageSize, 3).replace(/,?0+$/, ''));
      }
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!product || !data) return;
    const packageSize = parseDecimal(size);
    if (!(packageSize > 0)) return setError('Informe o tamanho da embalagem');
    try {
      await applyBarcodeData(product.id, data, { name: name.trim() !== product.name ? name : undefined, unit, packageSize });
      toast('Produto completado');
      onClose();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function merge(owner: Product) {
    const ok = await confirm({
      title: 'Juntar os dois produtos?',
      message: `"${product!.name}" e "${owner.name}" viram um só, com o nome e o código de "${owner.name}". Preços, compras, listas e avaliações dos dois ficam juntos.`,
      confirmLabel: 'Juntar',
    });
    if (!ok) return;
    await mergeProducts(owner.id, product!.id);
    toast('Produtos juntados');
    onClose();
  }

  const owner = data?.owner;
  return (
    <Sheet
      open={!!product}
      onClose={onClose}
      title="Completar produto"
      description={product?.name}
      footer={
        data && !owner ? (
          <Button block onClick={() => void save()}>
            Salvar
          </Button>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-4">
        {!data && (
          <>
            {isNative && (
              <Button size="lg" block icon={<ScanBarcode className="h-5 w-5" />} loading={busy} onClick={async () => lookup(await scanBarcode().catch((e: Error) => (setError(e.message), null)))}>
                Ler código de barras
              </Button>
            )}
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void lookup(typed);
              }}
            >
              <TextField label={isNative ? 'Ou digite o código' : 'Código de barras'} inputMode="numeric" value={typed} onChange={(e) => setTyped(e.target.value)} wrapperClassName="flex-1" />
              <Button type="submit" variant="secondary" className="h-12" loading={busy && !!typed} disabled={typed.replace(/\D/g, '').length < 8}>
                Buscar
              </Button>
            </form>
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        {owner && (
          <div className="flex flex-col gap-3 rounded-lg border border-warn/40 bg-warn/[.08] p-3 text-sm">
            <div className="flex items-center gap-3">
              <ProductThumb product={owner} size={44} />
              <p>
                Este código já é do produto <strong>{owner.name}</strong> ({packageLabel(owner)}). Se é o mesmo produto, junte os dois cadastros.
              </p>
            </div>
            <Button variant="secondary" icon={<Combine className="h-4 w-4" />} className="self-start" onClick={() => void merge(owner)}>
              Juntar os dois
            </Button>
          </div>
        )}
        {data && !owner && (
          <>
            {data.found ? (
              <div className="flex items-center gap-3 rounded-lg bg-success/10 p-3 text-sm">
                {data.image ? <img src={data.image} alt="" className="h-16 w-16 shrink-0 rounded-md bg-white object-contain" /> : null}
                <p>
                  Encontrado no Open Food Facts{data.brand ? ` · ${data.brand}` : ''}. Confira o nome e a embalagem antes de salvar.
                </p>
              </div>
            ) : (
              <p className="rounded-lg bg-sunken p-3 text-sm text-muted">
                {data.offline ? 'Sem internet para buscar os dados agora.' : 'Este código não está na base pública.'} O código fica guardado no produto; ajuste o nome e a embalagem se precisar.
              </p>
            )}
            <TextField label="Nome" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
            {product && name !== product.name && (
              <button type="button" className="-mt-2 self-start text-sm font-semibold text-accent" onClick={() => setName(product.name)}>
                Manter o nome atual ({product.name})
              </button>
            )}
            <div className="grid grid-cols-2 items-end gap-3">
              <TextField label="Embalagem" inputMode="decimal" value={size} onChange={(e) => setSize(e.target.value)} />
              <SelectField label="Unidade" value={unit} onChange={(e) => setUnit(e.target.value as Unit)}>
                {UNITS.map((u) => (
                  <option key={u} value={u}>
                    {UNIT_INFO[u].label}
                  </option>
                ))}
              </SelectField>
            </div>
            <p className="text-xs text-muted">Código {data.barcode}</p>
          </>
        )}
      </div>
    </Sheet>
  );
}
