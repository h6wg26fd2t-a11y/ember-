import React, { useEffect, useMemo, useState } from 'react';
import { api, type BusinessAIRecommendation } from '../lib/api.ts';
import { Megaphone, Sparkles, Eye, Copy, CheckCircle2, ImagePlus, Target, Globe2, Film, Clapperboard, Download, WandSparkles } from 'lucide-react';

type Goal = 'sales' | 'traffic' | 'awareness';
export default function AdsStudio({ businessName, websiteUrl, workspaceId, projectId }: { businessName: string; websiteUrl?: string; workspaceId?: string; projectId?: string }) {
  const [product,setProduct]=useState('');
  const [audience,setAudience]=useState('');
  const [offer,setOffer]=useState('');
  const [goal,setGoal]=useState<Goal>('sales');
  const [platform,setPlatform]=useState('Instagram e Facebook');
  const [tone,setTone]=useState('Premium e direto');
  const [campaign,setCampaign]=useState<{headline:string;body:string;cta:string;hashtags?:string[];creativeDirection?:string}|null>(null);
  const [approvedRecommendation,setApprovedRecommendation]=useState<BusinessAIRecommendation|null>(null);
  const [copyGenerating,setCopyGenerating]=useState(false);
  const [copyError,setCopyError]=useState('');
  const [draftLoading,setDraftLoading]=useState(true);
  const storageKey='ember-ad-draft-'+(workspaceId||'local')+'-'+(projectId||'default');
  useEffect(()=>{let active=true;setApprovedRecommendation(null);setDraftLoading(true);const restore=(draft:any)=>{if(!draft||typeof draft!=='object')return;setProduct(typeof draft.product==='string'?draft.product:'');setAudience(typeof draft.audience==='string'?draft.audience:'');setOffer(typeof draft.offer==='string'?draft.offer:'');if(['sales','traffic','awareness'].includes(draft.goal))setGoal(draft.goal);if(typeof draft.platform==='string')setPlatform(draft.platform);if(typeof draft.tone==='string')setTone(draft.tone);if(draft.campaign&&typeof draft.campaign==='object')setCampaign(draft.campaign);if(draft.videoBrief&&typeof draft.videoBrief==='object')setVideoBrief(draft.videoBrief);};try{restore(JSON.parse(localStorage.getItem(storageKey)||'null'));}catch{/* Ignore invalid local campaign cache. */}if(workspaceId){api.getBusinessMarketingDraft(projectId).then(result=>{if(active&&result.draft)restore(result.draft);}).catch(()=>{/* Local draft remains available when cloud sync is offline. */}).finally(()=>{if(active)setDraftLoading(false);});api.getBusinessAutomation(projectId).then(result=>{const recommendation=result.automation.aiRecommendation;if(active&&recommendation?.status==='approved'&&recommendation.actionType==='draft_campaign')setApprovedRecommendation(recommendation);}).catch(()=>{/* Recommendation is optional; the existing campaign draft remains available. */});}else setDraftLoading(false);return()=>{active=false;};},[storageKey,workspaceId,projectId]);
  const [imageDataUrl,setImageDataUrl]=useState('');
  const [imageError,setImageError]=useState('');
  const [imageGenerating,setImageGenerating]=useState(false);
  const [imageCostConfirmed,setImageCostConfirmed]=useState(false);
  const [generatedImageError,setGeneratedImageError]=useState('');
  const [inspirationUrl,setInspirationUrl]=useState('');
  const [saved,setSaved]=useState(false);
  const [copied,setCopied]=useState(false);
  const [mode,setMode]=useState<'image'|'video'>('image');
  const [videoStyle,setVideoStyle]=useState('Cinematográfico premium');
  const [videoFormat,setVideoFormat]=useState('9:16 · Reels / TikTok / Stories');
  const [videoDuration,setVideoDuration]=useState('15 segundos');
  const [videoHook,setVideoHook]=useState('Mostrar o produto logo nos primeiros 2 segundos');
  const [videoBrief,setVideoBrief]=useState<{title:string;scenes:{time:string;visual:string;voice:string}[];prompt:string}|null>(null);
  const [videoCopied,setVideoCopied]=useState(false);
  const [videoCostConfirmed,setVideoCostConfirmed]=useState(false);
  const [videoGenerating,setVideoGenerating]=useState(false);
  const [videoError,setVideoError]=useState('');
  const [generatedVideoUrl,setGeneratedVideoUrl]=useState('');
  const generateVideoBrief=()=>{
    const brand=businessName.trim()||'a marca';
    const subject=product.trim()||brand;
    const audienceText=audience.trim()||'pessoas que valorizam qualidade e design';
    const offerText=offer.trim();
    const scenes=[
      {time:'0–2 s · Gancho',visual:videoHook+'. Plano visual forte de '+subject+', composição cuidada e movimento de câmara suave.',voice:'Há escolhas que dizem tudo sobre ti.'},
      {time:'2–6 s · Produto',visual:'Close-ups cinematográficos dos detalhes, textura e utilização real de '+subject+'. Iluminação de estúdio e profundidade de campo.',voice:'Descobre '+subject+' da '+brand+'.'},
      {time:'6–11 s · Valor',visual:'Mostrar o benefício principal em contexto, com cortes elegantes e identidade visual consistente.',voice:offerText||'Criado para fazer parte do teu dia a dia.'},
      {time:'11–15 s · Ação',visual:'Plano final limpo com produto, espaço para logótipo e chamada à ação. Terminar sem elementos visuais excessivos.',voice:goal==='sales'?'Encomenda agora.':goal==='traffic'?'Visita o nosso website.':'Conhece a marca.'}
    ];
    const prompt='Criar um anúncio de vídeo '+videoDuration+' para '+brand+', a promover '+subject+'. Público: '+audienceText+'. Estilo: '+videoStyle+'. Formato: '+videoFormat+'. Objetivo: '+goal+'. Identidade visual: respeitar o logótipo, cores e estética da marca; manter o produto fiel à imagem de referência, sem alterar embalagem, proporções ou detalhes. Direção: '+scenes.map(s=>s.time+': '+s.visual+' Locução: '+s.voice).join(' ')+' Música e som adequados à marca, edição profissional, texto legível e chamada à ação no final. Evitar texto inventado, marcas de água e deformações do produto.';
    setVideoBrief({title:'Vídeo de '+subject,scenes,prompt});
    setVideoCopied(false);
  };
  const copyVideoPrompt=async()=>{if(!videoBrief)return;try{await navigator.clipboard.writeText(videoBrief.prompt);setVideoCopied(true);window.setTimeout(()=>setVideoCopied(false),1800)}catch{}};
  const generateActualVideo=async()=>{
    if(!videoBrief||!videoCostConfirmed||videoGenerating)return;
    setVideoGenerating(true);setVideoError('');
    if(generatedVideoUrl)URL.revokeObjectURL(generatedVideoUrl);
    setGeneratedVideoUrl('');
    try{
      const duration=Number(videoDuration.split(' ')[0]);
      const aspectRatio=videoFormat.startsWith('9:16')?'9:16':'16:9';
      const prompt=[
        'Create a polished commercial video advertisement for a real brand.',
        videoBrief.prompt,
        'Make the spoken voiceover European Portuguese (Portugal), with natural pronunciation. Keep any on-screen text minimal, correctly spelled and legible.',
        'Create one continuous coherent ad, not a storyboard or a montage of unrelated shots. 720p, '+duration+' seconds, aspect ratio '+aspectRatio+'.',
        'Use realistic product details. Do not invent brand logos, claims, prices or product features.'
      ].join('\n\n');
      const result=await api.generateBusinessAdVideo({prompt,duration,aspectRatio,confirmCost:true,imageDataUrl:imageDataUrl||undefined,inspirationUrl:inspirationUrl.trim()||undefined});
      const binary=atob(result.videoData);
      const bytes=new Uint8Array(binary.length);
      for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
      const url=URL.createObjectURL(new Blob([bytes],{type:result.mimeType||'video/mp4'}));
      setGeneratedVideoUrl(url);
    }catch(error){
      setVideoError(error instanceof Error?error.message:'Não foi possível gerar o vídeo. Tenta novamente mais tarde.');
    }finally{setVideoGenerating(false);}
  };
  const downloadVideoBrief=()=>{if(!videoBrief)return;const textContent=videoBrief.title+'\\n\\n'+videoBrief.prompt+'\\n\\n'+videoBrief.scenes.map(s=>s.time+'\\n'+s.visual+'\\nLocução: '+s.voice).join('\\n\\n');const blob=new Blob([textContent],{type:'text/plain;charset=utf-8'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='ember-video-brief.txt';a.click();URL.revokeObjectURL(url);};
  const generateActualImage=async()=>{
    if(!product.trim()||!imageCostConfirmed||imageGenerating)return;
    setImageGenerating(true);setGeneratedImageError('');
    try{
      const prompt=[
        'Create a premium, photorealistic advertising image for a real ecommerce brand.',
        'Brand: '+(businessName||'the brand')+'. Product: '+product+'. Audience: '+(audience||'style-conscious customers')+'. Offer: '+(offer||'no specific offer')+'.',
        'Visual direction: '+tone+'. Campaign objective: '+goal+'. Platform: '+platform+'.',
        'Create a polished commercial campaign visual with strong art direction, beautiful lighting, realistic materials, professional composition and a clear focal point.',
        'If a reference product image is supplied, preserve the exact product design, proportions, packaging, colours and details. Do not invent logos, prices, claims or product features.',
        'Avoid gibberish typography. Leave clean negative space for campaign copy to be added by the ad layout. No watermarks.',
        'Aspect ratio: '+(platform==='Instagram e Facebook'?'4:5':platform==='TikTok Ads'?'9:16':'16:9')+'.'
      ].join(' ');
      const aspectRatio=platform==='Instagram e Facebook'?'4:5':platform==='TikTok Ads'?'9:16':'16:9';
      const result=await api.generateBusinessAdImage({prompt,aspectRatio,confirmCost:true,imageDataUrl:imageDataUrl||undefined});
      setImageDataUrl(result.imageDataUrl);
      setSaved(false);
    }catch(error){setGeneratedImageError(error instanceof Error?error.message:'Não foi possível gerar a imagem. Tenta novamente mais tarde.');}
    finally{setImageGenerating(false);}
  };
  const generate=async()=>{
    if(!product.trim()||copyGenerating)return;
    setCopyGenerating(true);setCopyError('');
    try{
      const result=await api.generateBusinessAdCopy({businessName,product,audience,offer,goal,platform,tone});
      setCampaign(result.copy);setSaved(false);
    }catch(error){setCopyError(error instanceof Error?error.message:'Não foi possível gerar o anúncio com IA.');}
    finally{setCopyGenerating(false);}
  };
  const handleImageChange=(file?:File)=>{setImageError('');if(!file){setImageDataUrl('');return;}if(!file.type.startsWith('image/')){setImageError('Escolhe um ficheiro de imagem.');return;}if(file.size>1_500_000){setImageError('A imagem deve ter no máximo 1,5 MB.');return;}const reader=new FileReader();reader.onload=()=>{if(typeof reader.result==='string'){setImageDataUrl(reader.result);setSaved(false);}};reader.onerror=()=>setImageError('Não foi possível ler a imagem. Tenta novamente.');reader.readAsDataURL(file);};
  const draft=useMemo(()=>({businessName,product,audience,offer,goal,platform,tone,campaign,imageDataUrl,updatedAt:new Date().toISOString()}),[businessName,product,audience,offer,goal,platform,tone,campaign,imageDataUrl]);
  const save=async()=>{try{localStorage.setItem(storageKey,JSON.stringify(draft));if(workspaceId){await api.saveBusinessMarketingDraft({product,audience,offer,goal,platform,tone,campaign,videoBrief},projectId);}setSaved(true)}catch(error){setSaved(false);setCopyError(error instanceof Error?error.message:'Não foi possível guardar o rascunho na cloud.')}};
  const copy=async()=>{if(!campaign)return;try{await navigator.clipboard.writeText(campaign.headline+'\n\n'+campaign.body+'\n\n'+campaign.cta+(campaign.hashtags?.length?'\n\n'+campaign.hashtags.join(' '):''));setCopied(true);window.setTimeout(()=>setCopied(false),1800)}catch{}};
  const importApprovedRecommendation=async()=>{
    if(!approvedRecommendation||!projectId||draftLoading)return;
    const payload=approvedRecommendation.actionPayload;
    const nextProduct=payload.product||product;
    const nextAudience=payload.audience||audience;
    const nextPlatform=payload.channel==='instagram'?'Instagram e Facebook':payload.channel==='facebook'?'Facebook Ads':payload.channel==='email'?'Email':'Instagram e Facebook';
    const nextCampaign={
      headline:payload.draftTitle||approvedRecommendation.title,
      body:payload.draftBody||approvedRecommendation.recommendation,
      cta:payload.cta||'Saber mais',
      hashtags:[] as string[],
      creativeDirection:'Rascunho preparado pela EMBER AI. Revê o conteúdo, a imagem, o público e o orçamento antes de qualquer publicação.',
    };
    setProduct(nextProduct);setAudience(nextAudience);setGoal('sales');setPlatform(nextPlatform);setCampaign(nextCampaign);setMode('image');setSaved(false);setCopyError('');
    try{
      await api.saveBusinessMarketingDraft({product:nextProduct,audience:nextAudience,offer,goal:'sales',platform:nextPlatform,tone,campaign:nextCampaign,videoBrief},projectId);
      await api.markBusinessAIRecommendationPrepared(approvedRecommendation.id,projectId);
      setSaved(true);setApprovedRecommendation(null);
    }catch(error){setCopyError(error instanceof Error?error.message:'Não foi possível guardar o rascunho aprovado.');}
  };
  return <div className="space-y-6">
    <div className="flex flex-wrap gap-2 rounded-xl border border-white/[.08] bg-[#111312] p-2">
      <button onClick={()=>setMode('image')} className={'flex items-center gap-2 rounded-lg px-4 py-3 text-xs font-semibold transition '+(mode==='image'?'bg-[#315c40] text-white':'text-neutral-400 hover:bg-white/5')}><ImagePlus size={15}/> Anúncios de imagem</button>
      <button onClick={()=>setMode('video')} className={'flex items-center gap-2 rounded-lg px-4 py-3 text-xs font-semibold transition '+(mode==='video'?'bg-[#315c40] text-white':'text-neutral-400 hover:bg-white/5')}><Film size={15}/> Anúncios de vídeo com IA <span className="rounded-full bg-white/10 px-2 py-0.5 text-[9px]">NOVO</span></button>
    </div>
    {approvedRecommendation&&<section className="rounded-xl border border-[#789b80]/20 bg-[#111713] p-4 sm:p-5"><div className="text-[9px] font-semibold uppercase tracking-[.18em] text-[#9bb7a0]">Plano aprovado pela EMBER AI</div><h3 className="mt-2 text-sm font-medium text-neutral-100">{approvedRecommendation.title}</h3><p className="mt-1 text-[11px] leading-5 text-neutral-400">{approvedRecommendation.actionPayload.task}</p>{approvedRecommendation.actionPayload.draftTitle&&<p className="mt-2 text-xs text-neutral-200">{approvedRecommendation.actionPayload.draftTitle}</p>}{approvedRecommendation.actionPayload.draftBody&&<p className="mt-1 text-[11px] leading-5 text-neutral-400">{approvedRecommendation.actionPayload.draftBody}</p>}<button type="button" disabled={draftLoading} onClick={()=>void importApprovedRecommendation()} className="mt-3 rounded-lg border border-[#789b80]/30 bg-[#789b80]/[.12] px-3 py-2 text-[10px] font-medium text-[#d0e0d2] hover:bg-[#789b80]/[.18] disabled:opacity-40">Guardar como rascunho no Ads Studio</button><p className="mt-2 text-[9px] text-neutral-600">Guardar o rascunho não publica nem ativa anúncios.</p></section>}
    {mode==='video'?<>
      <div className="relative overflow-hidden rounded-[24px] border border-[#69c99a]/20 bg-gradient-to-br from-[#101713] via-[#101211] to-[#090909] p-6 sm:p-8">
        <div className="absolute -right-12 -top-20 h-64 w-64 rounded-full bg-[#69c99a]/[.08] blur-3xl"/>
        <div className="relative max-w-2xl"><div className="mb-3 flex items-center gap-2 text-[10px] uppercase tracking-[.22em] text-[#A7C2AA]"><Clapperboard size={14}/> Estúdio de vídeo EMBER AI</div><h2 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">Transforma produtos em anúncios de vídeo.</h2><p className="mt-3 max-w-xl text-sm leading-6 text-neutral-400">Cria o conceito, guião e storyboard com a identidade da marca. Prepara um briefing pronto para um motor de vídeo IA.</p></div>
      </div>
      <div className="grid gap-5 lg:grid-cols-[1fr_.9fr]">
        <section className="rounded-2xl border border-white/[.08] bg-[#111312] p-5 sm:p-6">
          <div className="mb-5 flex items-center gap-2"><WandSparkles size={16} className="text-[#8fbd9a]"/><h3 className="text-sm font-semibold">Direção criativa</h3></div>
          <div className="space-y-4">
            <label className="block text-xs text-neutral-400">Marca / produto<input value={product} onChange={e=>setProduct(e.target.value)} placeholder="Ex.: Ténis, perfume, coleção de verão…" className="mt-2 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-3 text-sm text-white outline-none focus:border-[#69c99a]/50"/></label>
            <label className="block text-xs text-neutral-400">Público-alvo<input value={audience} onChange={e=>setAudience(e.target.value)} placeholder="Quem queremos alcançar?" className="mt-2 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-3 text-sm text-white outline-none focus:border-[#69c99a]/50"/></label>
            <label className="block text-xs text-neutral-400">Oferta / mensagem principal<input value={offer} onChange={e=>setOffer(e.target.value)} placeholder="Ex.: Nova coleção, envio grátis…" className="mt-2 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-3 text-sm text-white outline-none focus:border-[#69c99a]/50"/></label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-xs text-neutral-400">Duração<select value={videoDuration} onChange={e=>setVideoDuration(e.target.value)} className="mt-2 w-full rounded-lg border border-white/10 bg-[#171918] px-3 py-3 text-xs text-white"><option>5 segundos</option><option>8 segundos</option><option>10 segundos</option><option>15 segundos</option></select></label>
              <label className="block text-xs text-neutral-400">Formato<select value={videoFormat} onChange={e=>setVideoFormat(e.target.value)} className="mt-2 w-full rounded-lg border border-white/10 bg-[#171918] px-3 py-3 text-xs text-white"><option>9:16 · Reels / TikTok / Stories</option><option>16:9 · YouTube / Site</option></select></label>
            </div>
            <label className="block text-xs text-neutral-400">Estética<select value={videoStyle} onChange={e=>setVideoStyle(e.target.value)} className="mt-2 w-full rounded-lg border border-white/10 bg-[#171918] px-3 py-3 text-xs text-white"><option>Cinematográfico premium</option><option>UGC · Natural e autêntico</option><option>Minimalista · Produto em destaque</option><option>Dinâmico · Cortes rápidos</option><option>Editorial · Moda e lifestyle</option></select></label>
            <label className="block text-xs text-neutral-400">Gancho inicial<input value={videoHook} onChange={e=>setVideoHook(e.target.value)} className="mt-2 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-3 text-sm text-white outline-none focus:border-[#69c99a]/50"/></label>
            <label className="block text-xs text-neutral-400">Link de inspiração (opcional)<input type="url" value={inspirationUrl} onChange={e=>setInspirationUrl(e.target.value)} placeholder="https://marca.com/produto ou campanha" className="mt-2 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-3 text-sm text-white outline-none focus:border-[#69c99a]/50"/><span className="mt-1 block text-[10px] text-neutral-600">A IA usa a página pública para captar estilo, cores, produto e direção criativa. Não precisa de login.</span></label>
            <label className="block text-xs text-neutral-400">Imagem de referência do produto (opcional)<input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>handleImageChange(e.target.files?.[0])} className="mt-2 block w-full cursor-pointer rounded-lg border border-white/10 bg-black/30 px-3 py-3 text-xs text-neutral-300 file:mr-3 file:rounded-md file:border-0 file:bg-[#315c40] file:px-3 file:py-2 file:text-xs file:font-semibold file:text-white"/><span className="mt-1 block text-[10px] text-neutral-600">PNG, JPG ou WebP · máximo 1,5 MB. A imagem ajuda a manter o produto visualmente consistente.</span>{imageError&&<span role="alert" className="mt-1 block text-[10px] text-red-400">{imageError}</span>}</label>
            <button onClick={generateVideoBrief} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#356c4a] px-4 py-3 text-xs font-semibold text-white transition hover:bg-[#427d58]"><Sparkles size={15}/> Criar conceito e storyboard</button>
          </div>
        </section>
        <section className="rounded-2xl border border-white/[.08] bg-[#111312] p-5 sm:p-6">
          <div className="mb-5 flex items-center justify-between"><div className="flex items-center gap-2"><Eye size={16} className="text-[#8fbd9a]"/><h3 className="text-sm font-semibold">Storyboard do anúncio</h3></div><span className="text-[9px] uppercase tracking-wider text-neutral-600">{videoDuration} · {videoFormat.split(' · ')[0]}</span></div>
          {videoBrief?<><div className="space-y-3">{videoBrief.scenes.map((scene,i)=><div key={scene.time} className="rounded-xl border border-white/[.07] bg-black/20 p-4"><div className="mb-2 flex items-center gap-2"><span className="grid h-6 w-6 place-items-center rounded-md bg-[#315c40] text-[10px] font-semibold">{i+1}</span><span className="text-[10px] font-semibold text-[#A7C2AA]">{scene.time}</span></div><p className="text-xs leading-5 text-neutral-300">{scene.visual}</p><p className="mt-2 text-[10px] text-neutral-500">Locução: {scene.voice}</p></div>)}</div><div className="mt-4 flex flex-wrap gap-2"><button onClick={copyVideoPrompt} className="flex items-center gap-2 rounded-lg bg-[#356c4a] px-4 py-2.5 text-xs font-semibold text-white">{videoCopied?<CheckCircle2 size={13}/>:<Copy size={13}/>} {videoCopied?'Prompt copiado':'Copiar prompt IA'}</button><button onClick={downloadVideoBrief} className="flex items-center gap-2 rounded-lg border border-white/10 px-4 py-2.5 text-xs text-neutral-300"><Download size={13}/> Exportar briefing</button></div>
            <div className="mt-5 rounded-xl border border-[#69c99a]/20 bg-[#0b100d] p-4">
              <p className="text-xs font-semibold text-white">Gerar o vídeo real com Gemini Omni</p>
              <p className="mt-2 text-[10px] leading-5 text-neutral-400">A Google pode cobrar esta geração diretamente à conta Gemini ligada à chave do servidor. O preço depende da tarifa e dos créditos dessa conta; a EMBER não cobra nem inicia o pedido sem a tua confirmação.</p>
              <label className="mt-3 flex items-start gap-2 text-[10px] leading-5 text-neutral-300"><input type="checkbox" checked={videoCostConfirmed} onChange={e=>setVideoCostConfirmed(e.target.checked)} className="mt-1 accent-[#69c99a]"/> Confirmo que aceito uma eventual cobrança da Google por esta geração.</label>
              <button onClick={generateActualVideo} disabled={!videoCostConfirmed||videoGenerating} className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-[#356c4a] px-4 py-3 text-xs font-semibold text-white transition hover:bg-[#427d58] disabled:cursor-not-allowed disabled:opacity-40">{videoGenerating?<><span className="h-3 w-3 animate-spin rounded-full border-2 border-white/30 border-t-white"/> A gerar vídeo… pode demorar</>:<><Film size={14}/> Gerar vídeo real</>}</button>
              {videoError&&<p role="alert" className="mt-3 text-[10px] leading-5 text-red-300">{videoError}</p>}
              {generatedVideoUrl&&<div className="mt-4"><video src={generatedVideoUrl} controls playsInline className="w-full rounded-lg bg-black"/><a href={generatedVideoUrl} download="ember-ai-ad.mp4" className="mt-3 inline-flex rounded-lg border border-white/10 px-4 py-2.5 text-xs text-neutral-200">Descarregar vídeo MP4</a></div>}
            </div>
            <details className="mt-4 rounded-lg border border-white/[.07] p-3"><summary className="cursor-pointer text-[10px] font-semibold text-neutral-300">Ver prompt completo para o motor de vídeo</summary><p className="mt-3 whitespace-pre-wrap text-[10px] leading-5 text-neutral-500">{videoBrief.prompt}</p></details></>:<div className="flex min-h-[360px] flex-col items-center justify-center rounded-xl border border-dashed border-white/10 bg-black/20 px-6 text-center"><Film size={24} className="text-neutral-600"/><p className="mt-4 text-sm text-neutral-300">O teu vídeo começa aqui.</p><p className="mt-2 max-w-xs text-xs leading-5 text-neutral-600">Define a marca, o produto e o estilo para criar um storyboard com quatro cenas.</p></div>}
        </section>
      </div>
    </>:null}
    {mode==='image'?<>

    <div className="relative overflow-hidden rounded-[24px] border border-[#69c99a]/20 bg-gradient-to-br from-[#101713] via-[#101211] to-[#090909] p-6 sm:p-8">
      <div className="absolute -right-12 -top-20 h-64 w-64 rounded-full bg-[#69c99a]/[.08] blur-3xl"/>
      <div className="relative max-w-2xl"><div className="mb-3 flex items-center gap-2 text-[10px] uppercase tracking-[.22em] text-[#A7C2AA]"><Megaphone size={14}/> EMBER Ads Studio</div><h2 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">Cria anúncios que levam clientes ao teu website.</h2><p className="mt-3 max-w-xl text-sm leading-6 text-neutral-400">Prepara a mensagem e a criatividade da campanha num só lugar. Revê tudo antes de publicar.</p></div>
    </div>
    <div className="grid gap-5 lg:grid-cols-[1fr_.9fr]">
      <section className="rounded-2xl border border-white/[.08] bg-[#111312] p-5 sm:p-6">
        <div className="mb-5 flex items-center gap-2"><Target size={16} className="text-[#8fbd9a]"/><h3 className="text-sm font-semibold">Configurar anúncio</h3></div>
        <div className="space-y-4">
          <label className="block text-xs text-neutral-400">O que queres promover?<input value={product} onChange={e=>setProduct(e.target.value)} placeholder="Ex.: Coleção primavera, serviço de consultoria…" className="mt-2 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-3 text-sm text-white outline-none focus:border-[#69c99a]/50"/></label>
          <label className="block text-xs text-neutral-400">Público-alvo<input value={audience} onChange={e=>setAudience(e.target.value)} placeholder="Ex.: Pessoas entre 20 e 35 anos interessadas em moda" className="mt-2 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-3 text-sm text-white outline-none focus:border-[#69c99a]/50"/></label>
          <label className="block text-xs text-neutral-400">Oferta ou detalhe importante<input value={offer} onChange={e=>setOffer(e.target.value)} placeholder="Ex.: Envio grátis na primeira encomenda" className="mt-2 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-3 text-sm text-white outline-none focus:border-[#69c99a]/50"/></label>
          <div className="grid gap-3 sm:grid-cols-2"><label className="block text-xs text-neutral-400">Objetivo<select value={goal} onChange={e=>setGoal(e.target.value as Goal)} className="mt-2 w-full rounded-lg border border-white/10 bg-[#171918] px-3 py-3 text-xs text-white"><option value="sales">Gerar vendas</option><option value="traffic">Levar visitas ao website</option><option value="awareness">Aumentar reconhecimento</option></select></label><label className="block text-xs text-neutral-400">Canal<select value={platform} onChange={e=>setPlatform(e.target.value)} className="mt-2 w-full rounded-lg border border-white/10 bg-[#171918] px-3 py-3 text-xs text-white"><option>Instagram e Facebook</option><option>Google Ads</option><option>TikTok Ads</option></select></label></div>
          <label className="block text-xs text-neutral-400">Link de inspiração (opcional)<input type="url" value={inspirationUrl} onChange={e=>setInspirationUrl(e.target.value)} placeholder="https://marca.com/produto ou campanha" className="mt-2 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-3 text-sm text-white outline-none focus:border-[#69c99a]/50"/><span className="mt-1 block text-[10px] text-neutral-600">Cola um link público de uma marca, produto ou campanha para orientar a criatividade da IA.</span></label>
          <label className="block text-xs text-neutral-400">Imagem do anúncio <input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>handleImageChange(e.target.files?.[0])} className="mt-2 block w-full cursor-pointer rounded-lg border border-white/10 bg-black/30 px-3 py-3 text-xs text-neutral-300 file:mr-3 file:rounded-md file:border-0 file:bg-[#315c40] file:px-3 file:py-2 file:text-xs file:font-semibold file:text-white"/><span className="mt-1 block text-[10px] text-neutral-600">PNG, JPG ou WebP · máximo 1,5 MB. A imagem fica neste dispositivo.</span>{imageError&&<span role="alert" className="mt-1 block text-[10px] text-red-400">{imageError}</span>}</label>
          <label className="block text-xs text-neutral-400">Estilo de comunicação<select value={tone} onChange={e=>setTone(e.target.value)} className="mt-2 w-full rounded-lg border border-white/10 bg-[#171918] px-3 py-3 text-xs text-white"><option>Premium e direto</option><option>Descontraído</option></select></label>
          <div className="rounded-xl border border-[#69c99a]/20 bg-[#0b100d] p-4">
            <p className="text-xs font-semibold text-white">Criar imagem publicitária com IA</p>
            <p className="mt-1 text-[10px] leading-5 text-neutral-400">Gera uma criatividade original com Gemini, usando a imagem de referência se adicionaste uma.</p>
            <label className="mt-3 flex items-start gap-2 text-[10px] leading-5 text-neutral-300"><input type="checkbox" checked={imageCostConfirmed} onChange={e=>setImageCostConfirmed(e.target.checked)} className="mt-1 accent-[#69c99a]"/> Aceito uma eventual cobrança da Google pela geração da imagem.</label>
            <button onClick={generateActualImage} disabled={!product.trim()||!imageCostConfirmed||imageGenerating} className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-[#356c4a] px-4 py-3 text-xs font-semibold text-white disabled:opacity-40">{imageGenerating?'A gerar imagem…':'Gerar imagem com IA'}</button>
            {generatedImageError&&<p role="alert" className="mt-2 text-[10px] text-red-300">{generatedImageError}</p>}
          </div>
          <button onClick={generate} disabled={!product.trim()||copyGenerating} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#356c4a] px-4 py-3 text-xs font-semibold text-white transition hover:bg-[#427d58] disabled:cursor-not-allowed disabled:opacity-40"><Sparkles size={15}/> {copyGenerating?'A criar com Gemini…':'Gerar anúncio com IA'}</button>{copyError&&<p role="alert" className="text-[10px] text-red-300">{copyError}</p>}
        </div>
      </section>
      <section className="rounded-2xl border border-white/[.08] bg-[#111312] p-5 sm:p-6">
        <div className="mb-5 flex items-center justify-between"><div className="flex items-center gap-2"><Eye size={16} className="text-[#8fbd9a]"/><h3 className="text-sm font-semibold">Pré-visualização</h3></div><span className="text-[9px] uppercase tracking-wider text-neutral-600">{platform}</span></div>
        {campaign?<><div className="mx-auto max-w-sm overflow-hidden rounded-2xl border border-white/10 bg-[#181b19] shadow-xl"><div className="flex items-center gap-2 border-b border-white/[.06] px-4 py-3"><div className="grid h-8 w-8 place-items-center rounded-full bg-[#315c40] text-xs font-semibold">{String(businessName||'E')[0].toUpperCase()}</div><div><div className="text-[11px] font-semibold text-white">{businessName}</div><div className="text-[9px] text-neutral-500">Patrocinado · Pré-visualização</div></div></div><div className="relative flex aspect-[1.6] items-center justify-center overflow-hidden bg-[radial-gradient(circle_at_70%_25%,rgba(105,201,154,.2),transparent_38%),linear-gradient(135deg,#202923,#0c100e)]">{imageDataUrl?<img src={imageDataUrl} alt="Imagem do anúncio" className="h-full w-full object-cover"/>:<div className="p-6 text-center"><ImagePlus size={24} className="mx-auto text-[#8fbd9a]"/><p className="mt-2 text-[10px] text-neutral-500">Adiciona uma imagem para completar o anúncio</p></div>}</div><div className="p-4"><h4 className="text-sm font-semibold text-white">{campaign.headline}</h4><p className="mt-2 text-xs leading-5 text-neutral-300">{campaign.body}</p>{(campaign.hashtags?.length||0)>0&&<p className="mt-3 text-[10px] leading-5 text-[#A7C2AA]">{(campaign.hashtags||[]).join(' ')}</p>}{campaign.creativeDirection&&<p className="mt-3 rounded-lg bg-white/[.04] p-3 text-[10px] leading-5 text-neutral-400">Direção criativa: {campaign.creativeDirection}</p>}<div className="mt-4 flex items-center justify-between border-t border-white/[.07] pt-3"><span className="text-[9px] text-neutral-500">{businessName}</span><span className="rounded-md bg-[#315c40] px-3 py-2 text-[10px] font-semibold text-white">{campaign.cta}</span></div></div></div><div className="mt-4 flex flex-wrap gap-2"><button onClick={save} className="rounded-lg bg-[#356c4a] px-4 py-2.5 text-xs font-semibold text-white">Guardar rascunho</button><button onClick={copy} className="flex items-center gap-2 rounded-lg border border-white/10 px-4 py-2.5 text-xs text-neutral-300">{copied?<CheckCircle2 size={13}/>:<Copy size={13}/>} {copied?'Copiado':'Copiar texto'}</button></div>{saved&&<p role="status" className="mt-3 text-[10px] text-[#A7C2AA]">Rascunho guardado na cloud e neste dispositivo.</p>}{draftLoading&&<p className="mt-2 text-[10px] text-neutral-600">A recuperar campanha guardada…</p>}</>:<div className="flex min-h-[360px] flex-col items-center justify-center rounded-xl border border-dashed border-white/10 bg-black/20 px-6 text-center"><Megaphone size={24} className="text-neutral-600"/><p className="mt-4 text-sm text-neutral-300">O teu anúncio aparece aqui.</p><p className="mt-2 max-w-xs text-xs leading-5 text-neutral-600">Preenche os detalhes e gera uma primeira versão para reveres.</p></div>}
        <div className="mt-5 flex items-start gap-2 rounded-lg border border-white/[.06] bg-white/[.025] p-3"><Globe2 size={14} className="mt-0.5 shrink-0 text-[#8fbd9a]"/><p className="text-[10px] leading-5 text-neutral-500">Destino previsto: {websiteUrl||'o website publicado da tua empresa'}. A publicação em plataformas externas ainda requer ligação da conta de anúncios.</p></div>
      </section>
    </div>
    </>:null}
    <div className="rounded-xl border border-white/[.07] bg-[#111312] p-5"><h3 className="text-xs font-semibold text-white">Próxima ligação: contas de anúncios</h3><p className="mt-2 text-xs leading-5 text-neutral-500">A publicação real no Instagram, Facebook, Google ou TikTok será ativada quando as respetivas contas forem ligadas com autorização. Nenhum anúncio será cobrado ou publicado sem confirmação explícita.</p><div className="mt-3 flex flex-wrap gap-2">{['Meta Ads','Google Ads','TikTok Ads'].map(name=><span key={name} className="rounded-full border border-white/10 px-3 py-1.5 text-[10px] text-neutral-500">{name} · Em preparação</span>)}</div></div>
  </div>;
}
