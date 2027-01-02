import React from 'react';

type Item = { name: string; revenue: number; share: number };
type Props = { items: Item[]; currency: string };

const money = (value: number, currency: string) => new Intl.NumberFormat('pt-PT', {
  style: 'currency', currency, maximumFractionDigits: 0,
}).format(value);

const colors = ['#22c55e', '#10b981', '#6ee7b7', '#4ade80', '#15803d', '#a7f3d0'];

export default function RevenueComposition({ items, currency }: Props) {
  const total = items.reduce((sum, item) => sum + item.revenue, 0);
  const visible = items.slice(0, 5);
  const radius = 43;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  return <section className="ember-glass-panel min-w-0 rounded-2xl p-5 sm:p-6">
    <div className="flex items-start justify-between gap-3">
      <div><p className="text-[9px] font-semibold uppercase tracking-[.2em] text-[#9bd7ad]">Composição da receita</p><h2 className="mt-2 text-base font-medium text-white">Produtos com maior faturação</h2></div>
      <span className="rounded-full border border-white/10 px-2.5 py-1 text-[9px] text-neutral-500">30 dias</span>
    </div>
    {!visible.length || total <= 0 ? <div className="mt-5 grid min-h-44 place-items-center rounded-xl border border-dashed border-white/10 px-5 text-center"><div><p className="text-xs text-neutral-300">Ainda sem composição de receita</p><p className="mt-2 text-[10px] leading-5 text-neutral-600">Quando existirem vendas com produtos identificados, a distribuição aparece aqui.</p></div></div> : <div className="mt-5 flex flex-col items-center gap-6 sm:flex-row sm:items-center">
      <div className="relative h-40 w-40 shrink-0">
        <svg viewBox="0 0 112 112" className="h-full w-full -rotate-90" role="img" aria-label="Distribuição da receita por produto">
          <circle cx="56" cy="56" r={radius} fill="none" stroke="rgba(255,255,255,.07)" strokeWidth="12"/>
          {visible.map((item, index) => {
            const length = Math.max(0, item.share) / 100 * circumference;
            const node = <circle key={item.name} cx="56" cy="56" r={radius} fill="none" stroke={colors[index % colors.length]} strokeWidth="12" strokeLinecap="round" strokeDasharray={`${Math.max(0,length-2)} ${circumference}`} strokeDashoffset={-offset} className="ember-donut-segment" style={{animationDelay:`${index * 110}ms`}}/>;
            offset += length;
            return node;
          })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center"><span className="text-[9px] uppercase tracking-[.16em] text-neutral-500">Total</span><strong className="mt-1 text-lg font-semibold tracking-tight text-white">{money(total,currency)}</strong><span className="mt-0.5 text-[9px] text-neutral-600">{visible.length} produtos</span></div>
      </div>
      <div className="min-w-0 flex-1 space-y-3">
        {visible.map((item,index)=><div key={item.name} className="flex items-center gap-3"><span className="h-2 w-2 shrink-0 rounded-full" style={{backgroundColor:colors[index % colors.length]}}/><div className="min-w-0 flex-1"><div className="flex items-center justify-between gap-2"><span className="truncate text-[11px] text-neutral-300">{item.name}</span><span className="shrink-0 text-[10px] tabular-nums text-neutral-500">{item.share.toFixed(0)}%</span></div><div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/[.06]"><div className="ember-chart-bar-fill h-full rounded-full" style={{width:`${Math.min(100,Math.max(0,item.share))}%`,backgroundColor:colors[index % colors.length]}}/></div></div><span className="shrink-0 text-[10px] tabular-nums text-neutral-400">{money(item.revenue,currency)}</span></div>)}
      </div>
    </div>}
  </section>;
}
