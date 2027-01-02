import React from 'react';
import { ArrowRight, Sparkles } from 'lucide-react';
import GrowthTree from './GrowthTree.tsx';

type Props = {
  salesCount: number;
  productCount: number;
  projectCount: number;
  goalCount: number;
  isDemo: boolean;
  onNavigate: (section: string) => void;
};

export default function GrowthGuide({ salesCount, productCount, projectCount, goalCount, isDemo, onNavigate }: Props) {
  const nextStep = salesCount === 0
    ? {
        title: 'Regista as tuas primeiras vendas',
        detail: 'Importa as vendas da tua loja para começares a acompanhar o crescimento.',
        action: 'Adicionar vendas',
        section: 'Commerce',
      }
    : productCount === 0
      ? {
          title: 'Adiciona produtos à tua loja',
          detail: 'Uma loja com produtos definidos está pronta para começar a vender.',
          action: 'Adicionar produtos',
          section: 'Commerce',
        }
      : {
          title: 'Melhora a tua loja',
          detail: 'Revê o site e torna mais fácil aos visitantes encontrar e comprar os teus produtos.',
          action: 'Editar loja',
          section: 'Website Studio',
        };

  return (
    <section aria-labelledby="growth-guide-title" className="ember-growth-guide mb-5 overflow-hidden rounded-2xl border border-[#789b80]/20 bg-gradient-to-br from-[#121914] via-[#101311] to-[#0d100e]">
      <div className="px-4 pt-4 text-center md:pt-5">
        <div className="flex items-center justify-center gap-2 text-[9px] font-semibold uppercase tracking-[.16em] text-[#a7c2aa]"><Sparkles size={12}/> EMBER AI</div>
        <h2 id="growth-guide-title" className="mt-1 text-base font-medium tracking-tight text-[#edf2ed] md:text-lg">O crescimento do teu negócio</h2>
        <p className="mt-1 text-[10px] text-neutral-400">A tua árvore cresce contigo.</p>
      </div>
      <div className="ember-growth-guide-tree px-3 pt-1 md:px-5">
        <GrowthTree salesCount={salesCount} projectCount={projectCount} goalCount={goalCount}/>
      </div>
      <div className="mx-3 mb-3 flex items-center justify-between gap-3 rounded-xl border border-white/[.07] bg-black/20 px-3 py-2.5 md:mx-5 md:mb-4 md:px-4">
        <div className="min-w-0">
          <div className="text-[8px] font-semibold uppercase tracking-[.14em] text-[#a7c2aa]">Próximo passo</div>
          <h3 className="mt-0.5 text-[11px] font-medium text-white md:text-xs">{nextStep.title}</h3>
          <p className="mt-0.5 text-[9px] leading-4 text-neutral-400">{nextStep.detail}</p>
          {isDemo && <p className="mt-1 text-[8px] text-amber-300/80">Estás a ver dados de demonstração.</p>}
        </div>
        <button onClick={() => onNavigate(nextStep.section)} className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#dce9de] px-2.5 py-2 text-[9px] font-semibold text-[#142018] transition hover:bg-white md:px-3">{nextStep.action}<ArrowRight size={11}/></button>
      </div>
    </section>
  );
}
