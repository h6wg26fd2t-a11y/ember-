import React, { useEffect, useState } from 'react';
import { Layers3, Plus, Search, Sparkles, X } from 'lucide-react';
import { api } from '../lib/api.ts';

type Project = { id: string; name: string; description: string; type: string; status: 'active' | 'paused' | 'completed'; createdAt: string };
type Goal = { id: string; workspaceId: string; projectId: string; title: string; target: number; currency: string; dueDate: string | null; createdAt: string; updatedAt: string };
type Props = { initialProjects: Project[]; initialGoals: Goal[]; onProjectsChange: (projects: Project[]) => void; onGoalsChange: (goals: Goal[]) => void; createRequest?: number };

export default function BusinessProjectsPanel({ initialProjects, initialGoals, onProjectsChange, onGoalsChange, createRequest = 0 }: Props) {
  const [projects, setProjects] = useState<Project[]>(initialProjects || []);
  const [goals, setGoals] = useState<Goal[]>(initialGoals || []);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [type, setType] = useState('Loja online');
  const [goalTitle, setGoalTitle] = useState('Atingir a primeira meta de receita');
  const [goalTarget, setGoalTarget] = useState('1000');
  const [dueDate, setDueDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'paused' | 'completed'>('all');
  const [statusError, setStatusError] = useState('');
  const [updatingProjectId, setUpdatingProjectId] = useState<string | null>(null);

  const filteredProjects = projects.filter(project => {
    const normalizedQuery = query.trim().toLocaleLowerCase('pt-PT');
    const matchesQuery = !normalizedQuery || [project.name, project.type, project.description].some(value => value.toLocaleLowerCase('pt-PT').includes(normalizedQuery));
    return matchesQuery && (statusFilter === 'all' || project.status === statusFilter);
  });

  useEffect(() => { setProjects(initialProjects || []); }, [initialProjects]);
  useEffect(() => { setGoals(initialGoals || []); }, [initialGoals]);
  useEffect(() => { if (createRequest > 0) { setOpen(true); setError(''); } }, [createRequest]);

  async function createProject(event: React.FormEvent) {
    event.preventDefault();
    const target = Number(goalTarget);
    if (name.trim().length < 2) { setError('O nome precisa de pelo menos 2 caracteres.'); return; }
    if (!Number.isFinite(target) || target <= 0) { setError('Define uma meta superior a zero.'); return; }
    setBusy(true); setError('');
    try {
      const result = await api.completeBusinessOnboarding({ projectName: name.trim(), description: description.trim(), projectType: type, goalTitle: goalTitle.trim() || 'Meta inicial', goalTarget: target, dueDate });
      const next = result.projects || [];
      setProjects(next); onProjectsChange(next); setGoals(result.goals || []); onGoalsChange(result.goals || []);
      setName(''); setDescription(''); setGoalTitle('Atingir a primeira meta de receita'); setGoalTarget('1000'); setDueDate(''); setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível criar o projeto. Tenta novamente.');
    } finally { setBusy(false); }
  }

  async function updateProjectStatus(project: Project, status: Project['status']) {
    if (updatingProjectId) return;
    setUpdatingProjectId(project.id);
    setStatusError('');
    try {
      const result = await api.updateBusinessProjectStatus(project.id, status);
      const next = projects.map(item => item.id === project.id ? result.project : item);
      setProjects(next);
      onProjectsChange(next);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Não foi possível atualizar o projeto.');
    } finally {
      setUpdatingProjectId(null);
    }
  }

  return <section className="rounded-xl border border-white/[.07] bg-[#111112] p-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><div className="flex items-center gap-2 text-sm font-semibold"><Layers3 size={16} className="text-[#9fc1a4]"/> As minhas lojas e projetos</div><p className="mt-2 text-xs leading-5 text-neutral-500">Cria e organiza várias lojas, marcas e websites na tua conta. Cada projeto mantém os seus próprios dados.</p></div>
      <button type="button" onClick={() => { setOpen(value => !value); setError(''); }} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-[#557b5d] px-4 text-xs font-semibold text-white hover:bg-[#668b70]"><Plus size={15}/>{open ? 'Fechar' : 'Nova loja'}</button>
    </div>
    {open && <form onSubmit={createProject} className="mt-5 space-y-4 rounded-xl border border-[#789b80]/20 bg-black/20 p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs text-neutral-400">Nome da loja ou projeto<input required maxLength={60} value={name} onChange={event => setName(event.target.value)} placeholder="Ex.: A minha segunda loja" className="mt-2 w-full rounded-lg border border-white/10 bg-[#090909] p-3 text-sm text-white"/></label>
        <label className="text-xs text-neutral-400">Tipo<select value={type} onChange={event => setType(event.target.value)} className="mt-2 w-full rounded-lg border border-white/10 bg-[#090909] p-3 text-sm text-white"><option>Loja online</option><option>Marca</option><option>Serviço</option><option>Website</option><option>Outro</option></select></label>
      </div>
      <label className="block text-xs text-neutral-400">Descrição (opcional)<input maxLength={180} value={description} onChange={event => setDescription(event.target.value)} placeholder="O que queres criar?" className="mt-2 w-full rounded-lg border border-white/10 bg-[#090909] p-3 text-sm text-white"/></label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs text-neutral-400">Primeira meta<input required maxLength={80} value={goalTitle} onChange={event => setGoalTitle(event.target.value)} className="mt-2 w-full rounded-lg border border-white/10 bg-[#090909] p-3 text-sm text-white"/></label>
        <label className="text-xs text-neutral-400">Objetivo de receita (€)<input required type="number" min="1" step="0.01" value={goalTarget} onChange={event => setGoalTarget(event.target.value)} className="mt-2 w-full rounded-lg border border-white/10 bg-[#090909] p-3 text-sm text-white"/></label>
      </div>
      <label className="block text-xs text-neutral-400">Prazo (opcional)<input type="date" value={dueDate} onChange={event => setDueDate(event.target.value)} className="mt-2 rounded-lg border border-white/10 bg-[#090909] p-3 text-sm text-white [color-scheme:dark]"/></label>
      {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
      <button type="submit" disabled={busy} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#557b5d] px-5 text-xs font-semibold text-white disabled:opacity-50">{busy ? 'A criar…' : 'Criar projeto'} <Sparkles size={14}/></button>
    </form>}
    <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="text-[11px] text-neutral-500" aria-live="polite">{projects.length} {projects.length === 1 ? 'projeto' : 'projetos'} na tua conta</div>
      {projects.length > 0 && <div className="relative w-full sm:max-w-xs">
        <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-neutral-500"/>
        <input aria-label="Pesquisar projetos" value={query} onChange={event => setQuery(event.target.value)} placeholder="Pesquisar por nome, tipo ou descrição" className="w-full rounded-lg border border-white/10 bg-black/30 py-2.5 pl-9 pr-9 text-xs text-white placeholder:text-neutral-600"/>
        {query && <button type="button" aria-label="Limpar pesquisa" onClick={() => setQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-neutral-500 hover:text-white"><X size={13}/></button>}
      </div>}
    </div>
    {projects.length > 0 && <div className="mt-3 flex flex-wrap gap-2" aria-label="Filtrar projetos por estado">
      {([{value:'all',label:'Todos'},{value:'active',label:'Ativos'},{value:'paused',label:'Pausados'},{value:'completed',label:'Concluídos'}] as const).map(option => <button key={option.value} type="button" aria-pressed={statusFilter === option.value} onClick={() => setStatusFilter(option.value)} className={'rounded-full border px-3 py-1.5 text-[10px] transition '+(statusFilter === option.value ? 'border-[#789b80]/40 bg-[#789b80]/[.12] text-[#c2d8c5]' : 'border-white/[.08] text-neutral-500 hover:text-neutral-200')}>{option.label}</button>)}
    </div>}
    {statusError && <p role="alert" className="mt-3 text-xs text-red-300">{statusError}</p>}
    <div className="mt-4 grid gap-3 sm:grid-cols-2">
      {filteredProjects.map(project => { const projectGoals = goals.filter(goal => goal.projectId === project.id); return <article key={project.id} className="rounded-xl border border-white/[.07] bg-black/20 p-4"><div className="flex items-center justify-between gap-3"><div className="min-w-0"><h3 className="truncate text-sm font-medium text-neutral-100">{project.name}</h3><p className="mt-1 text-[10px] text-neutral-500">{project.type}</p></div><span className="rounded-full border border-[#789b80]/20 bg-[#789b80]/[.08] px-2 py-1 text-[9px] text-[#a9c5ad]">{project.status === 'active' ? 'Ativo' : project.status === 'paused' ? 'Pausado' : 'Concluído'}</span></div>{project.description && <p className="mt-3 text-xs leading-5 text-neutral-400">{project.description}</p>}
        <div className="mt-3 flex flex-wrap gap-2">
          {project.status === 'active' && <>
            <button type="button" disabled={updatingProjectId === project.id} onClick={() => void updateProjectStatus(project, 'paused')} aria-label={`Pausar projeto ${project.name}`} className="rounded-lg border border-white/10 px-3 py-2 text-[10px] text-neutral-400 hover:text-white disabled:opacity-40">{updatingProjectId === project.id ? 'A atualizar…' : 'Pausar'}</button>
            <button type="button" disabled={updatingProjectId === project.id} onClick={() => void updateProjectStatus(project, 'completed')} aria-label={`Concluir projeto ${project.name}`} className="rounded-lg border border-[#789b80]/25 px-3 py-2 text-[10px] text-[#a9c5ad] hover:bg-[#789b80]/10 disabled:opacity-40">Concluir</button>
          </>}
          {project.status === 'paused' && <>
            <button type="button" disabled={updatingProjectId === project.id} onClick={() => void updateProjectStatus(project, 'active')} aria-label={`Retomar projeto ${project.name}`} className="rounded-lg border border-[#789b80]/25 px-3 py-2 text-[10px] text-[#a9c5ad] hover:bg-[#789b80]/10 disabled:opacity-40">Retomar</button>
            <button type="button" disabled={updatingProjectId === project.id} onClick={() => void updateProjectStatus(project, 'completed')} aria-label={`Concluir projeto ${project.name}`} className="rounded-lg border border-white/10 px-3 py-2 text-[10px] text-neutral-400 hover:text-white disabled:opacity-40">Concluir</button>
          </>}
          {project.status === 'completed' && <button type="button" disabled={updatingProjectId === project.id} onClick={() => void updateProjectStatus(project, 'active')} aria-label={`Reabrir projeto ${project.name}`} className="rounded-lg border border-[#789b80]/25 px-3 py-2 text-[10px] text-[#a9c5ad] hover:bg-[#789b80]/10 disabled:opacity-40">Reabrir</button>}
        </div>{projectGoals.map(goal => <div key={goal.id} className="mt-3 rounded-lg border border-white/[.06] bg-white/[.025] p-3"><p className="text-[10px] text-neutral-500">Meta inicial</p><p className="mt-1 text-xs text-neutral-200">{goal.title}</p><p className="mt-1 text-[10px] text-[#a9c5ad]">Objetivo: {new Intl.NumberFormat('pt-PT',{style:'currency',currency:goal.currency || 'EUR'}).format(goal.target)}</p>{goal.dueDate && <p className="mt-1 text-[10px] text-neutral-500">Prazo: {new Date(goal.dueDate + 'T00:00:00').toLocaleDateString('pt-PT')}</p>}</div>)}</article>; })}
      {!projects.length && <div className="rounded-xl border border-dashed border-white/10 p-5 text-xs text-neutral-500 sm:col-span-2">Ainda não tens lojas ou projetos. Cria o primeiro aqui.</div>}
      {projects.length > 0 && filteredProjects.length === 0 && <div className="rounded-xl border border-dashed border-white/10 p-5 text-xs text-neutral-500 sm:col-span-2">Não encontrámos projetos com estes filtros. <button type="button" onClick={() => { setQuery(''); setStatusFilter('all'); }} className="ml-1 text-[#a9c5ad] underline underline-offset-2">Limpar filtros</button></div>}
    </div>
    <p className="mt-4 text-[10px] leading-5 text-neutral-600">Podes adicionar novas lojas e projetos sempre que quiseres. A criação e organização de projetos está disponível gratuitamente.</p>
  </section>;
}
