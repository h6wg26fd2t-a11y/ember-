import React from 'react';
import { Sparkles } from 'lucide-react';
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
        <GrowthTree salesCount={salesCount} projectCount={projectCount} goalCount={goalCount} nextStep={nextStep} isDemo={isDemo} onNavigate={onNavigate}/>
      </div>
    </section>
  );
}
