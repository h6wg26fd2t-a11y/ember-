import React, { useEffect, useState } from 'react';
import { ArrowRight, Flag, Layers3, Sparkles, Target } from 'lucide-react';
import { api } from '../lib/api.ts';

export default function FirstRunExperience({ onStartWebsite }: { onStartWebsite: (brief: { projectName: string; description: string; projectType: string }) => void }) {
  const [phase, setPhase] = useState<'intro' | 'setup' | 'ai' | 'closed'>('setup');
  const [projectName, setProjectName] = useState('');
  const [description, setDescription] = useState('');
  const [projectType, setProjectType] = useState('Loja online');
  const [goalTitle, setGoalTitle] = useState('Atingir a primeira meta de receita');
  const [goalTarget, setGoalTarget] = useState('1000');
  const [dueDate, setDueDate] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const result = await api.getBusinessOnboarding();
        if (active) setPhase(result.completed ? 'closed' : 'setup');
      } catch {
        if (active) {
          setPhase('setup');
          setError('Não foi possível verificar o teu workspace. Tenta guardar novamente.');
        }
      }
    }, 1550);
    return () => { active = false; window.clearTimeout(timer); };
  }, []);

  async function finish(event: React.FormEvent) {
    event.preventDefault();
    const target = Number(goalTarget);
    if (!projectName.trim()) { setError('Dá um nome ao teu primeiro projeto.'); return; }
    if (!Number.isFinite(target) || target <= 0) { setError('Define uma meta superior a zero.'); return; }
    setSaving(true);
    setError('');
    try {
      await api.completeBusinessOnboarding({
        projectName: projectName.trim(),
        description: description.trim(),
        projectType,
        goalTitle: goalTitle.trim() || 'Meta inicial',
        goalTarget: target,
        dueDate,
      });
      setPhase('ai');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível guardar o projeto. Tenta novamente.');
    } finally {
      setSaving(false);
    }
  }

  if (phase === 'closed') return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-[#050505]/95 px-4 py-8 text-[#f4f1eb] backdrop-blur-xl">
      <style>{`
        @keyframes emberMarkIn { 0% { opacity:0; transform:translateY(12px) scale(.92); filter:blur(8px); } 65% { opacity:1; filter:blur(0); } 100% { opacity:1; transform:translateY(0) scale(1); } }
        @keyframes emberAuroraLine { 0% { transform:scaleX(0); opacity:.2; } 100% { transform:scaleX(1); opacity:1; } }
        @keyframes emberPanelIn { from { opacity:0; transform:translateY(18px); } to { opacity:1; transform:translateY(0); } }
        .ember-intro-mark { animation:emberMarkIn 1.15s cubic-bezier(.2,.8,.2,1) both; }
        .ember-intro-line { transform-origin:center; animation:emberAuroraLine .8s .45s ease-out both; }
        .ember-setup-panel { animation:emberPanelIn .55s cubic-bezier(.2,.8,.2,1) both; }
        @media (prefers-reduced-motion: reduce) { .ember-intro-mark,.ember-intro-line,.ember-setup-panel { animation:none !important; } }
      `}</style>
      {phase === 'intro' ? (
        <div className="w-full max-w-sm text-center">
          <div className="ember-intro-mark mx-auto grid h-20 w-20 place-items-center rounded-[26px] border border-[#8FB79A]/40 bg-[#3f8b62]/[.07] shadow-[0_0_90px_rgba(143,183,154,.13)]">
            <svg viewBox="0 0 32 32" className="h-10 w-10" aria-hidden="true"><path d="M24 5H9.5A3.5 3.5 0 0 0 6 8.5v15A3.5 3.5 0 0 0 9.5 27H24M7 16h13M7 9h17M7 23h17" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/></svg>
          </div>
          <div className="ember-intro-line mx-auto mt-8 h-px w-32 bg-gradient-to-r from-transparent via-[#8FB79A] to-transparent" />
          <p className="mt-7 text-[11px] tracking-[.48em] text-[#8FB79A]">EMBER BUSINESS</p>
          <h1 className="mt-4 text-2xl font-medium tracking-tight">Clareza. Decisão. Crescimento.</h1>
          <p className="mt-3 text-xs tracking-wide text-neutral-500">O teu negócio começa aqui.</p>
        </div>
      ) : phase === 'ai' ? (
        <div className="ember-setup-panel my-auto w-full max-w-3xl rounded-[28px] border border-[#8FB79A]/25 bg-[#101011] p-7 text-center shadow-[0_28px_100px_rgba(0,0,0,.6)] sm:p-10">
          <div className="mx-auto grid h-16 w-16 place-items-center rounded-2xl border border-[#8FB79A]/35 bg-[#3f8b62]/[.08] text-[#A7C2AA] shadow-[0_0_55px_rgba(143,183,154,.12)]"><Sparkles size={27}/></div>
          <p className="mt-7 text-[10px] tracking-[.38em] text-[#8FB79A]">EMBER AI · CRIADOR DE SITES</p>
          <h2 className="mt-4 text-3xl font-semibold tracking-tight sm:text-4xl">Projeto criado.</h2>
          <p className="mx-auto mt-4 max-w-md text-sm leading-6 text-neutral-400">O teu espaço está preparado. Podes agora conversar com a EMBER AI, consultar a análise do negócio ou começar a criar o website.</p>
          <div className="mt-7 rounded-2xl border border-white/[.08] bg-black/25 p-4 text-left">
            <div className="flex items-center gap-2 text-xs font-medium text-neutral-200"><Sparkles size={15} className="text-[#A7C2AA]"/> O teu briefing está pronto</div>
            <p className="mt-2 text-xs text-neutral-500">{projectName.trim()} · {projectType}</p>
            {description.trim() && <p className="mt-1 text-xs leading-5 text-neutral-500">{description.trim()}</p>}
          </div>
          <div className="mt-7 text-left">
            <p className="mb-3 text-[10px] tracking-[.28em] text-[#8FB79A]">UM GUIA RÁPIDO PELAS ABAS</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="rounded-xl border border-white/[.08] bg-black/20 p-3"><div className="text-xs font-medium text-[#A7C2AA]">Visão geral</div><p className="mt-1 text-[11px] leading-5 text-neutral-500">Visão geral: receita, encomendas, valor médio e importação das vendas.</p></div>
              <div className="rounded-xl border border-white/[.08] bg-black/20 p-3"><div className="text-xs font-medium text-[#A7C2AA]">Inteligência</div><p className="mt-1 text-[11px] leading-5 text-neutral-500">Analisa as vendas e sugere até três ações, com os dados que justificam cada recomendação.</p></div>
              <div className="rounded-xl border border-white/[.08] bg-black/20 p-3"><div className="text-xs font-medium text-[#A7C2AA]">Comércio</div><p className="mt-1 text-[11px] leading-5 text-neutral-500">Área comercial: consulta os indicadores e importa os dados das encomendas.</p></div>
              <div className="rounded-xl border border-white/[.08] bg-black/20 p-3"><div className="text-xs font-medium text-[#A7C2AA]">Análise</div><p className="mt-1 text-[11px] leading-5 text-neutral-500">Acompanha a evolução da receita e das encomendas e compara períodos.</p></div>
              <div className="rounded-xl border border-white/[.08] bg-black/20 p-3"><div className="text-xs font-medium text-[#A7C2AA]">Criador de sites</div><p className="mt-1 text-[11px] leading-5 text-neutral-500">Cria e edita o website, ajusta textos e produtos, vê a pré-visualização e exporta o HTML.</p></div>
              <div className="rounded-xl border border-white/[.08] bg-black/20 p-3"><div className="text-xs font-medium text-[#A7C2AA]">Automações</div><p className="mt-1 text-[11px] leading-5 text-neutral-500">Ativa e executa o resumo semanal das vendas e consulta as ações sugeridas.</p></div>
              <div className="rounded-xl border border-white/[.08] bg-black/20 p-3 sm:col-span-2"><div className="text-xs font-medium text-[#A7C2AA]">Definições</div><p className="mt-1 text-[11px] leading-5 text-neutral-500">Gere o perfil da empresa, os convites, a equipa e as permissões do espaço de trabalho.</p></div>
            </div>
          </div>
          <button type="button" onClick={() => onStartWebsite({ projectName: projectName.trim(), description: description.trim(), projectType })} className="mt-7 flex w-full items-center justify-center gap-2 rounded-xl bg-[#3f8b62] px-5 py-4 text-sm font-semibold text-white transition hover:bg-[#3f8b62]">Conversar com a minha EMBER AI <ArrowRight size={16}/></button>
          <p className="mt-4 text-[10px] leading-5 text-neutral-600">A IA propõe a primeira versão. Tu manténs o controlo e aprovas cada alteração.</p>
        </div>
      ) : (
        <div className="ember-setup-panel my-auto w-full max-w-2xl rounded-[28px] border border-white/10 bg-[#101011] p-5 shadow-[0_28px_100px_rgba(0,0,0,.6)] sm:p-9">
          <div className="mb-8 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="grid h-10 w-10 place-items-center rounded-xl border border-[#8FB79A]/30 bg-[#3f8b62]/[.07] text-[#A7C2AA]"><Sparkles size={18}/></div>
              <div><p className="text-[10px] tracking-[.3em] text-[#8FB79A]">PRIMEIRO ACESSO</p><p className="mt-1 text-xs text-neutral-500">Vamos preparar o teu espaço de trabalho</p></div>
            </div>
            <span className="rounded-full border border-white/10 px-3 py-1 text-[10px] text-neutral-500">01 / 01</span>
          </div>
          <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">Configuração inicial</h2>
          <p className="mt-3 max-w-xl text-sm leading-6 text-neutral-400">Define o projeto e a meta que queres acompanhar. Estes dados ajudam a organizar o teu workspace.</p>
          <form onSubmit={finish} className="mt-8 space-y-6">
            <div className="rounded-2xl border border-white/[.08] bg-black/20 p-5">
              <div className="mb-4 flex items-center gap-2 text-sm font-medium"><Layers3 size={16} className="text-[#8FB79A]"/> Primeiro projeto</div>
              <label className="mb-4 block text-xs text-neutral-400">Nome do projeto
                <input autoFocus required maxLength={60} value={projectName} onChange={e=>setProjectName(e.target.value)} placeholder="Ex.: A minha loja online" className="mt-2 w-full rounded-xl border border-white/10 bg-[#090909] px-4 py-3 text-sm text-white placeholder:text-neutral-700 focus:border-[#8FB79A]/50"/>
              </label>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-xs text-neutral-400">Tipo de projeto
                  <select value={projectType} onChange={e=>setProjectType(e.target.value)} className="mt-2 w-full rounded-xl border border-white/10 bg-[#090909] px-4 py-3 text-sm text-white">
                    <option>Loja online</option><option>Marca</option><option>Serviço</option><option>Website</option><option>Outro</option>
                  </select>
                </label>
                <label className="block text-xs text-neutral-400">Descrição (opcional)
                  <input maxLength={180} value={description} onChange={e=>setDescription(e.target.value)} placeholder="O que queres lançar?" className="mt-2 w-full rounded-xl border border-white/10 bg-[#090909] px-4 py-3 text-sm text-white placeholder:text-neutral-700"/>
                </label>
              </div>
            </div>
            <div className="rounded-2xl border border-[#8FB79A]/20 bg-[#3f8b62]/[.035] p-5">
              <div className="mb-4 flex items-center gap-2 text-sm font-medium"><Target size={16} className="text-[#A7C2AA]"/> Primeira meta</div>
              <label className="mb-4 block text-xs text-neutral-400">O que queres alcançar?
                <input required maxLength={80} value={goalTitle} onChange={e=>setGoalTitle(e.target.value)} className="mt-2 w-full rounded-xl border border-white/10 bg-[#090909] px-4 py-3 text-sm text-white"/>
              </label>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-xs text-neutral-400">Objetivo de receita (€)
                  <input required type="number" min="1" step="0.01" value={goalTarget} onChange={e=>setGoalTarget(e.target.value)} className="mt-2 w-full rounded-xl border border-white/10 bg-[#090909] px-4 py-3 text-sm text-white"/>
                </label>
                <label className="block text-xs text-neutral-400">Prazo (opcional)
                  <input type="date" value={dueDate} onChange={e=>setDueDate(e.target.value)} className="mt-2 w-full rounded-xl border border-white/10 bg-[#090909] px-4 py-3 text-sm text-white [color-scheme:dark]"/>
                </label>
              </div>
            </div>
            {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
            <button type="submit" disabled={saving} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#3f8b62] px-5 py-4 text-sm font-semibold text-white transition hover:bg-[#3f8b62] disabled:cursor-wait disabled:opacity-60">
              {saving ? 'A guardar no teu workspace…' : 'Criar projeto e definir meta'} {!saving && <ArrowRight size={16}/>}
            </button>
            <p className="flex items-center justify-center gap-2 text-center text-[10px] leading-5 text-neutral-600"><Flag size={12}/> Podes alterar estes dados mais tarde no teu workspace.</p>
          </form>
        </div>
      )}
    </div>
  );
}
