import React, { useState } from 'react';
import {
  LayoutDashboard, Store, Sparkles, BrainCircuit, ShoppingBag, Package,
  ChartNoAxesCombined, PanelsTopLeft, Megaphone, Workflow, Crown, Settings,
  Bell, Search, ChevronDown, ArrowUpRight, ArrowRight, Plus, MoreHorizontal,
  CalendarDays, CircleHelp, Menu, X, Check, Clock3, TrendingUp, Wallet,
  Users, ShoppingCart, Zap
} from 'lucide-react';
import './business-dashboard.css';

const nav = [
  { label: 'Visão geral', icon: LayoutDashboard },
  { label: 'Lojas', icon: Store },
  { label: 'EMBER AI', icon: Sparkles },
  { label: 'Inteligência', icon: BrainCircuit },
  { label: 'Comércio', icon: ShoppingBag },
  { label: 'Encomendas', icon: Package },
  { label: 'Análise', icon: ChartNoAxesCombined },
  { label: 'Criador de sites', icon: PanelsTopLeft },
  { label: 'Anúncios', icon: Megaphone },
  { label: 'Automações', icon: Workflow },
  { label: 'Planos e Premium', icon: Crown },
  { label: 'Definições', icon: Settings },
];

const bars = [
  { day: 'Seg', now: 340, before: 290 },
  { day: 'Ter', now: 320, before: 260 },
  { day: 'Qua', now: 390, before: 310 },
  { day: 'Qui', now: 370, before: 330 },
  { day: 'Sex', now: 480, before: 390 },
  { day: 'Sáb', now: 600, before: 460 },
  { day: 'Dom', now: 460, before: 350 },
];

const products = [
  { name: 'Produto A', value: '1 184,00 €', share: '40,0%', width: 100 },
  { name: 'Produto B', value: '805,00 €', share: '27,2%', width: 68 },
  { name: 'Produto C', value: '592,00 €', share: '20,0%', width: 50 },
  { name: 'Restantes', value: '379,00 €', share: '12,8%', width: 32 },
];

export default function BusinessDashboard() {
  const [active, setActive] = useState('Visão geral');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [done, setDone] = useState(false);
  const [period, setPeriod] = useState('Últimos 7 dias');

  return (
    <div className="eb-shell">
      <aside className={`eb-sidebar ${mobileOpen ? 'is-open' : ''}`}>
        <div className="eb-brand"><span className="eb-mark">E</span><span>EMBER <small>BUSINESS</small></span><button className="eb-close" onClick={() => setMobileOpen(false)}><X size={18}/></button></div>
        <div className="eb-workspace"><span className="eb-store-dot"/> A minha empresa <ChevronDown size={14}/></div>
        <div className="eb-nav-label">ESPAÇO DE TRABALHO</div>
        <nav className="eb-nav">
          {nav.map(({label, icon: Icon}) => <button key={label} className={active === label ? 'active' : ''} onClick={() => {setActive(label);setMobileOpen(false);}}><Icon size={17}/><span>{label}</span>{label === 'EMBER AI' && <i className="eb-new">NOVO</i>}</button>)}
        </nav>
        <div className="eb-sidebar-bottom"><div className="eb-help"><CircleHelp size={17}/><span>Centro de ajuda</span><ArrowUpRight size={14}/></div><div className="eb-user"><div className="eb-avatar">F</div><div><strong>A minha conta</strong><small>Plano gratuito</small></div><MoreHorizontal size={17}/></div></div>
      </aside>

      {mobileOpen && <button className="eb-scrim" onClick={() => setMobileOpen(false)} aria-label="Fechar menu"/>}
      <main className="eb-main">
        <header className="eb-topbar">
          <button className="eb-menu" onClick={() => setMobileOpen(true)}><Menu size={20}/></button>
          <div className="eb-breadcrumb">Workspace <span>/</span> <strong>{active}</strong></div>
          <div className="eb-top-actions"><button className="eb-icon-btn"><Search size={17}/></button><button className="eb-icon-btn eb-notif"><Bell size={17}/><i/></button><div className="eb-profile"><div className="eb-avatar">F</div><ChevronDown size={14}/></div></div>
        </header>

        <div className="eb-content">
          <div className="eb-heading-row"><div><div className="eb-eyebrow"><span className="eb-live-dot"/> O TEU NEGÓCIO, NUM SÓ LUGAR</div><h1>{active}</h1><p>Acompanha o teu negócio e descobre o que fazer a seguir.</p></div><button className="eb-date"><CalendarDays size={16}/><span>{period}</span><ChevronDown size={14}/></button></div>
          <div className="eb-demo-note"><span/> Demonstração: os valores apresentados não são dados reais.</div>

          <section className="eb-next">
            <div className="eb-next-icon"><Zap size={19}/></div>
            <div className="eb-next-copy"><div className="eb-next-meta">O TEU PRÓXIMO PASSO <span>·</span> {done ? '1 de 5 concluídos' : '0 de 5 concluídos'}</div><h2>{done ? 'Boa! Já deste o primeiro passo.' : 'Cria a tua loja'}</h2><p>{done ? 'Agora podes avançar para adicionar os teus primeiros produtos.' : 'Ainda não tens uma loja ligada. Cria a tua loja para começares a juntar produtos e encomendas.'}</p><div className="eb-next-actions"><button className="eb-primary" onClick={() => setDone(true)}>{done ? 'Passo concluído' : 'Começar agora'} <ArrowRight size={15}/></button><button className="eb-text-btn" onClick={() => setActive('Lojas')}>Ver lojas</button></div></div>
            <div className="eb-next-progress"><div className="eb-progress-ring"><strong>{done ? '20%' : '0%'}</strong></div><small>Progresso inicial</small></div>
          </section>

          <section className="eb-kpis">
            <article className="eb-card eb-kpi"><div className="eb-kpi-top"><span>Receita</span><i><Wallet size={16}/></i></div><div className="eb-kpi-value">2 960,00 €</div><div className="eb-kpi-foot positive"><TrendingUp size={13}/> +13,8% <span>vs. 7 dias anteriores</span></div><div className="eb-spark"><svg viewBox="0 0 160 30" preserveAspectRatio="none"><path d="M0 25 C18 23 18 17 34 19 S54 26 68 14 S90 17 104 10 S130 16 160 2" /></svg></div></article>
            <article className="eb-card eb-kpi"><div className="eb-kpi-top"><span>Encomendas</span><i><ShoppingCart size={16}/></i></div><div className="eb-kpi-value">68</div><div className="eb-kpi-foot positive"><TrendingUp size={13}/> +8,2% <span>Últimos 7 dias</span></div><div className="eb-kpi-sub">Pedidos recebidos</div></article>
            <article className="eb-card eb-kpi"><div className="eb-kpi-top"><span>Conversão</span><i><Users size={16}/></i></div><div className="eb-kpi-value">2,5%</div><div className="eb-kpi-foot"><span>68 de 2 720 visitas</span></div><div className="eb-kpi-sub">Taxa de conversão</div></article>
            <article className="eb-card eb-kpi"><div className="eb-kpi-top"><span>Comissão EMBER</span><i><Sparkles size={16}/></i></div><div className="eb-kpi-value">88,80 €</div><div className="eb-kpi-foot"><span>3% da receita</span></div><div className="eb-kpi-sub">Comissão estimada</div></article>
          </section>

          <section className="eb-analytics">
            <article className="eb-card eb-chart-card"><div className="eb-card-head"><div><h3>Receita diária</h3><p>Compara o desempenho da tua loja ao longo da semana.</p></div><button className="eb-more"><MoreHorizontal size={18}/></button></div><div className="eb-legend"><span><i className="legend-now"/> Esta semana</span><span><i className="legend-before"/> Semana anterior</span></div><div className="eb-chart"><div className="eb-ylabels"><span>600 €</span><span>400 €</span><span>200 €</span><span>0 €</span></div><div className="eb-bars">{bars.map((b) => <div className="eb-bar-group" key={b.day}><div className="eb-bar-pair"><i style={{height:`${b.before/6}%`}}/><i style={{height:`${b.now/6}%`}}/></div><span>{b.day}</span></div>)}</div></div></article>
            <article className="eb-card eb-products"><div className="eb-card-head"><div><h3>Produtos mais vendidos</h3><p>Receita por produto</p></div><button className="eb-more"><MoreHorizontal size={18}/></button></div><div className="eb-product-list">{products.map(p => <div className="eb-product" key={p.name}><div className="eb-product-line"><span>{p.name}</span><strong>{p.value}</strong><small>{p.share}</small></div><div className="eb-track"><i style={{width:`${p.width}%`}}/></div></div>)}</div><button className="eb-view-all" onClick={() => setActive('Comércio')}>Ver todos os produtos <ArrowUpRight size={14}/></button></article>
          </section>
          <section className="eb-bottom-grid">
            <article className="eb-card eb-insight"><div className="eb-insight-icon"><Sparkles size={17}/></div><div><span className="eb-section-tag">INSIGHT DA EMBER AI</span><h3>Há espaço para crescer.</h3><p>Os teus dados de demonstração indicam que os produtos mais vendidos concentram a maioria da receita. Liga uma loja para receberes recomendações reais e personalizadas.</p><button onClick={() => setActive('EMBER AI')}>Explorar recomendações <ArrowRight size={14}/></button></div></article>
            <article className="eb-card eb-activity"><div className="eb-card-head"><div><h3>Atividade recente</h3><p>O que aconteceu no teu negócio</p></div><Clock3 size={16}/></div><div className="eb-empty"><div className="eb-empty-icon"><Package size={18}/></div><strong>Ainda sem atividade</strong><span>Quando ligares uma loja, vais encontrar aqui as atualizações.</span></div></article>
          </section>
          <footer className="eb-footer">EMBER BUSINESS <span>·</span> Feito para ajudar o teu negócio a crescer.</footer>
        </div>
      </main>
    </div>
  );
}
