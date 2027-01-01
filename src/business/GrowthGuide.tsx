import React from 'react';
import { ArrowRight, BarChart3, Globe2, Megaphone, Sparkles, Target } from 'lucide-react';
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
  const steps = [
    {
      id: 'website',
      title: 'Prepara uma loja pronta para vender',
      detail: 'Revê a página inicial, os produtos, os preços e os contactos para transmitir confiança.',
      action: 'Abrir Website Studio',
      section: 'Website Studio',
      icon: Globe2,
      priority: 'Base do negócio',
    },
    {
      id: 'sales',
      title: salesCount === 0 ? 'Liga os dados das tuas vendas' : 'Percebe o que está a gerar receita',
      detail: salesCount === 0
        ? 'Importa um CSV de encomendas ou liga uma integração para identificar tendências e oportunidades.'
        : `Analisa os teus ${salesCount} registos de venda e ${productCount} produtos para descobrir padrões.`,
      action: salesCount === 0 ? 'Importar vendas' : 'Ver análise',
      section: salesCount === 0 ? 'Commerce' : 'Analytics',
      icon: BarChart3,
      priority: salesCount === 0 ? 'Necessário para analisar' : 'Usa os teus dados',
    },
    {
      id: 'marketing',
      title: 'Atrai visitantes certos',
      detail: 'Prepara uma campanha simples para levar pessoas interessadas aos produtos certos.',
      action: 'Preparar divulgação',
      section: 'Ads Studio',
      icon: Megaphone,
      priority: 'Próxima fase',
    },
  ];

  const first = salesCount === 0 ? steps[1] : steps[0];
  const ordered = salesCount === 0 ? [steps[1], steps[0], steps[2]] : steps;

  return (
    <section aria-labelledby="growth-guide-title" className="ember-growth-guide mb-5 overflow-hidden rounded-2xl border border-[#789b80]/20 bg-gradient-to-br from-[#121914] via-[#101311] to-[#0d100e]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[.07] px-4 py-3.5 md:px-5">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[9px] font-semibold uppercase tracking-[.18em] text-[#a7c2aa]"><Sparkles size={12}/> EMBER AI <span className="text-neutral-600">/</span> GUIA DE CRESCIMENTO</div>
          <h2 id="growth-guide-title" className="mt-1 text-base font-medium tracking-tight text-[#edf2ed] md:text-lg">O que deves fazer agora</h2>
          <p className="mt-0.5 text-[10px] leading-4 text-neutral-400">O teu próximo passo, acompanhado pela evolução da tua árvore.</p>
        </div>
        <div className="shrink-0 rounded-full border border-[#789b80]/20 bg-[#789b80]/[.07] px-2.5 py-1 text-[9px] text-[#b8cdbb]">{salesCount ? `${salesCount} vendas` : 'A começar'}</div>
      </div>
      <div className="ember-growth-guide-tree px-3 pt-2 md:px-4">
        <GrowthTree salesCount={salesCount} projectCount={projectCount} goalCount={goalCount}/>
      </div>
      <div className="grid gap-2.5 px-3 pb-3 md:grid-cols-[.9fr_1.1fr] md:px-4 md:pb-4">
        <div className="rounded-xl border border-[#789b80]/20 bg-[#789b80]/[.07] p-3">
          <div className="flex items-center gap-1.5 text-[8px] font-semibold uppercase tracking-[.15em] text-[#a7c2aa]"><Target size={11}/> PRIORIDADE AGORA</div>
          <h3 className="mt-2 text-sm font-medium leading-snug text-white">{first.title}</h3>
          <p className="mt-1.5 text-[10px] leading-4 text-neutral-300">{first.detail}</p>
          <button onClick={() => onNavigate(first.section)} className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-[#dce9de] px-3 py-2 text-[10px] font-semibold text-[#142018] transition hover:bg-white">{first.action}<ArrowRight size={12}/></button>
          {isDemo && <p className="mt-2 text-[9px] leading-4 text-amber-300/80">Dados de demonstração — liga dados reais para recomendações específicas.</p>}
        </div>
        <div className="grid gap-2 sm:grid-cols-2 md:grid-cols-1">
          {ordered.map((step, index) => {
            const Icon = step.icon;
            const done = step.id === 'sales' && salesCount > 0;
            return <div key={step.id} className="flex items-start gap-2.5 rounded-xl border border-white/[.07] bg-black/20 p-2.5">
              <div className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-[#789b80]/15 bg-[#789b80]/[.08] text-[#a7c2aa]"><Icon size={13}/></div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5"><span className="text-[8px] uppercase tracking-wider text-neutral-500">0{index+1} · {step.priority}</span>{done&&<span className="text-[8px] text-[#9fc5a3]">Dados ligados</span>}</div>
                <h4 className="mt-0.5 text-[10px] font-medium text-neutral-100">{step.title}</h4>
                <p className="mt-0.5 text-[9px] leading-4 text-neutral-400">{step.detail}</p>
                <button onClick={() => onNavigate(step.section)} className="mt-1 inline-flex items-center gap-1 text-[9px] font-medium text-[#b9d0bd] hover:text-white">{step.action}<ArrowRight size={10}/></button>
              </div>
            </div>;
          })}
        </div>
      </div>
    </section>
  );
}
