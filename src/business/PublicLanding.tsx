import { ArrowRight, BarChart3, Bot, ChevronDown, Command, LayoutDashboard, LockKeyhole, Plus, Search, ShoppingBag, Sparkles, TrendingUp } from 'lucide-react';

type Props = { onEnter: (mode: 'login' | 'register') => void };

export default function PublicLanding({ onEnter }: Props) {
  return (
    <div className="min-h-screen bg-[#080c09] text-[#edf3ee]">
      <header className="relative z-20 border-b border-white/[.07] bg-[#0b100c]/95">
        <div className="mx-auto flex h-[68px] max-w-[1440px] items-center justify-between px-5 sm:px-8">
          <a href="#inicio" className="flex items-center gap-3">
            <span className="grid h-9 w-9 place-items-center rounded-xl border border-[#789b80]/25 bg-[#18251b] text-[#a9c5ad]"><TrendingUp size={18}/></span>
            <span className="text-[12px] font-semibold tracking-[.2em]">EMBER</span>
          </a>
          <div className="flex items-center gap-2">
            <button onClick={() => onEnter('login')} className="rounded-lg px-4 py-2.5 text-sm text-[#aeb9b0] transition hover:bg-white/[.05] hover:text-white">Entrar</button>
            <button onClick={() => onEnter('register')} className="inline-flex items-center gap-2 rounded-lg bg-[#557b5d] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#668b70]">Criar conta <ArrowRight size={15}/></button>
          </div>
        </div>
      </header>

      <main id="inicio" className="mx-auto max-w-[1440px] px-4 pb-12 pt-8 sm:px-8 lg:pt-12">
        <div className="mb-6 flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs text-[#718075]"><span>EMBER</span><span>/</span><span className="text-[#b8c5ba]">Workspace preview</span></div>
          <span className="rounded-full border border-[#789b80]/20 bg-[#789b80]/[.07] px-3 py-1.5 text-[10px] font-medium text-[#a9c5ad]">PRÉ-VISUALIZAÇÃO</span>
        </div>

        <div className="grid overflow-hidden rounded-2xl border border-white/[.08] bg-[#0e1510] shadow-[0_28px_100px_rgba(0,0,0,.38)] lg:min-h-[690px] lg:grid-cols-[228px_1fr]">
          <aside className="hidden border-r border-white/[.07] bg-[#0b110d] p-4 lg:block">
            <div className="mb-9 flex items-center gap-2 px-2"><span className="grid h-8 w-8 place-items-center rounded-lg bg-[#1a2a1e] text-[#9fc1a4]"><TrendingUp size={16}/></span><span className="text-[11px] font-semibold tracking-[.17em]">EMBER</span></div>
            <p className="px-3 text-[9px] font-semibold tracking-[.18em] text-[#637166]">WORKSPACE</p>
            <div className="mt-3 space-y-1">
              <div className="flex items-center gap-3 rounded-lg bg-[#1b2a1e] px-3 py-2.5 text-xs font-medium text-[#dce9de]"><LayoutDashboard size={15}/> Visão geral</div>
              <div className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-xs text-[#89978b]"><ShoppingBag size={15}/> Vendas</div>
              <div className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-xs text-[#89978b]"><BarChart3 size={15}/> Analytics</div>
              <div className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-xs text-[#89978b]"><Bot size={15}/> EMBER AI</div>
            </div>
            <div className="mt-9 border-t border-white/[.06] pt-5">
              <p className="px-3 text-[9px] font-semibold tracking-[.18em] text-[#637166]">FERRAMENTAS</p>
              <div className="mt-3 flex items-center gap-3 px-3 py-2.5 text-xs text-[#89978b]"><Plus size={15}/> Website Studio</div>
            </div>
            <div className="mt-20 rounded-xl border border-white/[.07] bg-[#111a13] p-3"><div className="flex items-center gap-2 text-[10px] text-[#9eafa0]"><LockKeyhole size={13}/> O teu espaço</div><p className="mt-2 text-[10px] leading-5 text-[#6f7d71]">Entra na tua conta para aceder aos teus dados e ferramentas.</p></div>
          </aside>

          <section className="min-w-0 p-4 sm:p-7 lg:p-9">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[.06] pb-6">
              <div><p className="text-[10px] tracking-[.16em] text-[#718075]">VISÃO GERAL</p><h1 className="mt-2 text-2xl font-semibold tracking-[-.04em] sm:text-3xl">O teu negócio, num só lugar.</h1><p className="mt-2 text-sm text-[#8e9b90]">Vendas, desempenho e decisões — ligados numa única experiência.</p></div>
              <button onClick={() => onEnter('register')} className="hidden items-center gap-2 rounded-lg bg-[#557b5d] px-4 py-3 text-xs font-semibold text-white transition hover:bg-[#668b70] sm:inline-flex">Começar agora <ArrowRight size={14}/></button>
            </div>

            <div className="mt-6 grid gap-3 sm:grid-cols-3">
              {[['Receita','—','Acompanha resultados'],['Encomendas','—','Vê o movimento'],['Valor médio','—','Compara o desempenho']].map(([label,value,detail])=><div key={label} className="rounded-xl border border-white/[.07] bg-[#111a13] p-4"><p className="text-[11px] text-[#89978b]">{label}</p><p className="mt-3 text-2xl font-semibold tracking-tight text-[#e4ece5]">{value}</p><p className="mt-1 text-[10px] text-[#657367]">{detail}</p></div>)}
            </div>

            <div className="mt-4 grid gap-4 xl:grid-cols-[1.45fr_.85fr]">
              <div className="rounded-xl border border-white/[.07] bg-[#111a13] p-4 sm:p-5">
                <div className="flex items-center justify-between"><div><p className="text-sm font-medium">Desempenho de vendas</p><p className="mt-1 text-[10px] text-[#718075]">A evolução dos teus resultados aparece aqui.</p></div><span className="rounded-md border border-white/[.07] px-2 py-1 text-[10px] text-[#78877a]">Período <ChevronDown className="ml-1 inline" size={11}/></span></div>
                <div className="mt-7 flex h-36 items-end gap-2 border-b border-l border-white/[.07] px-3 pb-0 pt-3 sm:h-44">{[24,38,31,49,43,58,51,70,62,78,67,88,73,96].map((h,i)=><div key={i} className="flex-1 rounded-t-[3px] bg-[#557b5d]" style={{height:h+'%',opacity:.35+i*.045}}/>)}</div>
                <div className="mt-2 flex justify-between text-[9px] text-[#657367]"><span>Início</span><span>Agora</span></div>
              </div>
              <div className="rounded-xl border border-[#789b80]/15 bg-[#142019] p-4 sm:p-5">
                <div className="flex items-center gap-2 text-[#a9c5ad]"><Sparkles size={15}/><p className="text-xs font-semibold">EMBER AI</p></div>
                <h2 className="mt-5 text-lg font-semibold leading-6">Transforma dados em próximos passos.</h2>
                <p className="mt-3 text-xs leading-6 text-[#91a095]">Explora os resultados, identifica padrões e trabalha com a IA para perceber onde vale a pena agir.</p>
                <div className="mt-6 rounded-lg border border-white/[.07] bg-black/15 p-3"><p className="text-[10px] text-[#a9c5ad]">Começa uma conversa</p><p className="mt-2 text-[10px] text-[#718075]">Pergunta algo sobre o teu negócio…</p></div>
              </div>
            </div>

            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <div className="flex items-center justify-between rounded-xl border border-white/[.07] bg-[#111a13] p-4"><div className="flex items-center gap-3"><span className="grid h-9 w-9 place-items-center rounded-lg bg-[#1a2a1e] text-[#9fc1a4]"><ShoppingBag size={16}/></span><div><p className="text-xs font-medium">Commerce</p><p className="mt-1 text-[10px] text-[#718075]">Encomendas e produtos</p></div></div><ArrowRight size={15} className="text-[#718075]"/></div>
              <div className="flex items-center justify-between rounded-xl border border-white/[.07] bg-[#111a13] p-4"><div className="flex items-center gap-3"><span className="grid h-9 w-9 place-items-center rounded-lg bg-[#1a2a1e] text-[#9fc1a4]"><Command size={16}/></span><div><p className="text-xs font-medium">Website Studio</p><p className="mt-1 text-[10px] text-[#718075]">Cria a presença online</p></div></div><ArrowRight size={15} className="text-[#718075]"/></div>
            </div>
            <div className="mt-6 flex flex-col items-start justify-between gap-4 rounded-xl border border-[#789b80]/20 bg-[#17251a] p-5 sm:flex-row sm:items-center"><div><p className="text-sm font-semibold">Entra no teu workspace.</p><p className="mt-1 text-xs text-[#91a095]">Cria uma conta gratuita e começa a usar a EMBER.</p></div><button onClick={() => onEnter('register')} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#557b5d] px-5 text-xs font-semibold text-white transition hover:bg-[#668b70]">Criar conta gratuita <ArrowRight size={14}/></button></div>
          </section>
        </div>
        <p className="mt-5 text-center text-[10px] text-[#59665b]">Pré-visualização da interface. Os dados reais aparecem depois de entrares no teu workspace.</p>
      </main>
      <footer className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 border-t border-white/[.06] px-5 py-5 text-[10px] text-[#657367] sm:px-8"><span>© {new Date().getFullYear()} EMBER</span><div className="flex gap-5"><a href="#privacidade" className="hover:text-white">Privacidade</a><a href="#termos" className="hover:text-white">Termos</a></div></footer>
    </div>
  );
}
