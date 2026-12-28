import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Check, ChevronDown, Eye, Globe, Layout, Monitor, Plus, Save, Smartphone, Sparkles, Trash2, Type, X } from 'lucide-react';
import './WebsiteBuilder.css';

type SectionType = 'hero' | 'about' | 'services' | 'products' | 'contact';
type Section = { id: string; type: SectionType; eyebrow: string; title: string; body: string; button: string };
type Draft = { business: string; category: string; tagline: string; accent: string; sections: Section[] };

const initialDraft: Draft = {
  business: 'Atelier Forma',
  category: 'Estúdio de design',
  tagline: 'Objetos com intenção. Espaços com identidade.',
  accent: '#b89a5a',
  sections: [
    { id: 'hero', type: 'hero', eyebrow: 'DESIGN · OBJETOS · INTERIORES', title: 'A beleza está no que permanece.', body: 'Criamos peças e espaços que equilibram forma, função e matéria. Design pensado para fazer parte da vida.', button: 'Conhecer o atelier' },
    { id: 'about', type: 'about', eyebrow: 'A NOSSA FILOSOFIA', title: 'Menos ruído. Mais significado.', body: 'Acreditamos num design honesto, em materiais que envelhecem bem e em escolhas feitas com cuidado. Cada projeto começa por ouvir, observar e compreender.', button: 'A nossa história' },
    { id: 'services', type: 'services', eyebrow: 'O QUE FAZEMOS', title: 'Do primeiro esboço ao detalhe final.', body: 'Identidade visual, direção criativa e espaços concebidos à medida de cada história.', button: 'Explorar serviços' },
    { id: 'products', type: 'products', eyebrow: 'SELEÇÃO DO ATELIER', title: 'Peças escolhidas para durar.', body: 'Uma coleção cuidada de objetos, materiais e pequenos essenciais para o quotidiano.', button: 'Ver coleção' },
    { id: 'contact', type: 'contact', eyebrow: 'VAMOS CONVERSAR', title: 'O próximo projeto começa aqui.', body: 'Conta-nos o que estás a imaginar. Gostamos de começar com uma boa conversa.', button: 'Entrar em contacto' },
  ],
};
const names: Record<SectionType, string> = { hero: 'Capa', about: 'Sobre', services: 'Serviços', products: 'Produtos', contact: 'Contacto' };
const storageKey = 'ember-studio-draft-v1';
const makeId = () => Math.random().toString(36).slice(2, 10);

function readDraft(): Draft {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return initialDraft;
    const value = JSON.parse(raw) as Draft;
    return value && Array.isArray(value.sections) && value.sections.length ? value : initialDraft;
  } catch { return initialDraft; }
}

function PreviewSection({ section, selected, onSelect, accent }: { section: Section; selected: boolean; onSelect: () => void; accent: string }) {
  return (
    <section className={['studio-site-section', 'studio-section-' + section.type, selected ? 'is-selected' : ''].join(' ')} onClick={onSelect}>
      <div className="studio-section-inner">
        <span className="studio-eyebrow" style={{ color: accent }}>{section.eyebrow}</span>
        <h1>{section.title}</h1>
        <p>{section.body}</p>
        <span className="studio-site-cta">{section.button} <b>↗</b></span>
      </div>
      {section.type === 'hero' && <div className="studio-hero-art" aria-hidden="true"><div className="studio-art-circle"/><div className="studio-art-card"><span>FORMA</span><strong>01</strong></div></div>}
      {section.type === 'services' && <div className="studio-service-lines"><span>01　Identidade</span><span>02　Direção criativa</span><span>03　Espaços</span></div>}
      {section.type === 'products' && <div className="studio-product-tiles"><i/><i/><i/></div>}
    </section>
  );
}

export default function WebsiteBuilder() {
  const [draft, setDraft] = useState<Draft>(initialDraft);
  const [selectedId, setSelectedId] = useState('hero');
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [preview, setPreview] = useState(false);
  const [saved, setSaved] = useState(true);
  const [toast, setToast] = useState('');
  const [showBrief, setShowBrief] = useState(true);
  const [mobileSidebar, setMobileSidebar] = useState(false);
  const [brief, setBrief] = useState({ business: 'Atelier Forma', category: 'Estúdio de design', tagline: 'Objetos com intenção. Espaços com identidade.' });

  useEffect(() => { setDraft(readDraft()); }, []);
  const selected = useMemo(() => draft.sections.find(section => section.id === selectedId) ?? draft.sections[0], [draft.sections, selectedId]);
  const changeDraft = (patch: Partial<Draft>) => { setDraft(current => ({ ...current, ...patch })); setSaved(false); };
  const changeSection = (patch: Partial<Section>) => {
    if (!selected) return;
    changeDraft({ sections: draft.sections.map(section => section.id === selected.id ? { ...section, ...patch } : section) });
  };
  const notify = (message: string) => { setToast(message); window.setTimeout(() => setToast(''), 2600); };
  const save = () => {
    try { localStorage.setItem(storageKey, JSON.stringify(draft)); setSaved(true); notify('Rascunho guardado neste dispositivo.'); }
    catch { notify('Não foi possível guardar o rascunho.'); }
  };
  const createFromBrief = () => {
    changeDraft({ business: brief.business.trim() || 'O meu negócio', category: brief.category.trim() || 'Negócio', tagline: brief.tagline.trim() || 'Uma presença digital à tua medida.' });
    setShowBrief(false);
    notify('Identidade atualizada. Continua a personalizar o website.');
  };
  const addSection = (type: SectionType) => {
    const section: Section = { id: makeId(), type, eyebrow: names[type].toUpperCase(), title: type === 'hero' ? 'Uma primeira impressão memorável.' : 'Uma nova secção para a tua marca.', body: 'Adiciona uma descrição clara e útil para quem visita o teu website.', button: 'Saber mais' };
    changeDraft({ sections: [...draft.sections, section] }); setSelectedId(section.id); setMobileSidebar(false);
  };
  const moveSection = (direction: -1 | 1) => {
    const index = draft.sections.findIndex(section => section.id === selectedId);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= draft.sections.length) return;
    const sections = [...draft.sections]; [sections[index], sections[target]] = [sections[target], sections[index]];
    changeDraft({ sections });
  };
  const removeSection = () => {
    if (!selected || draft.sections.length <= 1) return;
    const sections = draft.sections.filter(section => section.id !== selected.id);
    changeDraft({ sections }); setSelectedId(sections[0].id);
  };

  return (
    <div className="studio-shell" style={{ '--studio-accent': draft.accent } as React.CSSProperties}>
      <header className="studio-topbar">
        <a className="studio-brand" href="/" aria-label="EMBER"><span className="studio-brand-mark">E</span><b>EMBER</b><small>STUDIO</small></a>
        <div className="studio-project-name"><span/> {draft.business} <em>RASCUNHO</em></div>
        <div className="studio-top-actions"><span className={saved ? 'studio-save-state' : 'studio-save-state pending'}><i/>{saved ? 'Guardado' : 'Por guardar'}</span><button className="studio-btn studio-btn-muted" onClick={save}><Save size={15}/> Guardar</button><button className="studio-btn studio-btn-primary" onClick={() => setPreview(!preview)}><Eye size={15}/>{preview ? 'Voltar ao editor' : 'Pré-visualizar'}</button></div>
      </header>
      <div className="studio-workspace">
        <aside className={mobileSidebar ? 'studio-sidebar studio-sidebar-open' : 'studio-sidebar'}>
          <div className="studio-panel-heading"><div><small>O TEU WEBSITE</small><h2>Estrutura</h2></div><button className="studio-close-mobile" onClick={() => setMobileSidebar(false)} aria-label="Fechar"><X size={18}/></button></div>
          <button className="studio-project-card" onClick={() => setShowBrief(!showBrief)}><span><Globe size={17}/></span><div><b>{draft.business}</b><small>{draft.category}</small></div><ChevronDown size={15}/></button>
          {showBrief && <div className="studio-brief"><label>Nome do negócio<input value={brief.business} onChange={e => setBrief({ ...brief, business: e.target.value })}/></label><label>Área de atividade<input value={brief.category} onChange={e => setBrief({ ...brief, category: e.target.value })}/></label><label>Frase principal<input value={brief.tagline} onChange={e => setBrief({ ...brief, tagline: e.target.value })}/></label><button onClick={createFromBrief}><Sparkles size={14}/> Atualizar identidade</button></div>}
          <div className="studio-list-heading"><span>PÁGINA INICIAL</span><button onClick={() => addSection('about')} aria-label="Adicionar secção"><Plus size={16}/></button></div>
          <div className="studio-section-list">{draft.sections.map((section, index) => <button key={section.id} className={selectedId === section.id && !preview ? 'studio-section-item active' : 'studio-section-item'} onClick={() => { setSelectedId(section.id); setPreview(false); }}><span className="studio-section-index">{String(index + 1).padStart(2, '0')}</span><span className="studio-section-copy"><b>{names[section.type]}</b><small>{section.title}</small></span><span className="studio-drag-dots">⠿</span></button>)}</div>
          <div className="studio-add-section"><small>ADICIONAR SECÇÃO</small><div>{(['about','services','products','contact'] as SectionType[]).map(type => <button key={type} onClick={() => addSection(type)}><Plus size={13}/>{names[type]}</button>)}</div></div>
          <div className="studio-sidebar-footer"><span>E</span><div><b>Workspace pessoal</b><small>Rascunho local</small></div></div>
        </aside>
        <main className="studio-canvas">
          <div className="studio-canvas-toolbar"><div className="studio-breadcrumb">Website <span>/</span> Página inicial <span>/</span> <b>{preview ? 'Pré-visualização' : 'Editor visual'}</b></div><div className="studio-device-switch"><button className={device === 'desktop' ? 'active' : ''} onClick={() => setDevice('desktop')} aria-label="Desktop"><Monitor size={16}/></button><button className={device === 'mobile' ? 'active' : ''} onClick={() => setDevice('mobile')} aria-label="Telemóvel"><Smartphone size={16}/></button></div><button className="studio-mobile-menu" onClick={() => setMobileSidebar(true)} aria-label="Abrir estrutura"><Layout size={18}/></button></div>
          <div className="studio-stage"><div className={device === 'mobile' ? 'studio-browser mobile' : 'studio-browser'}><div className="studio-browser-bar"><span/><span/><span/><div>⌑　{draft.business.toLowerCase().replace(/\s+/g, '')}.pt</div></div><div className="studio-site">
            <nav className="studio-site-nav"><b>{draft.business}</b><div><span>Início</span><span>Sobre</span><span>Serviços</span><span>Contacto</span></div><button>Vamos conversar ↗</button></nav>
            {draft.sections.map(section => <PreviewSection key={section.id} section={section} selected={!preview && selectedId === section.id} onSelect={() => { setSelectedId(section.id); setPreview(false); }} accent={draft.accent}/>)}
            <footer className="studio-site-footer"><b>{draft.business}</b><span>{draft.tagline}</span><small>© {new Date().getFullYear()} · Todos os direitos reservados</small></footer>
          </div></div></div>
          <div className="studio-canvas-footer"><span><i/> Pré-visualização em tempo real</span><span>Alterações guardadas como rascunho</span></div>
        </main>
        <aside className="studio-inspector">
          <div className="studio-panel-heading"><div><small>PERSONALIZAÇÃO</small><h2>{preview ? 'Pré-visualização' : selected ? names[selected.type] : 'Design'}</h2></div><span className="studio-inspector-icon"><Type size={16}/></span></div>
          {!preview && selected ? <div className="studio-inspector-content">
            <div className="studio-inspector-group"><h3><Type size={14}/> Conteúdo</h3><label>Pequeno título<input value={selected.eyebrow} onChange={e => changeSection({ eyebrow: e.target.value })}/></label><label>Título principal<textarea rows={3} value={selected.title} onChange={e => changeSection({ title: e.target.value })}/></label><label>Descrição<textarea rows={4} value={selected.body} onChange={e => changeSection({ body: e.target.value })}/></label><label>Texto do botão<input value={selected.button} onChange={e => changeSection({ button: e.target.value })}/></label></div>
            <div className="studio-inspector-group"><h3><Sparkles size={14}/> Identidade visual</h3><label>Cor de destaque<div className="studio-color-field"><input type="color" value={draft.accent} onChange={e => changeDraft({ accent: e.target.value })}/><span>{draft.accent.toUpperCase()}</span></div></label></div>
            <div className="studio-inspector-group"><h3><Layout size={14}/> Organização</h3><div className="studio-order-actions"><button onClick={() => moveSection(-1)} title="Mover para cima"><ArrowUp size={15}/> Subir</button><button onClick={() => moveSection(1)} title="Mover para baixo"><ArrowDown size={15}/> Descer</button></div><button className="studio-delete-section" onClick={removeSection} disabled={draft.sections.length <= 1}><Trash2 size={14}/> Remover secção</button></div>
          </div> : <div className="studio-preview-note"><Eye size={19}/><b>Estás a ver o teu website</b><p>Escolhe um dispositivo para verificar a apresentação. Volta ao editor para continuar a personalizar.</p></div>}
          <div className="studio-inspector-bottom"><span>STUDIO · VERSÃO INICIAL</span><span><Check size={13}/> Rascunho privado</span></div>
        </aside>
      </div>
      {toast && <div className="studio-toast"><Check size={15}/>{toast}</div>}
    </div>
  );
}
