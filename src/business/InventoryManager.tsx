import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Package, RefreshCw, Save } from 'lucide-react';
import { api } from '../lib/api.ts';

type Product = { name: string; description?: string; price?: string; stock?: number };
type Props = { projectId?: string; canManage: boolean; onNavigate: (section: string) => void };

export default function InventoryManager({ projectId, canManage, onNavigate }: Props) {
  const [draft,setDraft]=useState<Record<string,unknown>|null>(null);
  const [stockInputs,setStockInputs]=useState<Record<number,string>>({});
  const [loading,setLoading]=useState(true);
  const [savingIndex,setSavingIndex]=useState<number|null>(null);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');

  useEffect(()=>{
    let active=true;
    setLoading(true);setError('');setNotice('');
    if(!projectId){setDraft(null);setStockInputs({});setLoading(false);return()=>{active=false;};}
    api.getBusinessWebsiteDraft(projectId).then(result=>{
      if(!active)return;
      const next=result.draft;
      setDraft(next);
      const products=Array.isArray(next?.products)?next.products as Product[]:[];
      setStockInputs(Object.fromEntries(products.map((product,index)=>[index,typeof product.stock==='number'?String(product.stock):''])));
    }).catch(err=>{if(active)setError(err instanceof Error?err.message:'Não foi possível carregar o catálogo.');})
      .finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[projectId]);

  const products=useMemo(()=>Array.isArray(draft?.products)?draft.products as Product[]:[],[draft]);
  const lowStock=products.filter(product=>typeof product.stock==='number'&&product.stock>0&&product.stock<=5);
  const outOfStock=products.filter(product=>product.stock===0);
  const tracked=products.filter(product=>typeof product.stock==='number').length;

  async function saveStock(index:number){
    if(!draft||!canManage||savingIndex!==null)return;
    const raw=stockInputs[index]??'';
    const stock=raw.trim()===''?null:Number(raw);
    if(stock!==null&&(!Number.isInteger(stock)||stock<0||stock>1000000)){
      setError('O stock tem de ser um número inteiro entre 0 e 1 000 000, ou vazio para desativar o controlo.');
      return;
    }
    setSavingIndex(index);setError('');setNotice('');
    try{
      const result=await api.updateBusinessProductStock(index,stock,projectId);
      const nextProducts=products.map((product,i)=>i===index?{...product,...(stock===null?{stock:undefined}:{stock})}:product);
      setDraft({...draft,products:nextProducts});
      setStockInputs(current=>({...current,[index]:stock===null?'':String(stock)}));
      setNotice(result.publishedStockUpdated?'Stock atualizado no catálogo e na loja publicada.':'Stock guardado no catálogo. Se a loja já estiver publicada, confirma a versão publicada antes de receber novas encomendas.');
    }catch(err){setError(err instanceof Error?err.message:'Não foi possível atualizar o stock.');}
    finally{setSavingIndex(null);}
  }

  return <section className="rounded-xl border border-white/[.08] bg-[#101512] p-4 sm:p-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><div className="flex items-center gap-2 text-[9px] font-semibold uppercase tracking-[.18em] text-[#91b99a]"><Package size={13}/> Gestão de inventário</div><h2 className="mt-2 text-sm font-medium text-neutral-100">Stock e alertas</h2><p className="mt-1 text-[10px] leading-5 text-neutral-500">O stock é atualizado quando uma encomenda é recebida. Os alertas aparecem a 5 unidades ou menos.</p></div>
      <button type="button" onClick={()=>onNavigate('Website Studio')} className="rounded-lg border border-white/10 px-3 py-2 text-[10px] text-neutral-300 hover:bg-white/[.04]">Editar catálogo</button>
    </div>
    {loading?<div role="status" className="mt-5 space-y-2"><div className="h-12 animate-pulse rounded-lg bg-white/[.04]"/><div className="h-12 animate-pulse rounded-lg bg-white/[.04]"/></div>
    :!draft||products.length===0?<div className="mt-5 rounded-lg border border-dashed border-white/10 bg-black/20 p-5 text-center"><Package size={20} className="mx-auto text-neutral-600"/><p className="mt-2 text-xs text-neutral-300">Ainda não existe um catálogo neste projeto.</p><p className="mt-1 text-[10px] text-neutral-600">Adiciona os produtos reais no Website Studio para começar a controlar o stock.</p><button type="button" onClick={()=>onNavigate('Website Studio')} className="mt-3 text-[10px] font-medium text-[#a8c9ae] underline underline-offset-2">Abrir Website Studio</button></div>
    :<>
      <div className="mt-5 grid grid-cols-3 gap-2">
        <div className="rounded-lg border border-white/[.06] bg-black/20 p-3"><div className="text-[9px] text-neutral-600">Produtos</div><div className="mt-1 text-xl font-semibold text-neutral-100">{products.length}</div></div>
        <div className="rounded-lg border border-amber-400/15 bg-amber-400/[.035] p-3"><div className="text-[9px] text-amber-200/70">Stock baixo</div><div className="mt-1 text-xl font-semibold text-amber-100">{lowStock.length}</div></div>
        <div className="rounded-lg border border-red-400/15 bg-red-400/[.035] p-3"><div className="text-[9px] text-red-200/70">Esgotados</div><div className="mt-1 text-xl font-semibold text-red-100">{outOfStock.length}</div></div>
      </div>
      {(lowStock.length>0||outOfStock.length>0)&&<div role="status" className="mt-4 flex items-start gap-2 rounded-lg border border-amber-400/15 bg-amber-400/[.04] p-3 text-[10px] leading-5 text-amber-100/80"><AlertTriangle size={14} className="mt-0.5 shrink-0"/><span>{outOfStock.length>0?outOfStock.length+' produto(s) esgotado(s). ':''}{lowStock.length>0?lowStock.length+' produto(s) com 5 ou menos unidades.':''} Atualiza o stock para evitar aceitar encomendas sem disponibilidade.</span></div>}
      <div className="mt-4 divide-y divide-white/[.06]">
        {products.map((product,index)=>{
          const status=product.stock===undefined?'Sem controlo':product.stock===0?'Esgotado':product.stock<=5?'Stock baixo':'Disponível';
          const statusClass=product.stock===0?'text-red-200':product.stock!==undefined&&product.stock<=5?'text-amber-200':product.stock===undefined?'text-neutral-600':'text-[#a8c9ae]';
          return <div key={product.name+'-'+index} className="grid gap-3 py-3 sm:grid-cols-[1fr_150px_auto] sm:items-center">
            <div className="min-w-0"><div className="truncate text-xs font-medium text-neutral-200">{product.name}</div><div className="mt-1 truncate text-[10px] text-neutral-600">{product.price||'Preço não indicado'} · <span className={statusClass}>{status}</span></div></div>
            <label className="text-[9px] text-neutral-600">Unidades em stock<input aria-label={'Stock de '+product.name} type="number" min="0" max="1000000" step="1" value={stockInputs[index]??''} disabled={!canManage} onChange={event=>setStockInputs(current=>({...current,[index]:event.target.value}))} placeholder="Sem controlo" className="mt-1 w-full rounded-lg border border-white/10 bg-[#090b0a] px-3 py-2 text-xs text-neutral-200 outline-none focus:border-[#789b80]/50 disabled:opacity-50"/></label>
            <button type="button" disabled={!canManage||savingIndex!==null||String(stockInputs[index]??'')===(typeof product.stock==='number'?String(product.stock):'')} onClick={()=>void saveStock(index)} className="inline-flex items-center justify-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-[10px] text-neutral-300 hover:bg-white/[.04] disabled:cursor-not-allowed disabled:opacity-35"><Save size={12}/>{savingIndex===index?'A guardar…':'Guardar stock'}</button>
          </div>;
        })}
      </div>
      {!canManage&&<p className="mt-3 text-[10px] text-neutral-600">Só o proprietário ou um administrador pode alterar o inventário.</p>}
    </>}
    {error&&<p role="alert" className="mt-3 rounded-lg border border-red-400/15 bg-red-400/[.04] p-3 text-[10px] text-red-200">{error}</p>}
    {notice&&<p role="status" className="mt-3 rounded-lg border border-[#789b80]/15 bg-[#789b80]/[.05] p-3 text-[10px] leading-5 text-[#b8cdbb]">{notice}</p>}
  </section>;
}
