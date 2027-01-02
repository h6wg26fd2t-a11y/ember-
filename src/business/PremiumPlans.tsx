import React, { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.ts';
import { ArrowUpRight, Check, Crown, Layers3, Sparkles, Zap } from 'lucide-react';

type PayPalConfig = {
  enabled: boolean;
  clientId: string | null;
  environment: 'sandbox' | 'live';
  workspaceId: string;
  userId: string;
  canManageBilling: boolean;
  proPlanId: string | null;
  businessPlanId: string | null;
  currentPlan: 'free' | 'pro' | 'business';
  subscriptionStatus: string | null;
  founderAccess?: boolean;
};

type PayPalSubscriptionActions = {
  subscription: { create: (options: {
    plan_id: string;
    custom_id: string;
    application_context: { brand_name: string; locale: string; user_action: string };
  }) => Promise<string> };
};
type PayPalButtonOptions = {
  fundingSource: string;
  style?: { layout?: 'vertical'; shape?: 'rect'; label?: 'subscribe'; color?: 'black'; height?: number };
  createSubscription: (data: unknown, actions: PayPalSubscriptionActions) => Promise<string>;
  onApprove: (data: { subscriptionID?: string }) => Promise<void>;
  onCancel?: () => void;
  onError?: (error: unknown) => void;
};
declare global {
  interface Window {
    paypal?: {
      FUNDING: { PAYPAL: string; CARD: string };
      Buttons: (options: PayPalButtonOptions) => {
        isEligible: () => boolean;
        render: (container: HTMLElement) => Promise<void>;
        close?: () => Promise<void>;
      };
    };
  }
}

const plans = [
  {
    name: 'Gratuito', eyebrow: 'Experimenta a diferença', price: '0 €', cadence: 'para sempre',
    description: 'Deixa de gerir às cegas. Junta os dados, as ideias e as ferramentas essenciais do teu negócio num só lugar.',
    promise: 'Conhece melhor o teu negócio.',
    features: ['EMBER AI para pensar contigo e responder às tuas dúvidas','Análise de vendas e desempenho da loja','Recomendações semanais com motivos e impacto esperado','Criador de websites com edição e publicação','Criação de textos e conceitos para campanhas','Ligação a Shopify ou WooCommerce','Gestão de encomendas e projetos'],
    limits: ['30 mensagens à EMBER AI por dia','1 loja ligada','1 website publicado','1 utilizador no espaço de trabalho','Até 500 encomendas por importação'],
    note: 'Começa já · sem cartão', style: 'border-white/[.09] bg-[#111312]', icon: Check,
  },
  {
    name: 'EMBER Pro', eyebrow: 'A escolha para crescer', price: '9,99 €', cadence: '/ mês',
    description: 'Para quem já vende e quer gastar menos tempo a descobrir o próximo passo — e mais tempo a fazer o negócio avançar.',
    promise: 'Mais capacidade. Mais foco. Mais crescimento.',
    features: ['Tudo o que inclui o Gratuito','Mais conversas e trabalho com a EMBER AI','Análises mais profundas para encontrar oportunidades','Mais lojas e websites no mesmo espaço','Mais capacidade para campanhas e conteúdo','Mais espaço para organizar o trabalho e os projetos'],
    limits: ['300 mensagens à EMBER AI por dia','Até 3 lojas ligadas','Até 3 websites publicados','Até 3 utilizadores no espaço de trabalho','Até 5.000 encomendas por importação'],
    note: 'Subscrição mensal', style: 'border-[#789b80]/30 bg-[#141a16]', icon: Zap,
  },
  {
    name: 'EMBER Business', eyebrow: 'Para quem gere mais', price: '24,99 €', cadence: '/ mês',
    description: 'Uma visão central para várias lojas, marcas e pessoas. Menos ferramentas dispersas; mais controlo sobre a operação.',
    promise: 'Um centro de comando para o teu negócio.',
    features: ['Tudo o que inclui o EMBER Pro','Maior capacidade de utilização da EMBER AI','Gestão de várias lojas e websites num só espaço','Mais lugares para a tua equipa trabalhar em conjunto','Maior capacidade para analisar encomendas e vendas','Acesso antecipado a novas funcionalidades'],
    limits: ['1.000 mensagens à EMBER AI por dia','Até 10 lojas ligadas','Até 10 websites publicados','Até 10 utilizadores no espaço de trabalho','Até 25.000 encomendas por importação'],
    note: 'Subscrição mensal', style: 'border-[#b98a55]/35 bg-[linear-gradient(145deg,#211b14,#121312)]', icon: Crown,
  },
];

const pillars = [
  { icon: Sparkles, title: 'Uma IA que conhece o contexto', text: 'Não é só mais uma conversa. Trabalha com o contexto do teu negócio e ajuda-te a pensar nos próximos passos.' },
  { icon: Layers3, title: 'As ferramentas no mesmo lugar', text: 'Vendas, encomendas, websites, campanhas e projetos sem saltar entre tantas plataformas.' },
  { icon: ArrowUpRight, title: 'Da ideia à ação', text: 'Recebe recomendações, percebe porquê e decide o que queres pôr em prática.' },
];

export default function PremiumPlans() {
  const [config, setConfig] = useState<PayPalConfig | null>(null);
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [cancelling, setCancelling] = useState(false);
  const [checkoutPlan, setCheckoutPlan] = useState<'pro' | 'business' | null>(null);
  const [sdkReady, setSdkReady] = useState(false);
  const proPayPalRef = useRef<HTMLDivElement | null>(null);
  const proCardRef = useRef<HTMLDivElement | null>(null);
  const businessPayPalRef = useRef<HTMLDivElement | null>(null);
  const businessCardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.getPayPalConfig().then((result) => { if (!cancelled) setConfig(result); })
      .catch((error) => { if (!cancelled) setNotice(error instanceof Error ? error.message : 'Não foi possível verificar os pagamentos.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!config?.enabled || !config.clientId) return;
    let cancelled = false;
    const script = document.createElement('script');
    const params = new URLSearchParams({
      'client-id': config.clientId,
      components: 'buttons',
      vault: 'true',
      intent: 'subscription',
      currency: 'EUR',
      locale: 'pt_PT',
    });
    script.src = `https://www.paypal.com/sdk/js?${params.toString()}`;
    script.async = true;
    script.onload = () => { if (!cancelled) setSdkReady(true); };
    script.onerror = () => { if (!cancelled) setNotice('Não foi possível carregar as opções de pagamento. Tenta novamente.'); };
    document.head.appendChild(script);
    return () => {
      cancelled = true;
      setSdkReady(false);
      script.remove();
    };
  }, [config?.clientId, config?.enabled]);

  useEffect(() => {
    if (!sdkReady || !window.paypal || !config?.proPlanId || !config.businessPlanId ||
        !config.canManageBilling || config.currentPlan !== 'free') return;
    const paypal = window.paypal;
    let cancelled = false;
    const rendered: Array<{ close?: () => Promise<void> }> = [];
    const mountButton = async (tier: 'pro' | 'business', planId: string, fundingSource: string, container: HTMLDivElement | null) => {
      if (!container) return;
      const button = paypal.Buttons({
        fundingSource,
        style: { layout: 'vertical', shape: 'rect', label: 'subscribe', color: 'black', height: 42 },
        createSubscription: (_data, actions) => actions.subscription.create({
          plan_id: planId,
          custom_id: `${config.workspaceId}:${config.userId}`,
          application_context: { brand_name: 'EMBER Business', locale: 'pt-PT', user_action: 'SUBSCRIBE_NOW' },
        }),
        onApprove: async (data) => {
          if (!data.subscriptionID) throw new Error('O PayPal não devolveu o ID da subscrição.');
          setCheckoutPlan(tier);
          setNotice('A confirmar a subscrição com segurança…');
          try {
            await api.activatePayPalSubscription({ subscriptionId: data.subscriptionID, plan: tier });
            setConfig(current => current ? { ...current, currentPlan: tier, subscriptionStatus: 'ACTIVE' } : current);
            setNotice(`Subscrição ${tier === 'pro' ? 'EMBER Pro' : 'EMBER Business'} ativada com sucesso.`);
          } catch (error) {
            setNotice(error instanceof Error ? error.message : 'O pagamento foi aprovado, mas não foi possível confirmar a subscrição. Contacta o suporte antes de tentares pagar novamente.');
          } finally {
            setCheckoutPlan(null);
          }
        },
        onCancel: () => {
          setCheckoutPlan(null);
          setNotice('Pagamento cancelado. Não foi criada uma subscrição.');
        },
        onError: (error) => {
          setCheckoutPlan(null);
          setNotice(error instanceof Error ? error.message : 'O PayPal não conseguiu concluir este método de pagamento.');
        },
      });
      if (!button.isEligible()) return;
      rendered.push(button);
      await button.render(container);
    };
    void Promise.all([
      mountButton('pro', config.proPlanId, paypal.FUNDING.PAYPAL, proPayPalRef.current),
      mountButton('pro', config.proPlanId, paypal.FUNDING.CARD, proCardRef.current),
      mountButton('business', config.businessPlanId, paypal.FUNDING.PAYPAL, businessPayPalRef.current),
      mountButton('business', config.businessPlanId, paypal.FUNDING.CARD, businessCardRef.current),
    ]).catch(() => { if (!cancelled) setNotice('Não foi possível apresentar todos os métodos de pagamento. Tenta novamente.'); });
    return () => {
      cancelled = true;
      rendered.forEach(button => { void button.close?.(); });
    };
  }, [sdkReady, config?.proPlanId, config?.businessPlanId, config?.workspaceId, config?.userId, config?.canManageBilling, config?.currentPlan]);

  const canCheckout = Boolean(config?.enabled && config.canManageBilling && config.proPlanId && config.businessPlanId);

  const cancelSubscription = async () => {
    if (!window.confirm('Queres mesmo cancelar a subscrição? O PayPal deixará de renovar este plano.')) return;
    setCancelling(true);
    setNotice('');
    try {
      await api.cancelPayPalSubscription();
      const refreshed = await api.getPayPalConfig();
      setConfig(refreshed);
      setNotice(refreshed.founderAccess
        ? 'Subscrição cancelada. O acesso permanente ao EMBER Business mantém-se ativo.'
        : 'Subscrição cancelada. O plano gratuito fica ativo.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Não foi possível cancelar a subscrição.');
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <section className="relative overflow-hidden rounded-2xl border border-white/[.08] bg-[radial-gradient(ellipse_at_top_right,rgba(105,153,117,.18),transparent_48%),linear-gradient(135deg,#151b16,#0e1110_70%)] p-6 sm:p-10">
        <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[.22em] text-[#a7c3ad]"><Sparkles size={15}/> Mais do que um assistente</div>
        <h2 className="mt-4 max-w-3xl text-3xl font-medium tracking-tight text-[#f0f4ef] sm:text-5xl sm:leading-[1.12]">Não precisas de mais um chatbot. Precisas de fazer o teu negócio avançar.</h2>
        <p className="mt-5 max-w-2xl text-sm leading-7 text-[#a6b0a8]">A EMBER junta inteligência, vendas e ferramentas de crescimento num só espaço. Percebe o que está a acontecer, descobre oportunidades e transforma ideias em próximos passos — sem precisares de montar tudo sozinho.</p>
        <div className="mt-7 flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-2 rounded-full border border-[#789b80]/25 bg-[#789b80]/10 px-3 py-2 text-[11px] text-[#c6d9c9]"><span className="h-1.5 w-1.5 rounded-full bg-[#8eae94]"/> Começa grátis · sem cartão</span>
          <span className="text-[11px] text-neutral-500">Escolhe o plano quando fizer sentido para ti.</span>
        </div>
      </section>
      <section className="grid gap-3 md:grid-cols-3">
        {pillars.map(({icon:Icon,title,text}) => (
          <div key={title} className="rounded-xl border border-white/[.07] bg-white/[.025] p-5">
            <Icon size={18} className="text-[#a7c3ad]"/>
            <h3 className="mt-3 text-sm font-medium text-neutral-100">{title}</h3>
            <p className="mt-2 text-xs leading-6 text-neutral-500">{text}</p>
          </div>
        ))}
      </section>
      {config?.founderAccess && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#789b80]/30 bg-[#111813] px-5 py-4">
          <div>
            <div className="text-xs font-semibold text-[#c5d8c8]">Acesso fundador · EMBER Business</div>
            <p className="mt-1 text-[11px] leading-5 text-neutral-400">Esta conta tem o plano Business desbloqueado permanentemente, sem mensalidade.</p>
          </div>
          <span className="rounded-full border border-[#789b80]/25 bg-[#789b80]/10 px-3 py-1.5 text-[10px] font-medium text-[#c5d8c8]">Ativo para sempre</span>
        </section>
      )}
      <section className="space-y-2">
        <div className="text-[10px] font-semibold uppercase tracking-[.2em] text-[#a7c3ad]">Planos EMBER</div>
        <h2 className="text-2xl font-medium tracking-tight text-white sm:text-3xl">Começa com o que precisas. Cresce sem mudar de casa.</h2>
        <p className="max-w-2xl text-sm leading-6 text-neutral-500">Todos os planos dão acesso às ferramentas essenciais da EMBER. O que muda é a capacidade para as usar e o tamanho da operação que consegues gerir.</p>
      </section>
      <div className="grid gap-4 lg:grid-cols-3">
        {plans.map((plan, index) => {
          const Icon = plan.icon;
          return (
            <section key={plan.name} className={`flex flex-col rounded-2xl border p-6 sm:p-7 ${plan.style}`}>
              <div className="flex items-center justify-between gap-3">
                <div className="text-[10px] font-semibold uppercase tracking-[.2em] text-neutral-400">{plan.eyebrow}</div>
                <Icon size={17} className={index === 2 ? 'text-[#d5ad78]' : index === 1 ? 'text-[#a7c3ad]' : 'text-neutral-400'} />
              </div>
              <h3 className="mt-4 text-2xl font-medium text-white">{plan.name}</h3>
              <div className="mt-3 flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="text-3xl font-semibold tracking-tight text-white">{plan.price}</span>
                <span className="text-xs text-neutral-500">{plan.cadence}</span>
              </div>
              <p className="mt-3 min-h-[72px] text-xs leading-6 text-neutral-400">{plan.description}</p>
              <div className="my-4 rounded-lg border border-white/[.08] bg-black/20 px-3 py-3 text-xs font-medium text-neutral-200">{plan.promise}</div>
              <div className="text-[10px] font-semibold uppercase tracking-[.18em] text-neutral-500">O que podes fazer</div>
              <ul className="mt-3 space-y-3">
                {plan.features.map(item => (
                  <li key={item} className="flex items-start gap-2 text-xs leading-5 text-neutral-300">
                    <Check size={15} className="mt-0.5 shrink-0 text-[#a7c3ad]"/>{item}
                  </li>
                ))}
              </ul>
              <div className="my-5 h-px bg-white/[.08]"/>
              <div className="text-[10px] font-semibold uppercase tracking-[.18em] text-neutral-500">Capacidade incluída</div>
              <ul className="mt-3 flex-1 space-y-2.5">
                {plan.limits.map(item => (
                  <li key={item} className="flex items-start gap-2 text-xs leading-5 text-neutral-400">
                    <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-neutral-500"/>{item}
                  </li>
                ))}
              </ul>
              <div className="mt-7 rounded-lg border border-white/[.08] bg-black/20 px-4 py-3 text-center text-xs font-medium text-neutral-400">{plan.note}</div>
              {index > 0 && (
                <div className="mt-4 space-y-2">
                  {loading ? (
                    <p className="py-2 text-center text-[11px] text-neutral-500">A verificar pagamento…</p>
                  ) : config?.currentPlan === (index === 1 ? 'pro' : 'business') ? (
                    <div className="rounded-lg border border-white/[.1] bg-white/[.04] px-3 py-3 text-center text-xs font-medium text-neutral-200">
                      <span className="text-[#a7c3ad]">{config.founderAccess ? 'Acesso fundador' : 'Plano ativo'}</span> · {plan.name}
                    </div>
                  ) : config && config.currentPlan !== 'free' ? (
                    <p className="rounded-lg border border-white/[.08] bg-black/20 p-3 text-center text-[11px] leading-5 text-neutral-400">Já tens uma subscrição ativa. Cancela-a antes de mudares de plano.</p>
                  ) : !canCheckout ? (
                    <p className="rounded-lg border border-white/[.08] bg-black/20 p-3 text-center text-[11px] leading-5 text-neutral-500">
                      {config && !config.canManageBilling ? 'Só o proprietário pode gerir a subscrição.' : 'Pagamento temporariamente indisponível.'}
                    </p>
                  ) : (
                    <>
                      <div className="overflow-hidden rounded-xl border border-white/[.09] bg-[#0d100e]">
                        <div className="border-b border-white/[.07] px-4 py-3.5">
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-[10px] font-semibold uppercase tracking-[.17em] text-neutral-500">Resumo da subscrição</span>
                            <span className="rounded-full border border-[#789b80]/20 bg-[#789b80]/10 px-2 py-1 text-[9px] font-medium text-[#b8d0bd]">Mensal</span>
                          </div>
                          <div className="mt-3 flex items-end justify-between gap-3">
                            <div>
                              <p className="text-sm font-medium text-neutral-100">{plan.name}</p>
                              <p className="mt-1 text-[10px] text-neutral-500">Renovação mensal · cancelas quando quiseres</p>
                            </div>
                            <p className="whitespace-nowrap text-lg font-semibold tracking-tight text-white">{plan.price}<span className="ml-1 text-[10px] font-normal text-neutral-500">/ mês</span></p>
                          </div>
                        </div>
                        <div className="px-4 py-3.5">
                          <div className="mb-3 flex items-center justify-between gap-3">
                            <span className="text-[10px] font-semibold uppercase tracking-[.17em] text-neutral-500">Finalizar pagamento</span>
                            <div className="flex items-center gap-1.5">
                              <img
                                src="https://www.paypalobjects.com/paypal-ui/logos/svg/paypal-mark-color.svg"
                                alt="PayPal"
                                className="h-4 w-4"
                                loading="lazy"
                              />
                              <span className="text-[10px] font-medium text-neutral-400">PayPal</span>
                            </div>
                          </div>
                          <div className="space-y-2">
                            {index === 1 ? <><div ref={proPayPalRef} /><div ref={proCardRef} /></> : <><div ref={businessPayPalRef} /><div ref={businessCardRef} /></>}
                          </div>
                          <div className="mt-3 flex items-start gap-2 border-t border-white/[.06] pt-3">
                            <Check size={12} className="mt-0.5 shrink-0 text-[#91b49a]" />
                            <p className="text-[10px] leading-4 text-neutral-500">Os dados de pagamento são tratados diretamente pelo PayPal. A EMBER não recebe os dados do teu cartão.</p>
                          </div>
                        </div>
                      </div>
                      {checkoutPlan === (index === 1 ? 'pro' : 'business') && <p className="text-center text-[11px] text-neutral-400">A confirmar com o PayPal…</p>}
                    </>
                  )}
                </div>
              )}
            </section>
          );
        })}
      </div>
      {(config?.currentPlan === 'pro' || config?.currentPlan === 'business') && config.canManageBilling && config.subscriptionStatus === 'ACTIVE' && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[.08] bg-[#111312] p-4">
          <div><p className="text-xs font-medium text-neutral-200">Gerir subscrição</p><p className="mt-1 text-[11px] leading-5 text-neutral-500">A renovação é gerida pelo PayPal. Podes cancelar quando quiseres.</p></div>
          <button type="button" onClick={cancelSubscription} disabled={cancelling} className="rounded-lg border border-white/[.12] px-4 py-2 text-xs font-medium text-neutral-300 transition hover:bg-white/[.06] disabled:opacity-50">{cancelling ? 'A cancelar…' : 'Cancelar subscrição'}</button>
        </div>
      )}
      {notice && <p role="status" className="rounded-lg border border-white/[.08] bg-black/20 p-3 text-xs leading-5 text-neutral-300">{notice}</p>}
      <section className="rounded-xl border border-white/[.07] bg-white/[.025] px-5 py-4">
        <h3 className="text-xs font-medium text-neutral-200">O teu negócio não fica preso a um plano.</h3>
        <p className="mt-1 text-xs leading-5 text-neutral-500">Projetos ilimitados em todos os planos. Começa com uma loja e evolui para várias quando precisares. Os limites dos planos pagos ainda terão de ser aplicados tecnicamente antes do lançamento comercial.</p>
      </section>
    </div>
  );
}
