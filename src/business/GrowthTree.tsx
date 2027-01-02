import React from 'react';

type Props = { salesCount: number; projectCount: number; goalCount: number; nextStep: { title: string; detail: string; action: string; section: string }; isDemo: boolean; onNavigate: (section: string) => void; showNextStep?: boolean };

export default function GrowthTree({ salesCount, projectCount, goalCount, nextStep, isDemo, onNavigate, showNextStep = true }: Props) {
  const stage = salesCount >= 50 ? 5 : salesCount >= 20 ? 4 : salesCount >= 5 ? 3 : salesCount >= 1 ? 2 : projectCount > 0 || goalCount > 0 ? 1 : 0;
  const nextAt = [1, 1, 5, 20, 50, null][stage];
  const progress = nextAt ? Math.min(100, Math.round((salesCount / nextAt) * 100)) : 100;
  const stageLabel = ['A começar', 'Primeiras raízes', 'Primeira venda', 'A ganhar ritmo', 'A florescer', 'Árvore estabelecida'][stage];
  const leaves = Math.max(2, Math.min(18, Math.round((stage / 5) * 16) + 2));
  const leafPositions = [
    [72,35],[96,25],[120,35],[52,57],[82,61],[111,58],[139,54],[66,83],[96,82],
    [126,81],[43,94],[151,91],[82,108],[111,108],[59,119],[137,119],[96,132],[25,76]
  ];

  return <div className="ember-growth-layout">
    <div className="ember-growth-illustration" aria-label="Árvore que representa o crescimento do negócio">
      <svg viewBox="0 0 176 174" className="ember-growth-tree" fill="none" role="img" aria-hidden="true">
        <defs>
          <linearGradient id="ember-trunk" x1="88" y1="65" x2="88" y2="158" gradientUnits="userSpaceOnUse"><stop stopColor="#9B8B70"/><stop offset="1" stopColor="#5E705B"/></linearGradient>
          <radialGradient id="ember-canopy" cx="0" cy="0" r="1" gradientTransform="matrix(70 0 0 67 91 65)" gradientUnits="userSpaceOnUse"><stop stopColor="#9FC5A3" stopOpacity=".22"/><stop offset="1" stopColor="#54785C" stopOpacity="0"/></radialGradient>
        </defs>
        <circle cx="89" cy="72" r="67" fill="url(#ember-canopy)"/>
        <path d="M88 151C82 129 91 105 88 78M88 111C70 99 59 83 57 66M89 102C106 88 117 71 119 51M87 128C72 120 64 112 57 99M91 125C108 116 121 105 132 91" stroke="url(#ember-trunk)" strokeWidth="5" strokeLinecap="round"/>
        <path d="M88 151C70 157 55 161 39 166M88 151C105 158 122 162 140 166" stroke="#789B80" strokeOpacity=".7" strokeWidth="2" strokeLinecap="round"/>
        {leafPositions.slice(0, leaves).map(([x,y],i)=><ellipse key={i} cx={x} cy={y} rx={i%3===0?8:7} ry={i%3===0?5.5:5} transform={'rotate('+(i%2?28:-28)+' '+x+' '+y+')'} fill={i%4===0?'#A5C9A8':i%3===0?'#83A98A':'#54785C'} fillOpacity=".96"/>)}
        <path d="M88 18C91 13 95 11 100 10" stroke="#A5C9A8" strokeOpacity=".55" strokeWidth="1.5" strokeLinecap="round"/>
      </svg>
    </div>
    <div className="ember-growth-copy">
      <div className="ember-growth-eyebrow">A TUA ÁRVORE</div>
      <div className="ember-growth-stage">{stageLabel}</div>
      {showNextStep && <div className="ember-growth-next-step">
        <div className="ember-growth-next-label">PRÓXIMO PASSO</div>
        <div className="ember-growth-next-title">{nextStep.title}</div>
        <p>{nextStep.detail}</p>
        {isDemo && <div className="ember-growth-demo-note">Dados de demonstração</div>}
        <button type="button" onClick={() => onNavigate(nextStep.section)}>{nextStep.action}<span aria-hidden="true"> →</span></button>
      </div>}
      <div className="ember-growth-counts">{salesCount} vendas <span>·</span> {projectCount} projetos <span>·</span> {goalCount} objetivos</div>
      <div className="ember-growth-progress">
        <div className="ember-growth-progress-label"><span>{nextAt ? 'Próximo marco' : 'Todos os marcos atingidos'}</span><strong>{nextAt ? salesCount+' / '+nextAt+' vendas' : '100%'}</strong></div>
        <div className="ember-growth-track"><div style={{width:progress+'%'}}/></div>
      </div>
    </div>
  </div>;
}
