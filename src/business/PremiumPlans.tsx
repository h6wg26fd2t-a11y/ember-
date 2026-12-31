import React from 'react';
import { Check, Crown, Sparkles } from 'lucide-react';

const freeFeatures = [
  'Vários negócios e projetos',
  'EMBER AI para decisões comerciais',
  'Comércio, encomendas e análise',
  'Criador de sites e anúncios',
  'Ligações Shopify e WooCommerce',
];

const premiumFeatures = [
  { title: 'Mais capacidade de IA', detail: 'Mais utilização e análises mais profundas.' },
  { title: 'Inteligência avançada', detail: 'Relatórios e recomendações mais detalhados.' },
  { title: 'Automações avançadas', detail: 'Mais fluxos de trabalho para tarefas recorrentes.' },
  { title: 'Ferramentas profissionais', detail: 'Capacidades adicionais para equipas e operações em crescimento.' },
];

export default function PremiumPlans() {
  return (
    <div className="mx-auto max-w-5xl space-y-7">
      <section className="relative overflow-hidden rounded-2xl border border-[#789b80]/25 bg-[radial-gradient(ellipse_at_top_right,rgba(105,153,117,.16),transparent_48%),linear-gradient(135deg,#151b16,#0e1110_70%)] p-6 sm:p-9">
        <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[.22em] text-[#a8c9ae]"><Crown size={15}/> EMBER membership</div>
        <h2 className="mt-4 max-w-2xl text-3xl font-medium tracking-tight text-[#f0f4ef] sm:text-4xl">Mais capacidade para fazer crescer o teu negócio.</h2>
        <p className="mt-4 max-w-2xl text-sm leading-7 text-[#a6b0a8]">A EMBER continua gratuita. Estamos a preparar uma opção Premium para negócios que precisem de mais capacidade e ferramentas avançadas.</p>
        <div className="mt-6 inline-flex items-center gap-2 rounded-full border border-[#789b80]/25 bg-[#789b80]/10 px-3 py-2 text-[11px] text-[#c2d8c5]"><span className="h-1.5 w-1.5 rounded-full bg-[#9bc6a3]"/> Premium em preparação · sem cobranças</div>
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        <section className="rounded-2xl border border-white/[.09] bg-[#111312] p-6 sm:p-7">
          <div className="text-[10px] font-semibold uppercase tracking-[.2em] text-neutral-500">Plano atual</div>
          <h3 className="mt-3 text-2xl font-medium text-white">Gratuito</h3>
          <div className="mt-2 text-3xl font-semibold tracking-tight text-white">0 € <span className="text-xs font-normal text-neutral-500">/ para sempre nesta fase</span></div>
          <p className="mt-3 text-xs leading-6 text-neutral-500">Já tens acesso às ferramentas disponíveis nesta versão, sem cartão nem subscrição.</p>
          <ul className="mt-6 space-y-3">{freeFeatures.map(item=><li key={item} className="flex items-start gap-2 text-xs leading-5 text-neutral-300"><Check size={15} className="mt-0.5 shrink-0 text-[#9bc6a3]"/>{item}</li>)}</ul>
          <div className="mt-7 rounded-lg border border-[#789b80]/20 bg-[#789b80]/[.07] px-4 py-3 text-center text-xs font-medium text-[#c5d8c8]">Plano ativo</div>
        </section>

        <section className="rounded-2xl border border-[#789b80]/30 bg-[#121713] p-6 sm:p-7">
          <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[.2em] text-[#a8c9ae]"><Sparkles size={14}/> Em desenvolvimento</div>
          <h3 className="mt-3 text-2xl font-medium text-white">Premium</h3>
          <div className="mt-2 text-3xl font-semibold tracking-tight text-white">Preço por anunciar</div>
          <p className="mt-3 text-xs leading-6 text-neutral-400">Ainda estamos a definir o preço e os limites. Não vais pagar nada enquanto o Premium não estiver oficialmente disponível.</p>
          <ul className="mt-6 space-y-4">{premiumFeatures.map(item=><li key={item.title} className="flex items-start gap-3"><span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-md border border-[#789b80]/20 bg-[#789b80]/10"><Sparkles size={12} className="text-[#a8c9ae]"/></span><span><span className="block text-xs font-medium text-[#e2e9e3]">{item.title}</span><span className="mt-1 block text-[11px] leading-5 text-neutral-500">{item.detail}</span></span></li>)}</ul>
          <div className="mt-7 rounded-lg border border-white/[.08] bg-black/20 px-4 py-3 text-center text-xs text-neutral-400">Acesso e pagamentos ainda não disponíveis</div>
        </section>
      </div>
      <p className="text-center text-[10px] leading-5 text-neutral-600">As funcionalidades Premium apresentadas são objetivos em desenvolvimento, não benefícios já ativos. Os planos, preços e condições serão anunciados antes de qualquer cobrança.</p>
    </div>
  );
}
