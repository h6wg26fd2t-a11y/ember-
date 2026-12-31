import React from 'react';
import { Check, Crown, Sparkles, Zap } from 'lucide-react';

const plans = [
  {
    name: 'Gratuito',
    eyebrow: 'Para começar',
    price: '0 €',
    cadence: 'para sempre',
    description: 'Experimenta a EMBER e organiza o teu negócio sem custos.',
    features: [
      'Acesso às ferramentas essenciais',
      'Projetos e gestão do negócio',
      'Análise de vendas e encomendas',
      'EMBER AI para apoio e recomendações',
      'Criador de websites',
      'Ligações às lojas suportadas',
    ],
    note: 'Sem cartão e sem subscrição.',
    style: 'border-white/[.09] bg-[#111312]',
    icon: Check,
  },
  {
    name: 'EMBER Pro',
    eyebrow: 'Mais capacidade',
    price: '9,99 €',
    cadence: '/ mês · preço previsto',
    description: 'Para quem já vende online e quer trabalhar com mais rapidez.',
    features: [
      'Tudo o que inclui o plano Gratuito',
      'Limites de utilização mais elevados',
      'Mais capacidade de análise com IA',
      'Relatórios comerciais avançados',
      'Mais automações e acompanhamento',
      'Apoio prioritário',
    ],
    note: 'Plano pago em preparação.',
    style: 'border-[#a8c9ae]/35 bg-[#151b16]',
    icon: Zap,
  },
  {
    name: 'EMBER Business',
    eyebrow: 'O máximo da EMBER',
    price: '24,99 €',
    cadence: '/ mês · preço previsto',
    description: 'Para negócios em crescimento que precisam de mais controlo e escala.',
    features: [
      'Tudo o que inclui o EMBER Pro',
      'Limites máximos de utilização',
      'IA com análises e recomendações aprofundadas',
      'Automações avançadas',
      'Ferramentas para equipas e operações',
      'Acesso antecipado a novas ferramentas',
    ],
    note: 'Plano pago em preparação.',
    style: 'border-[#b98a55]/35 bg-[linear-gradient(145deg,#211b14,#121312)]',
    icon: Crown,
  },
];

export default function PremiumPlans() {
  return (
    <div className="mx-auto max-w-6xl space-y-7">
      <section className="relative overflow-hidden rounded-2xl border border-[#789b80]/25 bg-[radial-gradient(ellipse_at_top_right,rgba(105,153,117,.16),transparent_48%),linear-gradient(135deg,#151b16,#0e1110_70%)] p-6 sm:p-9">
        <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[.22em] text-[#a8c9ae]"><Crown size={15}/> EMBER membership</div>
        <h2 className="mt-4 max-w-2xl text-3xl font-medium tracking-tight text-[#f0f4ef] sm:text-4xl">O plano certo para cada fase do teu negócio.</h2>
        <p className="mt-4 max-w-2xl text-sm leading-7 text-[#a6b0a8]">Começa gratuitamente e evolui quando precisares de mais capacidade. Os preços apresentados para os planos pagos são uma proposta inicial e serão confirmados antes de qualquer cobrança.</p>
        <div className="mt-6 inline-flex items-center gap-2 rounded-full border border-[#789b80]/25 bg-[#789b80]/10 px-3 py-2 text-[11px] text-[#c2d8c5]"><span className="h-1.5 w-1.5 rounded-full bg-[#9bc6a3]"/> Pagamentos ainda não ativos · sem cobranças</div>
      </section>

      <div className="grid gap-4 lg:grid-cols-3">
        {plans.map((plan, index) => {
          const Icon = plan.icon;
          return (
            <section key={plan.name} className={`flex flex-col rounded-2xl border p-6 sm:p-7 ${plan.style}`}>
              <div className="flex items-center justify-between gap-3">
                <div className="text-[10px] font-semibold uppercase tracking-[.2em] text-neutral-400">{plan.eyebrow}</div>
                <Icon size={17} className={index === 2 ? 'text-[#d5ad78]' : index === 1 ? 'text-[#a8c9ae]' : 'text-neutral-400'} />
              </div>
              <h3 className="mt-4 text-2xl font-medium text-white">{plan.name}</h3>
              <div className="mt-3 flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="text-3xl font-semibold tracking-tight text-white">{plan.price}</span>
                <span className="text-xs text-neutral-500">{plan.cadence}</span>
              </div>
              <p className="mt-3 min-h-[48px] text-xs leading-6 text-neutral-400">{plan.description}</p>
              <div className="my-5 h-px bg-white/[.08]" />
              <ul className="flex-1 space-y-3">
                {plan.features.map(item => (
                  <li key={item} className="flex items-start gap-2 text-xs leading-5 text-neutral-300">
                    <Check size={15} className="mt-0.5 shrink-0 text-[#9bc6a3]" />{item}
                  </li>
                ))}
              </ul>
              <div className="mt-7 rounded-lg border border-white/[.08] bg-black/20 px-4 py-3 text-center text-xs font-medium text-neutral-400">{plan.note}</div>
            </section>
          );
        })}
      </div>
      <p className="text-center text-[10px] leading-5 text-neutral-600">Os preços são propostas em euros por mês, ainda não definitivas. Os planos pagos, respetivos limites e benefícios só serão ativados depois da configuração e dos testes do Stripe. Não existe checkout nem qualquer cobrança ativa nesta versão.</p>
    </div>
  );
}
