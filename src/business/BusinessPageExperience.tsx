import React from 'react';
import { Activity, ArrowUpRight, BarChart3, Bot, Globe2, LayoutDashboard, Megaphone, Settings, ShoppingBag, Sparkles, Store, Zap, Crown } from 'lucide-react';

type Section = 'Overview'|'Lojas'|'EMBER AI'|'Intelligence'|'Commerce'|'Orders'|'Analytics'|'Website Studio'|'Ads Studio'|'Automations'|'Plans'|'Settings';
type Props = {
  section: Section;
  onNavigate: (section: Section) => void;
  business: string;
  salesCount: number;
  projectCount: number;
  isDemo: boolean;
};

const groups = [
  { label: 'Visão geral', items: [{ id: 'Overview' as const, label: 'Overview', icon: LayoutDashboard }] },
  { label: 'Negócio', items: [
    { id: 'Lojas' as const, label: 'Lojas', icon: Store },
    { id: 'Commerce' as const, label: 'Comércio', icon: ShoppingBag },
    { id: 'Orders' as const, label: 'Encomendas', icon: ShoppingBag },
    { id: 'Analytics' as const, label: 'Análise', icon: BarChart3 },
    { id: 'Intelligence' as const, label: 'Intelligence', icon: Activity },
  ]},
  { label: 'Criar e crescer', items: [
    { id: 'EMBER AI' as const, label: 'EMBER AI', icon: Bot },
    { id: 'Website Studio' as const, label: 'Website Studio', icon: Globe2 },
    { id: 'Ads Studio' as const, label: 'Ads Studio', icon: Megaphone },
    { id: 'Automations' as const, label: 'Automações', icon: Zap },
  ]},
  { label: 'Conta', items: [
    { id: 'Plans' as const, label: 'Planos', icon: Crown },
    { id: 'Settings' as const, label: 'Definições', icon: Settings },
  ]},
];

const copy: Record<Section, { eyebrow: string; title: string; description: string; action?: Section; actionLabel?: string }> = {
  Overview: { eyebrow: 'O teu espaço de trabalho', title: 'O negócio, com outra perspetiva.', description: 'Os sinais importantes, as decisões e o próximo passo — reunidos num só lugar.', action: 'EMBER AI', actionLabel: 'Falar com a EMBER' },
  Lojas: { eyebrow: 'Estrutura do negócio', title: 'As tuas lojas.', description: 'Organiza projetos, objetivos e liga as plataformas onde vendes.', action: 'Commerce', actionLabel: 'Ver comércio' },
  'EMBER AI': { eyebrow: 'Inteligência e execução', title: 'Pensa em voz alta. A EMBER trata do resto.', description: 'Descreve o que queres melhorar e transforma ideias em trabalho concreto.' },
  Intelligence: { eyebrow: 'Inteligência do negócio', title: 'Percebe o que está por trás dos números.', description: 'Encontra padrões, oportunidades e decisões com impacto.' },
  Commerce: { eyebrow: 'Operações', title: 'Tudo o que vendes, sob controlo.', description: 'Acompanha receita, catálogo, inventário e integrações.' , action: 'Orders', actionLabel: 'Ver encomendas' },
  Orders: { eyebrow: 'Operações', title: 'Encomendas.', description: 'Acompanha o estado das vendas e mantém a operação organizada.' },
  Analytics: { eyebrow: 'Desempenho', title: 'Os números contam uma história.', description: 'Explora tendências, desempenho e evolução do negócio.' },
  'Website Studio': { eyebrow: 'Presença digital', title: 'A tua próxima montra começa aqui.', description: 'Cria e melhora o teu website com a ajuda da EMBER.' },
  'Ads Studio': { eyebrow: 'Aquisição', title: 'Campanhas com intenção.', description: 'Prepara comunicação e campanhas para chegar às pessoas certas.' },
  Automations: { eyebrow: 'Sistemas', title: 'Menos tarefas repetidas.', description: 'Cria processos que mantêm o negócio em movimento.' },
  Plans: { eyebrow: 'EMBER Business', title: 'Um plano à medida do teu crescimento.', description: 'Descobre as ferramentas e capacidades disponíveis.' },
  Settings: { eyebrow: 'Workspace', title: 'As definições do teu espaço.', description: 'Gere a conta, equipa e preferências do negócio.' },
};

export function BusinessSectionNavigation({ section, onNavigate }: Pick<Props, 'section'|'onNavigate'>) {
  return <nav aria-label="Navegação rápida das áreas" className="ember-section-nav">
    {groups.map(group => <div className="ember-section-nav-group" key={group.label}>
      <span className="ember-section-nav-label">{group.label}</span>
      <div className="ember-section-nav-items">
        {group.items.map(item => <button key={item.id} type="button" aria-label={"Abrir " + item.label} aria-current={section === item.id ? 'page' : undefined} onClick={() => onNavigate(item.id)} className={section === item.id ? 'ember-section-link is-active' : 'ember-section-link'}>
          <item.icon size={14} strokeWidth={1.8}/><span>{item.label}</span>
        </button>)}
      </div>
    </div>)}
  </nav>;
}

export default function BusinessPageExperience({ section, onNavigate, business, salesCount, projectCount, isDemo }: Props) {
  const page = copy[section];
  return <section className="ember-page-experience" aria-label={page.title}>
    <div className="ember-page-heading">
      <div className="ember-page-heading-copy">
        <div className="ember-page-eyebrow"><span className="ember-live-dot"/> {page.eyebrow} <span className="ember-page-divider">/</span> {business}</div>
        <h1>{page.title}</h1>
        <p>{page.description}</p>
      </div>
      <div className="ember-page-heading-meta">
        {isDemo && <span className="ember-demo-chip">Ambiente de demonstração</span>}
        {page.action && <button type="button" className="ember-page-action" onClick={() => onNavigate(page.action!)}>{page.actionLabel}<ArrowUpRight size={14}/></button>}
      </div>
    </div>
    <div className="ember-workspace-snapshot" aria-label="Resumo do workspace">
      <div><span>Projetos ativos</span><strong>{projectCount}</strong></div>
      <div><span>Registos de venda</span><strong>{salesCount}</strong></div>
      <div><span>Estado dos dados</span><strong className={salesCount ? 'is-connected' : 'is-waiting'}>{salesCount ? 'Com dados' : 'Por ligar'}</strong></div>
    </div>
  </section>;
}
