import React, { useEffect, useState } from 'react';
import { api, type BusinessAIRecommendation } from '../lib/api.ts';
import GrowthTree from './GrowthTree.tsx';

type Props = {
  salesCount: number;
  projectCount: number;
  goalCount: number;
  isDemo: boolean;
  onNavigate: (section: string) => void;
  compact?: boolean;
  showNextStep?: boolean;
  projectId?: string;
};

export default function GrowthGuide({ salesCount, projectCount, goalCount, isDemo, onNavigate, compact = false, showNextStep = true, projectId }: Props) {
  const [aiRecommendation,setAiRecommendation]=useState<BusinessAIRecommendation|null>(null);
  const [aiBusy,setAiBusy]=useState(false);
  const [aiError,setAiError]=useState('');
  useEffect(()=>{
    let active=true;
    setAiRecommendation(null);setAiError('');
    if(!compact||isDemo||!projectId)return()=>{active=false;};
    setAiBusy(true);
    api.getBusinessAutomation(projectId).then(async result=>{
      if(!active)return;
      if(result.automation.aiRecommendation){setAiRecommendation(result.automation.aiRecommendation);return;}
      const generated=await api.generateBusinessAIRecommendation(projectId);
      if(active)setAiRecommendation(generated.recommendation);
    }).catch(error=>{
      if(active)setAiError(error instanceof Error?error.message:'A recomendação IA está temporariamente indisponível.');
    }).finally(()=>{if(active)setAiBusy(false);});
    return()=>{active=false;};
  },[compact,isDemo,projectId]);
  async function decideAIRecommendation(status:'approved'|'dismissed'){
    if(!aiRecommendation||!projectId||aiBusy)return;
    setAiBusy(true);setAiError('');
    try{
      const result=await api.decideBusinessAIRecommendation(aiRecommendation.id,status,projectId);
      setAiRecommendation(result.recommendation);
    }catch(error){setAiError(error instanceof Error?error.message:'Não foi possível guardar a decisão.');}
    finally{setAiBusy(false);}
  }
  async function regenerateAIRecommendation(){
    if(!projectId||aiBusy)return;
    setAiBusy(true);setAiError('');
    try{const result=await api.generateBusinessAIRecommendation(projectId);setAiRecommendation(result.recommendation);}
    catch(error){setAiError(error instanceof Error?error.message:'Não foi possível gerar uma nova recomendação.');}
    finally{setAiBusy(false);}
  }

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

  const aiActionSection=aiRecommendation?.actionType==='draft_campaign'?'Ads Studio':aiRecommendation?.actionType==='review_orders'?'Orders':aiRecommendation?.actionType==='review_stock'?'Commerce':'Website Studio';

  if (compact) return (
    <div className="ember-overview-next-action">
      {aiRecommendation ? <>
        <span className="ember-overview-next-action-label">RECOMENDAÇÃO DA EMBER AI</span>
        <strong className="ember-overview-next-action-title">{aiRecommendation.title}</strong>
        <p className="mt-2 max-w-2xl text-[11px] leading-5 text-neutral-400">{aiRecommendation.evidence}</p>
        <p className="mt-2 max-w-2xl text-[11px] leading-5 text-neutral-300">{aiRecommendation.recommendation}</p>
        <div className="mt-2 text-[10px] text-neutral-500">Próxima ação: {aiRecommendation.nextAction}</div>
        {aiRecommendation.actionPayload.draftTitle&&<div className="mt-3 rounded-lg border border-white/[.07] bg-black/20 p-3"><div className="text-[9px] uppercase tracking-wider text-neutral-600">Rascunho preparado para revisão</div><div className="mt-1 text-[11px] font-medium text-neutral-200">{aiRecommendation.actionPayload.draftTitle}</div>{aiRecommendation.actionPayload.draftBody&&<p className="mt-1 text-[10px] leading-5 text-neutral-400">{aiRecommendation.actionPayload.draftBody}</p>}{aiRecommendation.actionPayload.channel&&<div className="mt-1 text-[9px] text-neutral-600">Canal sugerido: {aiRecommendation.actionPayload.channel}</div>}</div>}
        <div className="mt-2 text-[9px] text-neutral-600">Métrica: {aiRecommendation.metric} · Confiança {aiRecommendation.confidence==='high'?'alta':aiRecommendation.confidence==='medium'?'média':'baixa'}</div>
        {aiRecommendation.status==='pending' ? <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" disabled={aiBusy} onClick={()=>void decideAIRecommendation('approved')} className="rounded-lg border border-white/15 bg-white/[.08] px-3 py-2 text-[10px] font-medium text-white hover:bg-white/[.12] disabled:opacity-40">{aiBusy?'A guardar…':'Aprovar plano'}</button>
          <button type="button" disabled={aiBusy} onClick={()=>void decideAIRecommendation('dismissed')} className="rounded-lg border border-white/[.08] px-3 py-2 text-[10px] text-neutral-400 hover:text-white disabled:opacity-40">Recusar</button>
        </div> : aiRecommendation.status==='approved' ? <div className="mt-3 flex flex-wrap items-center gap-3"><p className="text-[10px] text-[#a9c5ae]">Plano aprovado. Pronto para preparar.</p><button type="button" onClick={()=>onNavigate(aiActionSection)} className="text-[10px] font-medium text-neutral-200 underline underline-offset-2">Abrir {aiActionSection}</button></div> : aiRecommendation.status==='prepared' ? <div className="mt-3 flex flex-wrap items-center gap-3"><p className="text-[10px] text-[#a9c5ae]">Rascunho guardado no Ads Studio. Ainda não foi publicado.</p><button type="button" onClick={()=>onNavigate('Ads Studio')} className="text-[10px] font-medium text-neutral-200 underline underline-offset-2">Rever rascunho</button></div> : <div className="mt-3 flex flex-wrap items-center gap-2"><span className="text-[10px] text-neutral-500">Recomendação recusada.</span><button type="button" disabled={aiBusy} onClick={()=>void regenerateAIRecommendation()} className="text-[10px] font-medium text-neutral-200 underline underline-offset-2">Gerar outra</button></div>}
      </> : <>
        <span className="ember-overview-next-action-label">PRÓXIMO PASSO</span>
        <strong className="ember-overview-next-action-title">{nextStep.title}</strong>
        <button type="button" onClick={() => onNavigate(nextStep.section)}>{nextStep.action}<span aria-hidden="true"> →</span></button>
        {aiBusy&&<p className="mt-2 text-[9px] text-neutral-600">A EMBER está a analisar o teu negócio para preparar uma recomendação.</p>}
        {aiError&&<p className="mt-2 text-[9px] text-neutral-600">{aiError}</p>}
      </>}
      {aiRecommendation&&aiError&&<p role="status" className="mt-2 text-[9px] text-neutral-600">{aiError}</p>}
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
