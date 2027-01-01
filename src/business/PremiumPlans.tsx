import React, { useEffect, useState } from 'react';
import { api } from '../lib/api.ts';
import { ArrowUpRight, Check, Crown, Layers3, Sparkles, Zap } from 'lucide-react';

declare global {
  interface Window {
    paypal?: {
      Buttons: (options: Record<string, unknown>) => { render: (selector: string) => Promise<void> };
    };
  }
}

type PayPalConfig = {
  enabled: boolean;
  clientId: string | null;
  workspaceId: string;
  userId: string;
  canManageBilling: boolean;
  environment: 'sandbox' | 'live';
  proPlanId: string | null;
  businessPlanId: string | null;
  currentPlan: 'free' | 'pro' | 'business';
  subscriptionStatus: string | null;
};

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
    note: 'Subscrição mensal', style: 'border-[#a8c9ae]/35 bg-[#151b16]', icon: Zap,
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

  useEffect(() => {
    let cancelled = false;
    api.getPayPalConfig().then(async (result) => {
      if (cancelled) return;
      setConfig(result);
      setLoading(false);
      if (!result.enabled || !result.canManageBilling || !result.clientId || !result.proPlanId || !result.businessPlanId) return;

      const renderButtons = () => {
        if (cancelled || !window.paypal) return;
        const mount = (selector: string, planId: string, tier: 'pro' | 'business') => {
          const container = document.querySelector(selector);
          if (!container || container.getAttribute('data-mounted') === 'true') return;
          container.setAttribute('data-mounted', 'true');
          window.paypal!.Buttons({
            style: { layout: 'vertical', shape: 'rect', label: 'subscribe', color: tier === 'pro' ? 'silver' : 'gold', height: 42 },
            createSubscription: (_data: unknown, actions: any) => actions.subscription.create({
              plan_id: planId,
              custom_id: `${result.workspaceId}:${result.userId}`,
            }),
            onApprove: async (data: { subscriptionID?: string }) => {
              if (!data.subscriptionID) { setNotice('O PayPal não devolveu a referência da subscrição.'); return; }
              try {
                await api.activatePayPalSubscription({ subscriptionId: data.subscriptionID, plan: tier });
                setConfig(current => current ? { ...current, currentPlan: tier, subscriptionStatus: 'ACTIVE' } : current);
                setNotice('Subscrição confirmada. O teu plano foi atualizado.');
              } catch (error) {
                setNotice(error instanceof Error ? error.message : 'Não foi possível confirmar a subscrição.');
              }
            },
            onCancel: () => setNotice('O pagamento foi cancelado. Não foi feita qualquer alteração ao plano.'),
            onError: () => setNotice('O PayPal não conseguiu concluir o checkout. Tenta novamente.'),
          }).render(selector).catch(() => setNotice('Não foi possível carregar o checkout PayPal.'));
        };
        mount('#ember-paypal-pro', result.proPlanId!, 'pro');
        mount('#ember-paypal-business', result.businessPlanId!, 'business');
      };

      if (window.paypal) { renderButtons(); return; }
      const existing = document.getElementById('ember-paypal-sdk') as HTMLScriptElement | null;
      if (existing) {
        existing.addEventListener('load', renderButtons, { once: true });
        existing.addEventListener('error', () => setNotice('Não foi possível carregar o PayPal.'), { once: true });
        return;
      }
      const script = document.createElement('script');
      script.id = 'ember-paypal-sdk';
      // The v5 JavaScript SDK is always loaded from www.paypal.com.
      // Sandbox credentials select the Sandbox environment; the SDK script host does not change.
      script.src = `https://www.paypal.com/sdk/js?client-id=${encodeURIComponent(result.clientId!)}&currency=EUR&vault=true&intent=subscription&components=buttons&enable-funding=card`;
      script.async = true;
      script.onload = renderButtons;
      script.onerror = () => setNotice('Não foi possível carregar o PayPal.');
      document.head.appendChild(script);
    }).catch((error) => {
      if (!cancelled) { setLoading(false); setNotice(error instanceof Error ? error.message : 'Não foi possível carregar os pagamentos.'); }
    });
    return () => { cancelled = true; };
  }, []);

  const canCheckout = Boolean(config?.enabled && config.canManageBilling && config.clientId && config.proPlanId && config.businessPlanId);
  const currentLabel = config?.currentPlan === 'pro' ? 'EMBER Pro ativo' : config?.currentPlan === 'business' ? 'EMBER Business ativo' : '';

  const cancelSubscription = async () => {
    if (!window.confirm('Queres mesmo cancelar a subscrição? O PayPal deixará de renovar este plano.')) return;
    setCancelling(true);
    setNotice('');
    try {
      await api.cancelPayPalSubscription();
      setConfig(current => current ? { ...current, currentPlan: 'free', subscriptionStatus: 'CANCELLED' } : current);
      setNotice('Subscrição cancelada. O plano gratuito fica ativo.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Não foi possível cancelar a subscrição.');
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <section className="relative overflow-hidden rounded-2xl border border-[#789b80]/25 bg-[radial-gradient(ellipse_at_top_right,rgba(105,153,117,.2),transparent_48%),linear-gradient(135deg,#151b16,#0e1110_70%)] p-6 sm:p-10">
        <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[.22em] text-[#a8c9ae]"><Sparkles size={15}/> Mais do que um assistente</div>
        <h2 className="mt-4 max-w-3xl text-3xl font-medium tracking-tight text-[#f0f4ef] sm:text-5xl sm:leading-[1.12]">Não precisas de mais um chatbot. Precisas de fazer o teu negócio avançar.</h2>
        <p className="mt-5 max-w-2xl text-sm leading-7 text-[#a6b0a8]">A EMBER junta inteligência, vendas e ferramentas de crescimento num só espaço. Percebe o que está a acontecer, descobre oportunidades e transforma ideias em próximos passos — sem precisares de montar tudo sozinho.</p>
        <div className="mt-7 flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-2 rounded-full border border-[#789b80]/25 bg-[#789b80]/10 px-3 py-2 text-[11px] text-[#c2d8c5]"><span className="h-1.5 w-1.5 rounded-full bg-[#9bc6a3]"/> Começa grátis · sem cartão</span>
          <span className="text-[11px] text-neutral-500">Escolhe o plano quando fizer sentido para ti.</span>
        </div>
      </section>
      <section className="grid gap-3 md:grid-cols-3">
        {pillars.map(({icon:Icon,title,text}) => (
          <div key={title} className="rounded-xl border border-white/[.07] bg-white/[.025] p-5">
            <Icon size={18} className="text-[#a8c9ae]"/>
            <h3 className="mt-3 text-sm font-medium text-neutral-100">{title}</h3>
            <p className="mt-2 text-xs leading-6 text-neutral-500">{text}</p>
          </div>
        ))}
      </section>
      <section className="space-y-2">
        <div className="text-[10px] font-semibold uppercase tracking-[.2em] text-[#a8c9ae]">Planos EMBER</div>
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
                <Icon size={17} className={index === 2 ? 'text-[#d5ad78]' : index === 1 ? 'text-[#a8c9ae]' : 'text-neutral-400'} />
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
                    <Check size={15} className="mt-0.5 shrink-0 text-[#9bc6a3]"/>{item}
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
            </section>
          );
        })}
      </div>
      <section className="rounded-2xl border border-white/[.08] bg-[#111312] p-6 sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div><div className="text-[10px] font-semibold uppercase tracking-[.2em] text-[#a8c9ae]">Checkout seguro</div><h2 className="mt-2 text-xl font-medium text-white">Escolhe o teu plano</h2><p className="mt-2 max-w-2xl text-xs leading-6 text-neutral-400">Pagamento recorrente mensal processado pelo PayPal. Os dados do cartão são tratados pelo PayPal e não passam pelos servidores da EMBER.</p></div>
          {currentLabel && <span className="rounded-full border border-[#789b80]/30 bg-[#789b80]/10 px-3 py-2 text-xs text-[#c2d8c5]">{currentLabel}</span>}
        </div>
        {loading ? <p className="mt-5 text-xs text-neutral-500">A verificar disponibilidade do checkout…</p> : config && !config.canManageBilling ? <p className="mt-5 rounded-lg border border-white/[.07] bg-black/20 p-4 text-xs leading-6 text-neutral-400">Só o proprietário do espaço de trabalho pode gerir a subscrição.</p> : !canCheckout ? <p className="mt-5 rounded-lg border border-white/[.07] bg-black/20 p-4 text-xs leading-6 text-neutral-400">O checkout PayPal ainda não está configurado neste servidor. A integração fica preparada, mas não aceita pagamentos até serem configurados e testados os IDs dos planos e as credenciais do PayPal.</p> : config?.currentPlan !== 'free' ? <p className="mt-5 text-xs leading-6 text-neutral-400">Já existe uma subscrição ativa neste espaço de trabalho. Para evitar cobranças duplicadas, cancela primeiro a atual no PayPal antes de mudar de plano.</p> : (
          <div className="mt-6 grid gap-5 md:grid-cols-2">
            <div className="rounded-xl border border-[#a8c9ae]/20 bg-[#151b16] p-4"><div className="text-sm font-medium text-white">EMBER Pro · 9,99 €/mês</div><div className="mt-1 text-xs text-neutral-400">Para negócios que estão a crescer.</div><div id="ember-paypal-pro" className="mt-4 min-h-11"/></div>
            <div className="rounded-xl border border-[#b98a55]/25 bg-[#211b14]/50 p-4"><div className="text-sm font-medium text-white">EMBER Business · 24,99 €/mês</div><div className="mt-1 text-xs text-neutral-400">Para operações com várias lojas e equipa.</div><div id="ember-paypal-business" className="mt-4 min-h-11"/></div>
          </div>
        )}
        {config?.currentPlan !== 'free' && config?.canManageBilling && (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/[.08] bg-black/20 p-4">
            <div><p className="text-xs font-medium text-neutral-200">Gerir subscrição</p><p className="mt-1 text-[11px] leading-5 text-neutral-500">Podes cancelar a renovação através da EMBER. O estado será confirmado pelo PayPal.</p></div>
            <button type="button" onClick={cancelSubscription} disabled={cancelling} className="rounded-lg border border-red-400/20 px-4 py-2 text-xs font-medium text-red-200 transition hover:bg-red-400/10 disabled:opacity-50">{cancelling ? 'A cancelar…' : 'Cancelar subscrição'}</button>
          </div>
        )}
        {notice && <p role="status" className="mt-4 rounded-lg border border-white/[.08] bg-black/20 p-3 text-xs leading-5 text-neutral-300">{notice}</p>}
        <p className="mt-5 text-[10px] leading-5 text-neutral-600">Os planos e preços são apresentados em euros. O checkout só fica disponível depois de configurados os planos EUR mensais no PayPal e de confirmada a elegibilidade da conta para subscrições. A comissão de 3% sobre vendas das lojas não está incluída neste checkout.</p>
      </section>
      <section className="rounded-xl border border-white/[.07] bg-white/[.025] px-5 py-4">
        <h3 className="text-xs font-medium text-neutral-200">O teu negócio não fica preso a um plano.</h3>
        <p className="mt-1 text-xs leading-5 text-neutral-500">Projetos ilimitados em todos os planos. Começa com uma loja e evolui para várias quando precisares. Os limites dos planos pagos ainda terão de ser aplicados tecnicamente antes do lançamento comercial.</p>
      </section>
    </div>
  );
}
