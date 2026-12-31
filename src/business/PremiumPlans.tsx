import React from 'react';
import { Check, Crown, Sparkles, Zap } from 'lucide-react';

const plans = [
  {
    name: 'Gratuito',
    eyebrow: 'Para começar',
    price: '0 €',
    cadence: 'sem mensalidade',
    description: 'As ferramentas essenciais para começares a gerir e fazer crescer o teu negócio.',
    limits: [
      '30 mensagens à EMBER AI por dia',
      '1 loja ligada',
      '1 website publicado',
      '1 utilizador no espaço de trabalho',
      'Importação de até 500 encomendas por ficheiro',
    ],
    features: [
      'Projetos e negócios ilimitados',
      'Dashboard, vendas e encomendas',
      'Análise comercial essencial',
      'Recomendações da EMBER AI',
      'Criador de websites',
      'Sincronização da loja ligada',
      'Resumo semanal do negócio',
    ],
    note: 'Gratuito · sem cartão',
    style: 'border-white/[.09] bg-[#111312]',
    icon: Check,
  },
  {
    name: 'EMBER Pro',
    eyebrow: 'Para crescer',
    price: '9,99 €',
    cadence: '/ mês · preço previsto',
    description: 'Mais capacidade para lojas online que já estão a ganhar ritmo.',
    limits: [
      '300 mensagens à EMBER AI por dia',
      'Até 3 lojas ligadas',
      'Até 3 websites publicados',
      'Até 3 utilizadores no espaço de trabalho',
      'Importação de até 5.000 encomendas por ficheiro',
    ],
    features: [
      'Tudo o que inclui o plano Gratuito',
      'Análises e recomendações de IA aprofundadas',
      'Relatórios comerciais avançados',
      'Mais capacidade para trabalhar com dados',
      'Ferramentas adicionais para a gestão diária',
    ],
    note: 'Plano pago em preparação',
    style: 'border-[#a8c9ae]/35 bg-[#151b16]',
    icon: Zap,
  },
  {
    name: 'EMBER Business',
    eyebrow: 'Para operações em escala',
    price: '24,99 €',
    cadence: '/ mês · preço previsto',
    description: 'Mais capacidade e controlo para negócios com equipas e várias lojas.',
    limits: [
      '1.000 mensagens à EMBER AI por dia',
      'Até 10 lojas ligadas',
      'Até 10 websites publicados',
      'Até 10 utilizadores no espaço de trabalho',
      'Importação de até 25.000 encomendas por ficheiro',
    ],
    features: [
      'Tudo o que inclui o EMBER Pro',
      'Maior capacidade de análise com IA',
      'Ferramentas avançadas para equipas',
      'Gestão centralizada de várias lojas e websites',
      'Acesso antecipado a novas funcionalidades',
    ],
    note: 'Plano pago em preparação',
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
        <p className="mt-4 max-w-2xl text-sm leading-7 text-[#a6b0a8]">Começa gratuitamente e evolui quando precisares de mais capacidade. Os preços e limites dos planos pagos são propostas iniciais e serão confirmados antes do lançamento.</p>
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
              <div className="text-[10px] font-semibold uppercase tracking-[.18em] text-neutral-500">Incluído no plano</div>
              <ul className="mt-3 space-y-3">
                {plan.features.map(item => (
                  <li key={item} className="flex items-start gap-2 text-xs leading-5 text-neutral-300">
                    <Check size={15} className="mt-0.5 shrink-0 text-[#9bc6a3]" />{item}
                  </li>
                ))}
              </ul>
              <div className="my-5 h-px bg-white/[.08]" />
              <div className="text-[10px] font-semibold uppercase tracking-[.18em] text-neutral-500">Limites de utilização previstos</div>
              <ul className="mt-3 flex-1 space-y-2.5">
                {plan.limits.map(item => (
                  <li key={item} className="flex items-start gap-2 text-xs leading-5 text-neutral-400">
                    <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-neutral-500" />{item}
                  </li>
                ))}
              </ul>
              <div className="mt-7 rounded-lg border border-white/[.08] bg-black/20 px-4 py-3 text-center text-xs font-medium text-neutral-400">{plan.note}</div>
            </section>
          );
        })}
      </div>
      <section className="rounded-xl border border-white/[.07] bg-white/[.025] px-5 py-4">
        <h3 className="text-xs font-medium text-neutral-200">Projetos ilimitados em todos os planos</h3>
        <p className="mt-1 text-xs leading-5 text-neutral-500">Podes gerir vários negócios e projetos mesmo no plano Gratuito. Os limites acima dizem respeito à utilização de IA, lojas ligadas, websites publicados, membros da equipa e importações.</p>
      </section>
      <p className="text-center text-[10px] leading-5 text-neutral-600">Os preços e limites apresentados são propostas, não condições comerciais definitivas. Os limites dos planos pagos ainda não são aplicados tecnicamente. O acesso pago só será ativado depois da integração, configuração e testes do Stripe. Não existe checkout nem qualquer cobrança ativa nesta versão.</p>
    </div>
  );
}
