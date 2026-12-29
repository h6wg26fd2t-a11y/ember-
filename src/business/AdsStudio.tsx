import React, { useMemo, useState } from 'react';
import { Megaphone, Sparkles, Eye, Copy, CheckCircle2, ImagePlus, Target, Globe2 } from 'lucide-react';

type Goal = 'sales' | 'traffic' | 'awareness';
export default function AdsStudio({ businessName, websiteUrl }: { businessName: string; websiteUrl?: string }) {
  const [product,setProduct]=useState('');
  const [audience,setAudience]=useState('');
  const [offer,setOffer]=useState('');
  const [goal,setGoal]=useState<Goal>('sales');
  const [platform,setPlatform]=useState('Instagram e Facebook');
  const [tone,setTone]=useState('Premium e direto');
  const [campaign,setCampaign]=useState<{headline:string;body:string;cta:string}|null>(null);
  const [imageDataUrl,setImageDataUrl]=useState('');
  const [imageError,setImageError]=useState('');
  const [saved,setSaved]=useState(false);
  const [copied,setCopied]=useState(false);
  const generate=()=>{
    const subject=product.trim()||'a tua marca';
    const audienceLine=audience.trim()?'Pensado para '+audience.trim()+'. ':'';
    const offerLine=offer.trim()?' '+offer.trim():'';
    const headline=goal==='sales'?subject+': descobre a diferença.':goal==='traffic'?'Conhece melhor '+subject+'.':'Há uma nova forma de conhecer '+subject+'.';
    const body=tone==='Descontraído'?audienceLine+'Descobre '+subject+' e encontra algo que combina contigo.'+offerLine:audienceLine+'Descobre '+subject+', explora a seleção e encontra a opção certa para ti.'+offerLine;
    const cta=goal==='sales'?'Comprar agora':goal==='traffic'?'Visitar website':'Saber mais';
    setCampaign({headline,body,cta});setSaved(false);
  };
  const handleImageChange=(file?:File)=>{setImageError('');if(!file){setImageDataUrl('');return;}if(!file.type.startsWith('image/')){setImageError('Escolhe um ficheiro de imagem.');return;}if(file.size>1_500_000){setImageError('A imagem deve ter no máximo 1,5 MB.');return;}const reader=new FileReader();reader.onload=()=>{if(typeof reader.result==='string'){setImageDataUrl(reader.result);setSaved(false);}};reader.onerror=()=>setImageError('Não foi possível ler a imagem. Tenta novamente.');reader.readAsDataURL(file);};
  const draft=useMemo(()=>({businessName,product,audience,offer,goal,platform,tone,campaign,imageDataUrl,updatedAt:new Date().toISOString()}),[businessName,product,audience,offer,goal,platform,tone,campaign,imageDataUrl]);
  const save=()=>{try{localStorage.setItem('ember-ad-draft',JSON.stringify(draft));setSaved(true)}catch{setSaved(false)}};
  const copy=async()=>{if(!campaign)return;try{await navigator.clipboard.writeText(campaign.headline+'\n\n'+campaign.body+'\n\n'+campaign.cta);setCopied(true);window.setTimeout(()=>setCopied(false),1800)}catch{}};
  return <div className="space-y-6">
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
          <label className="block text-xs text-neutral-400">Imagem do anúncio <input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>handleImageChange(e.target.files?.[0])} className="mt-2 block w-full cursor-pointer rounded-lg border border-white/10 bg-black/30 px-3 py-3 text-xs text-neutral-300 file:mr-3 file:rounded-md file:border-0 file:bg-[#315c40] file:px-3 file:py-2 file:text-xs file:font-semibold file:text-white"/><span className="mt-1 block text-[10px] text-neutral-600">PNG, JPG ou WebP · máximo 1,5 MB. A imagem fica neste dispositivo.</span>{imageError&&<span role="alert" className="mt-1 block text-[10px] text-red-400">{imageError}</span>}</label>
          <label className="block text-xs text-neutral-400">Estilo de comunicação<select value={tone} onChange={e=>setTone(e.target.value)} className="mt-2 w-full rounded-lg border border-white/10 bg-[#171918] px-3 py-3 text-xs text-white"><option>Premium e direto</option><option>Descontraído</option></select></label>
          <button onClick={generate} disabled={!product.trim()} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#356c4a] px-4 py-3 text-xs font-semibold text-white transition hover:bg-[#427d58] disabled:cursor-not-allowed disabled:opacity-40"><Sparkles size={15}/> Gerar anúncio</button>
        </div>
      </section>
      <section className="rounded-2xl border border-white/[.08] bg-[#111312] p-5 sm:p-6">
        <div className="mb-5 flex items-center justify-between"><div className="flex items-center gap-2"><Eye size={16} className="text-[#8fbd9a]"/><h3 className="text-sm font-semibold">Pré-visualização</h3></div><span className="text-[9px] uppercase tracking-wider text-neutral-600">{platform}</span></div>
        {campaign?<><div className="mx-auto max-w-sm overflow-hidden rounded-2xl border border-white/10 bg-[#181b19] shadow-xl"><div className="flex items-center gap-2 border-b border-white/[.06] px-4 py-3"><div className="grid h-8 w-8 place-items-center rounded-full bg-[#315c40] text-xs font-semibold">{String(businessName||'E')[0].toUpperCase()}</div><div><div className="text-[11px] font-semibold text-white">{businessName}</div><div className="text-[9px] text-neutral-500">Patrocinado · Pré-visualização</div></div></div><div className="relative flex aspect-[1.6] items-center justify-center overflow-hidden bg-[radial-gradient(circle_at_70%_25%,rgba(105,201,154,.2),transparent_38%),linear-gradient(135deg,#202923,#0c100e)]">{imageDataUrl?<img src={imageDataUrl} alt="Imagem do anúncio" className="h-full w-full object-cover"/>:<div className="p-6 text-center"><ImagePlus size={24} className="mx-auto text-[#8fbd9a]"/><p className="mt-2 text-[10px] text-neutral-500">Adiciona uma imagem para completar o anúncio</p></div>}</div><div className="p-4"><h4 className="text-sm font-semibold text-white">{campaign.headline}</h4><p className="mt-2 text-xs leading-5 text-neutral-300">{campaign.body}</p><div className="mt-4 flex items-center justify-between border-t border-white/[.07] pt-3"><span className="text-[9px] text-neutral-500">{businessName}</span><span className="rounded-md bg-[#315c40] px-3 py-2 text-[10px] font-semibold text-white">{campaign.cta}</span></div></div></div><div className="mt-4 flex flex-wrap gap-2"><button onClick={save} className="rounded-lg bg-[#356c4a] px-4 py-2.5 text-xs font-semibold text-white">Guardar rascunho</button><button onClick={copy} className="flex items-center gap-2 rounded-lg border border-white/10 px-4 py-2.5 text-xs text-neutral-300">{copied?<CheckCircle2 size={13}/>:<Copy size={13}/>} {copied?'Copiado':'Copiar texto'}</button></div>{saved&&<p role="status" className="mt-3 text-[10px] text-[#A7C2AA]">Rascunho guardado neste dispositivo.</p>}</>:<div className="flex min-h-[360px] flex-col items-center justify-center rounded-xl border border-dashed border-white/10 bg-black/20 px-6 text-center"><Megaphone size={24} className="text-neutral-600"/><p className="mt-4 text-sm text-neutral-300">O teu anúncio aparece aqui.</p><p className="mt-2 max-w-xs text-xs leading-5 text-neutral-600">Preenche os detalhes e gera uma primeira versão para reveres.</p></div>}
        <div className="mt-5 flex items-start gap-2 rounded-lg border border-white/[.06] bg-white/[.025] p-3"><Globe2 size={14} className="mt-0.5 shrink-0 text-[#8fbd9a]"/><p className="text-[10px] leading-5 text-neutral-500">Destino previsto: {websiteUrl||'o website publicado da tua empresa'}. A publicação em plataformas externas ainda requer ligação da conta de anúncios.</p></div>
      </section>
    </div>
    <div className="rounded-xl border border-white/[.07] bg-[#111312] p-5"><h3 className="text-xs font-semibold text-white">Próxima ligação: contas de anúncios</h3><p className="mt-2 text-xs leading-5 text-neutral-500">A publicação real no Instagram, Facebook, Google ou TikTok será ativada quando as respetivas contas forem ligadas com autorização. Nenhum anúncio será cobrado ou publicado sem confirmação explícita.</p><div className="mt-3 flex flex-wrap gap-2">{['Meta Ads','Google Ads','TikTok Ads'].map(name=><span key={name} className="rounded-full border border-white/10 px-3 py-1.5 text-[10px] text-neutral-500">{name} · Em preparação</span>)}</div></div>
  </div>;
}
