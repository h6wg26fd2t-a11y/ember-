import React from 'react';
import GrowthTree from './GrowthTree.tsx';

type Props = {
  salesCount: number;
  projectCount: number;
  goalCount: number;
  isDemo: boolean;
  onNavigate: (section: string) => void;
  compact?: boolean;
  showNextStep?: boolean;
};

export default function GrowthGuide({ salesCount, projectCount, goalCount, isDemo, onNavigate, compact = false, showNextStep = true }: Props) {
  const nextStep = projectCount === 0
    ? {
        title: 'Cria o teu primeiro site',
        detail: 'Começa gratuitamente: apresenta a tua marca, adiciona os teus produtos e prepara a tua loja para receber encomendas.',
        action: 'Criar o meu site',
        section: 'Website Studio',
      }
    : salesCount === 0
      ? {
          title: 'Prepara a tua loja para a primeira venda',
          detail: 'Revê os produtos e os detalhes da tua loja. Quando estiver pronta, publica o site e começa a chegar aos teus primeiros clientes.',
          action: 'Continuar a minha loja',
          section: 'Website Studio',
        }
      : {
          title: 'Acompanha as tuas vendas',
          detail: 'Consulta as encomendas e os resultados da tua loja para perceberes o que está a funcionar.',
          action: 'Ver vendas',
          section: 'Commerce',
        };

  if (compact) return (
    <div className="ember-overview-next-action">
      <div className="ember-overview-next-action-label">O TEU PRÓXIMO PASSO</div>
      <div className="ember-overview-next-action-title">{nextStep.title}</div>
      <p>{nextStep.detail}</p>
      {isDemo && <span className="ember-overview-next-action-note">Dados de demonstração</span>}
      <button type="button" onClick={() => onNavigate(nextStep.section)}>{nextStep.action}<span aria-hidden="true"> →</span></button>
    </div>
  );

  return (
    <section aria-labelledby="growth-guide-title" className="ember-growth-guide mb-5 overflow-hidden rounded-2xl border border-white/[.08] bg-[#101311]">
      <div className="px-4 pt-4 text-left md:px-5 md:pt-5">
        <h2 id="growth-guide-title" className="text-base font-medium tracking-tight text-[#edf2ed] md:text-lg">Da primeira ideia à primeira venda</h2>
        <p className="mt-1 text-[10px] text-neutral-500">Um caminho simples para fazer crescer o teu negócio.</p>
      </div>
      <div className="ember-growth-guide-tree px-3 pt-1 md:px-5">
        <GrowthTree salesCount={salesCount} projectCount={projectCount} goalCount={goalCount} nextStep={nextStep} isDemo={isDemo} onNavigate={onNavigate} showNextStep={showNextStep}/>
      </div>
    </section>
  );
}
