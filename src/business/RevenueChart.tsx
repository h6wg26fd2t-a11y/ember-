import React from 'react';

type Point = { label: string; revenue: number };
type Props = { points: Point[]; currency: string };

const money = (value: number, currency: string) => new Intl.NumberFormat('pt-PT', {
  style: 'currency', currency, maximumFractionDigits: 0,
}).format(value);

export default function RevenueChart({ points, currency }: Props) {
  const values = points.map((point) => point.revenue);
  const max = Math.max(1, ...values);
  const width = 720;
  const height = 220;
  const left = 18;
  const right = 18;
  const top = 18;
  const bottom = 28;
  const innerWidth = width - left - right;
  const innerHeight = height - top - bottom;
  const coords = points.map((point, index) => ({
    x: left + (points.length <= 1 ? innerWidth / 2 : (index / (points.length - 1)) * innerWidth),
    y: top + innerHeight - (point.revenue / max) * innerHeight,
    ...point,
  }));
  const line = coords.map((point) => `${point.x},${point.y}`).join(' ');
  const area = coords.length ? `M ${coords[0].x} ${height-bottom} L ${coords.map((point) => `${point.x} ${point.y}`).join(' L ')} L ${coords[coords.length-1].x} ${height-bottom} Z` : '';

  if (!points.length) {
    return <div className="rounded-2xl border border-white/[.07] bg-gradient-to-br from-[#111a15] to-[#0b100d] p-5 sm:p-6">
      <div className="flex items-center justify-between"><div><p className="text-[10px] uppercase tracking-[.22em] text-[#9bd7ad]">Desempenho</p><h2 className="mt-2 text-base font-medium text-white">Receita ao longo do tempo</h2></div><span className="rounded-full border border-white/10 px-3 py-1 text-[10px] text-neutral-500">Sem dados</span></div>
      <div className="mt-6 flex min-h-40 flex-col items-center justify-center rounded-xl border border-dashed border-[#4ade80]/25 bg-black/20 px-5 text-center"><div className="mb-3 grid h-10 w-10 place-items-center rounded-full border border-[#22c55e]/25 bg-[#22c55e]/[.10] text-[#86efac]">↗</div><p className="text-sm text-neutral-300">O teu gráfico começa com os teus dados.</p><p className="mt-2 max-w-sm text-xs leading-5 text-neutral-600">Importa um CSV de encomendas para veres a evolução real da receita. Não mostramos números fictícios.</p></div>
    </div>;
  }

  return <section className="overflow-hidden rounded-2xl border border-[#22c55e]/20 bg-gradient-to-br from-[#141a16] via-[#0b100d] to-[#090e0b] p-5 shadow-[0_18px_55px_rgba(0,0,0,.28)] sm:p-6">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-[10px] uppercase tracking-[.22em] text-[#86efac]">Receita · últimos 30 dias</p><h2 className="mt-2 text-base font-medium text-white">Receita ao longo do tempo</h2><p className="mt-1 text-xs text-neutral-500">Evolução da receita nos últimos 30 dias</p></div><div className="rounded-xl border border-[#22c55e]/20 bg-[#22c55e]/[.08] px-3 py-2"><p className="text-[9px] uppercase tracking-wider text-neutral-500">Total no gráfico</p><p className="mt-1 text-sm font-semibold text-[#c7f9d4]">{money(values.reduce((sum, value) => sum + value, 0), currency)}</p></div></div>
    <div className="mt-5">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Gráfico de evolução da receita por período" className="h-auto w-full overflow-visible">
        {[0, 1, 2, 3].map((step) => { const y = top + (innerHeight / 3) * step; return <line key={step} x1={left} x2={width-right} y1={y} y2={y} stroke="rgba(255,255,255,.075)" strokeDasharray="4 7" />; })}
        <path d={area} fill="url(#emberRevenueFill)" className="ember-chart-area" />
        <defs><linearGradient id="emberRevenueFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#22c55e" stopOpacity=".28"/><stop offset="100%" stopColor="#22c55e" stopOpacity="0"/></linearGradient></defs>
        <polyline points={line} pathLength="1" fill="none" stroke="#22c55e" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="ember-chart-line" />
        {coords.map((point, index) => <g key={point.label + index}><circle cx={point.x} cy={point.y} r="7" fill="#111a15" stroke="#22c55e" strokeWidth="2.5" className="ember-chart-point" style={{animationDelay:`${index * 90 + 500}ms`}}/><circle cx={point.x} cy={point.y} r="2" fill="#d1fae5"/></g>)}
      </svg>
      <div className="mt-1 grid grid-cols-4 gap-2">{points.map((point, index) => <div key={point.label + index} className="min-w-0 text-center"><p className="truncate text-[10px] text-neutral-500">{point.label}</p><p className="mt-1 truncate text-[10px] font-medium text-neutral-300">{money(point.revenue, currency)}</p></div>)}</div>
    </div>
  </section>;
}
