import React from 'react';
import { ArrowRight, BarChart3, Globe2, Megaphone, Package, Sparkles, Target } from 'lucide-react';

type Props = {
  salesCount: number;
  productCount: number;
  isDemo: boolean;
  onNavigate: (section: string) => void;
};

export default function GrowthGuide({ salesCount, productCount, isDemo, onNavigate }: Props) {
  const steps = [
    {
      id: 'website',
      title: 'Prepara uma loja pronta para vender',
      detail: 'Revê a página inicial, os produtos, os preços e os contactos. Uma loja clara ajuda os visitantes a confiar e comprar.',
      action: 'Abrir Website Studio',
      section: 'Website Studio',
      icon: Globe2,
      priority: salesCount === 0 ? 'Começa aqui' : 'Base do negócio',
    },
    {
      id: 'sales',
      title: salesCount === 0 ? 'Liga os dados das tuas vendas' : 'Percebe o que está a gerar receita',
      detail: salesCount === 0
        ? 'Importa um CSV de encomendas ou liga uma integração para a EMBER identificar produtos fortes, tendências e oportunidades reais.'
        : `Já tens ${salesCount} registos de venda e ${productCount} produtos identificados nos dados. Abre a análise para descobrir padrões e decidir onde atuar.`,
      action: salesCount === 0 ? 'Importar vendas' : 'Ver análise',
      section: salesCount === 0 ? 'Commerce' : 'Analytics',
      icon: BarChart3,
      priority: salesCount === 0 ? 'Necessário para analisar' : 'Usa os teus dados',
    },
    {
      id: 'marketing',
      title: 'Atrai visitantes certos',
      detail: 'Depois de reveres a loja, prepara uma campanha simples para levar pessoas interessadas aos produtos certos.',
      action: 'Preparar divulgação',
      section: 'Ads Studio',
      icon: Megaphone,
      priority: 'Próxima fase',
    },
  ];

  const first = salesCount === 0 ? steps[1] : steps[0];
  const ordered = salesCount === 0 ? [steps[1], steps[0], steps[2]] : steps;

  return (
    <section aria-labelledby="growth-guide-title" className="mb-7 overflow-hidden rounded-2xl border border-[#789b80]/20 bg-gradient-to-br from-[#121914] via-[#101311] to-[#0d100e]">
      <div className="border-b border-white/[.07] px-5 py-5 md:px-7">
        <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[.2em] text-[#a7c2aa]"><Sparkles size={14}/> EMBER AI <span className="text-neutral-600">/</span> GUIA DE CRESCIMENTO</div>
        <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
          <div><h2 id="growth-guide-title" className="text-xl font-medium tracking-tight text-[#edf2ed] md:text-2xl">O que deves fazer agora</h2><p className="mt-1 max-w-xl text-xs leading-5 text-neutral-400">Um plano prático, por ordem de prioridade. Avança passo a passo — a dashboard mantém os teus dados à vista.</p></div>
          <div className="rounded-full border border-[#789b80]/20 bg-[#789b80]/[.07] px-3 py-1.5 text-[10px] text-[#b8cdbb]">{salesCount ? `${salesCount} vendas analisáveis` : 'A preparar o negócio'}</div>
        </div>
      </div>
      <div className="grid gap-3 p-4 md:grid-cols-[.9fr_1.1fr] md:p-5">
        <div className="rounded-xl border border-[#789b80]/20 bg-[#789b80]/[.07] p-4 md:p-5">
          <div className="flex items-center gap-2 text-[9px] font-semibold uppercase tracking-[.17em] text-[#a7c2aa]"><Target size={13}/> PRIORIDADE AGORA</div>
          <h3 className="mt-4 text-lg font-medium leading-snug text-white">{first.title}</h3>
          <p className="mt-2 text-xs leading-6 text-neutral-300">{first.detail}</p>
          <button onClick={() => onNavigate(first.section)} className="mt-5 inline-flex items-center gap-2 rounded-lg bg-[#dce9de] px-4 py-2.5 text-xs font-semibold text-[#142018] transition hover:bg-white">{first.action}<ArrowRight size={14}/></button>
          {isDemo && <p className="mt-3 text-[10px] leading-4 text-amber-300/80">Estás a ver dados de demonstração. Liga dados reais para recomendações baseadas no teu negócio.</p>}
        </div>
        <div className="space-y-2">
          {ordered.map((step, index) => {
            const Icon = step.icon;
            const done = step.id === 'sales' && salesCount > 0;
            return <div key={step.id} className="flex items-start gap-3 rounded-xl border border-white/[.07] bg-black/20 p-3.5">
              <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-[#789b80]/15 bg-[#789b80]/[.08] text-[#a7c2aa]"><Icon size={16}/></div>
              <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><span className="text-[9px] uppercase tracking-wider text-neutral-500">0{index+1} · {step.priority}</span>{done&&<span className="text-[9px] text-[#9fc5a3]">Dados ligados</span>}</div><h4 className="mt-1 text-xs font-medium text-neutral-100">{step.title}</h4><p className="mt-1 text-[11px] leading-5 text-neutral-400">{step.detail}</p><button onClick={() => onNavigate(step.section)} className="mt-2 inline-flex items-center gap-1.5 text-[10px] font-medium text-[#b9d0bd] hover:text-white">{step.action}<ArrowRight size={11}/></button></div>
            </div>;
          })}
        </div>
      </div>
    </section>
  );
}
