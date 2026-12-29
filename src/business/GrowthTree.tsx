import React from 'react';

type Props = { salesCount: number; projectCount: number; goalCount: number };

const stages = [
  { title: 'Tudo começa com uma semente', detail: 'Cria o teu primeiro projeto para dar início ao caminho.' },
  { title: 'As primeiras raízes', detail: 'O teu projeto já existe. Os primeiros dados ajudam-no a ganhar forma.' },
  { title: 'O primeiro ramo', detail: 'Já há movimento registado. Cada venda acrescenta experiência.' },
  { title: 'A ganhar estrutura', detail: 'O negócio começa a criar consistência.' },
  { title: 'Novos ramos', detail: 'A atividade continua a crescer, com mais dados para orientar decisões.' },
  { title: 'Uma árvore mais forte', detail: 'Já existe um histórico relevante de atividade no teu projeto.' },
];

const leafPositions = [
  [132, 42, 8], [108, 57, 7], [151, 61, 8], [89, 83, 7], [126, 82, 9], [166, 87, 7],
  [103, 107, 8], [145, 111, 8], [78, 119, 6], [177, 119, 7], [119, 137, 7], [155, 143, 7],
  [94, 151, 6], [135, 165, 7], [171, 157, 6], [112, 184, 6], [151, 190, 6],
] as const;

export default function GrowthTree({ salesCount, projectCount, goalCount }: Props) {
  const stage = salesCount >= 100 ? 5 : salesCount >= 50 ? 4 : salesCount >= 20 ? 3 : salesCount >= 5 ? 2 : salesCount >= 1 ? 1 : projectCount > 0 ? 1 : 0;
  const nextAt = [1, 5, 20, 50, 100, null][stage];
  const progress = nextAt ? Math.min(100, Math.round((salesCount / nextAt) * 100)) : 100;
  const visibleLeaves = [0, 3, 6, 10, 14, 17][stage];
  const trunk = stage === 0
    ? 'M132 202 C130 190 133 179 132 167'
    : stage === 1
      ? 'M132 202 C130 180 134 153 132 119'
      : stage === 2
        ? 'M132 202 C127 173 136 143 132 93 M131 153 C115 142 108 129 104 111 M133 139 C148 130 155 116 159 99'
        : stage === 3
          ? 'M132 202 C127 170 137 132 132 72 M130 151 C111 138 99 119 95 91 M134 137 C154 126 165 105 169 82 M132 111 C119 96 115 79 116 64'
          : 'M132 202 C126 169 138 130 132 57 M130 160 C108 145 91 122 88 91 M134 147 C158 132 176 106 180 77 M132 119 C113 102 106 81 110 57 M134 103 C151 91 158 72 156 53 M130 174 C118 164 108 155 101 141';
  const branchCount = stage === 0 ? 0 : stage === 1 ? 0 : stage === 2 ? 2 : stage === 3 ? 3 : 5;
  return <section className="mb-7 overflow-hidden rounded-2xl border border-[#6b9877]/15 bg-[#0e130f] p-5 sm:p-6" aria-labelledby="growth-tree-title">
    <div className="grid items-center gap-5 md:grid-cols-[1fr_240px]">
      <div className="order-2 md:order-1">
        <div className="text-[9px] font-medium uppercase tracking-[.24em] text-[#91ad95]">O teu percurso</div>
        <h2 id="growth-tree-title" className="mt-2 text-xl font-medium tracking-tight text-[#edf3ed]">Cresce ao teu ritmo.</h2>
        <p className="mt-2 max-w-md text-xs leading-5 text-[#8d9a8f]">{stages[stage].detail} A árvore acompanha a atividade registada na EMBER, sem estimar resultados.</p>
        <div className="mt-5 flex flex-wrap gap-x-6 gap-y-3">
          <div><div className="text-lg font-semibold tabular-nums text-[#dce9dd]">{salesCount}</div><div className="text-[10px] text-[#748176]">Vendas registadas</div></div>
          <div><div className="text-lg font-semibold tabular-nums text-[#dce9dd]">{projectCount}</div><div className="text-[10px] text-[#748176]">Projetos</div></div>
          <div><div className="text-lg font-semibold tabular-nums text-[#dce9dd]">{goalCount}</div><div className="text-[10px] text-[#748176]">Metas definidas</div></div>
        </div>
        <div className="mt-5 max-w-sm">
          <div className="mb-2 flex items-center justify-between text-[10px]"><span className="text-[#829084]">{stages[stage].title}</span><span className="tabular-nums text-[#9fbaa3]">{nextAt ? salesCount + ' / ' + nextAt + ' vendas' : 'Percurso avançado'}</span></div>
          <div className="h-1 overflow-hidden rounded-full bg-white/[.07]"><div className="h-full rounded-full bg-[#668d6c] transition-[width] duration-700" style={{ width: progress + '%' }}/></div>
        </div>
        <p className="mt-3 text-[9px] leading-4 text-[#657267]">A evolução visual representa atividade registada, não lucro ou saúde financeira.</p>
      </div>
      <div className="order-1 flex items-center justify-center md:order-2" aria-hidden="true">
        <svg viewBox="0 0 264 232" className="h-[190px] w-full max-w-[240px]" fill="none">
          <path d="M37 207 C75 201 95 211 132 207 C169 203 194 210 228 204" stroke="#71836f" strokeOpacity=".24" strokeWidth="1.5" strokeLinecap="round"/>
          <path d="M132 204 C111 210 94 215 78 219 M132 204 C151 211 170 215 190 218 M132 204 C126 214 124 220 124 225 M132 204 C139 213 143 218 145 225" stroke="#71836f" strokeOpacity=".34" strokeWidth="2" strokeLinecap="round"/>
          <path d={trunk} stroke="#8b765d" strokeWidth={stage === 0 ? 3 : 5} strokeLinecap="round" strokeLinejoin="round"/>
          {branchCount > 0 && <path d={stage === 2 ? 'M104 111 C95 101 91 91 90 83 M159 99 C169 89 173 80 174 72' : 'M95 91 C85 82 80 70 80 60 M169 82 C181 72 185 60 185 51 M116 64 C108 55 105 47 106 39 M156 53 C164 44 165 35 162 28'} stroke="#8b765d" strokeWidth="3" strokeLinecap="round"/>}
          {leafPositions.slice(0, visibleLeaves).map(([cx, cy, r], i) => <ellipse key={i} cx={cx} cy={cy} rx={r * 1.05} ry={r * .7} transform={'rotate(' + (i % 2 ? 34 : -34) + ' ' + cx + ' ' + cy + ')'} fill={i % 3 === 0 ? '#6d9271' : '#557b5d'} fillOpacity={.78}/>)}
          {stage === 0 && <ellipse cx="132" cy="197" rx="5" ry="3" fill="#78946f"/>}
        </svg>
      </div>
    </div>
  </section>;
}
