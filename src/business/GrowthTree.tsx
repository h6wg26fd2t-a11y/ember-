import React from 'react';

type Props = { salesCount: number; projectCount: number; goalCount: number };

export default function GrowthTree({ salesCount, projectCount, goalCount }: Props) {
  const stage = salesCount >= 100 ? 5 : salesCount >= 50 ? 4 : salesCount >= 20 ? 3 : salesCount >= 5 ? 2 : salesCount >= 1 ? 1 : projectCount > 0 ? 1 : 0;
  const nextAt = [1, 5, 20, 50, 100, null][stage];
  const progress = nextAt ? Math.min(100, Math.round((salesCount / nextAt) * 100)) : 100;
  const stageLabel = ['A semente', 'Primeiras raízes', 'Primeiros ramos', 'A ganhar forma', 'Mais folhas', 'Árvore estabelecida'][stage];
  const leaves = Math.max(1, Math.min(12, Math.round((stage / 5) * 12)));

  return <div className="grid items-center gap-5 sm:grid-cols-[auto_1fr]">
    <div className="flex items-center gap-3">
      <svg viewBox="0 0 84 84" className="h-[68px] w-[68px] shrink-0" fill="none" aria-hidden="true">
        <path d="M42 70 C39 57 43 43 42 27 M42 49 C31 43 26 34 25 25 M43 43 C55 36 59 28 59 18" stroke="#8b765d" strokeWidth="2.8" strokeLinecap="round"/>
        {Array.from({length:leaves},(_,i)=>{const x=[29,39,51,61,24,43,57,34,49,65,20,45][i];const y=[27,18,24,15,39,34,39,47,48,31,50,54][i];return <ellipse key={i} cx={x} cy={y} rx="4.5" ry="3.2" transform={'rotate('+(i%2?28:-28)+' '+x+' '+y+')'} fill={i%3===0?'#8eaa91':'#54785c'} fillOpacity=".9"/>})}
        <path d="M42 70 C29 74 23 77 17 79 M42 70 C52 75 60 77 68 79" stroke="#789b80" strokeOpacity=".5" strokeWidth="1.5" strokeLinecap="round"/>
      </svg>
      <div><div className="text-[9px] uppercase tracking-[.18em] text-[#829087]">O teu percurso</div><div className="mt-1 text-sm font-medium text-[#e5ece5]">{stageLabel}</div><div className="mt-1 text-[10px] text-[#89968c]">{salesCount} vendas · {projectCount} projetos · {goalCount} metas</div></div>
    </div>
    <div className="min-w-0">
      <div className="mb-2 flex items-center justify-between gap-3 text-[10px] text-[#9aa69c]"><span>{nextAt ? 'Próximo marco: '+nextAt+' vendas' : 'Percurso concluído'}</span><span className="tabular-nums text-[#c3d2c5]">{nextAt ? salesCount+' / '+nextAt : '100%'}</span></div>
      <div className="h-1.5 overflow-hidden rounded-full bg-white/[.07]"><div className="h-full rounded-full bg-[#789b80] transition-[width] duration-700" style={{width:progress+'%'}}/></div>
      <p className="mt-2 text-[10px] leading-5 text-[#849187]">Cada venda, projeto e objetivo ajuda a construir o crescimento do negócio.</p>
    </div>
  </div>;
}
