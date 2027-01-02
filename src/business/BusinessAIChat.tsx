import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUp, Mic, MicOff, Plus, Sparkles, User, Volume2 } from 'lucide-react';
import { api } from '../lib/api.ts';
import { getExplicitWorkspaceNavigation, shouldOpenWebsiteStudio } from './businessAiIntent.ts';

type ChatMessage = { role: 'user' | 'model'; content: string };
const starters = [
  'Mostra-me o próximo passo para criar um website que converta visitantes em clientes.',
  'Cria um plano simples para conseguir as primeiras 10 vendas.',
  'Analisa as minhas vendas e escolhe a prioridade mais importante desta semana.',
  'Revê a minha loja e diz-me como melhorar a conversão.',
];

export default function BusinessAIChat({ workspaceId, projectId, businessName, onOpenWebsite, onNavigate, onClose, initialPrompt = '', onInitialPromptConsumed, compact = false }: { workspaceId: string; projectId?: string; businessName: string; onOpenWebsite?: (instruction: string) => void; onNavigate?: (section: string) => void; onClose?: () => void; initialPrompt?: string; onInitialPromptConsumed?: () => void; compact?: boolean }) {
  const storageKey = 'ember-ai-chat-' + workspaceId + '-' + (projectId || 'default');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [historyReady, setHistoryReady] = useState(false);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [diagnosing, setDiagnosing] = useState(false);
  const [diagnostic, setDiagnostic] = useState('');
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<any>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const loadedStorageKeyRef = useRef('');

  useEffect(() => {
    let active = true;
    setHistoryReady(false);
    setMessages([]);
    const readLocalHistory = () => {
      try {
        const saved = JSON.parse(localStorage.getItem(storageKey) || '[]');
        return Array.isArray(saved) ? saved.filter((item) =>
          item && (item.role === 'user' || item.role === 'model') && typeof item.content === 'string'
        ).slice(-40) : [];
      } catch { return []; }
    };
    api.getBusinessAIHistory(projectId).then(({ messages: saved }) => {
      if (!active) return;
      const safe = Array.isArray(saved) ? saved.filter((item) =>
        item && (item.role === 'user' || item.role === 'model') && typeof item.content === 'string'
      ).slice(-40) : [];
      loadedStorageKeyRef.current = storageKey;
      setMessages(safe);
      setHistoryReady(true);
      try { localStorage.setItem(storageKey, JSON.stringify(safe)); } catch { /* Server history remains available. */ }
    }).catch(() => {
      if (active) { loadedStorageKeyRef.current = storageKey; setMessages(readLocalHistory()); setHistoryReady(true); }
    });
    return () => { active = false; };
  }, [storageKey, projectId]);

  useEffect(() => {
    if (!historyReady || !initialPrompt.trim()) return;
    setInput(initialPrompt);
    onInitialPromptConsumed?.();
  }, [historyReady, initialPrompt, onInitialPromptConsumed]);

  useEffect(() => {
    if (historyReady && loadedStorageKeyRef.current === storageKey) {
      try { localStorage.setItem(storageKey, JSON.stringify(messages.slice(-40))); } catch { /* Local history is optional. */ }
    }
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, storageKey, historyReady]);

  useEffect(() => () => { try { recognitionRef.current?.stop(); } catch { /* Already stopped. */ } }, []);


  async function explainConnectionFailure(err: unknown): Promise<string> {
    const message = err instanceof Error ? err.message : '';
    if (/timeout|timed out|abort/i.test(message)) {
      return 'A resposta está a demorar mais do que o esperado. A tua mensagem ficou guardada; tenta novamente dentro de momentos.';
    }
    try {
      await api.diagnoseBusinessAI();
      setDiagnostic('A ligação ao Gemini está ativa. O pedido de conversa falhou por outro motivo; tenta novamente.');
    } catch (diagnosticError) {
      const detail = diagnosticError instanceof Error ? diagnosticError.message : '';
      setDiagnostic(detail || 'O teste automático de ligação ao Gemini também falhou. Usa “Testar ligação” para repetir o diagnóstico.');
    }
    return message || 'Não foi possível contactar a EMBER AI. Consulta o diagnóstico de ligação acima.';
  }

  async function send(text = input) {
    const content = text.trim();
    if (!content || sending) return;
    if (listening) { try { recognitionRef.current?.stop(); } catch { /* Ignore stop race. */ } setListening(false); }
    const next = [...messages, { role: 'user' as const, content }];
    setMessages(next);
    setInput('');
    setSending(true);
    setError('');
    try {
      const result = await api.chatWithBusinessAI(next.slice(-40), projectId);
      setMessages((current) => [...current, { role: 'model' as const, content: result.reply }].slice(-40));
      if (onOpenWebsite && shouldOpenWebsiteStudio(content)) onOpenWebsite(content);
      else { const target = getExplicitWorkspaceNavigation(content); if (target) onNavigate?.(target); }
    } catch (err) {
      setError(await explainConnectionFailure(err));
    } finally { setSending(false); }
  }

  async function retryLastMessage() {
    if (sending) return;
    const history = messages.slice(-16);
    if (!history.length || history[history.length - 1]?.role !== 'user') return;
    setSending(true);
    setError('');
    try {
      const result = await api.chatWithBusinessAI(history, projectId);
      setMessages((current) => [...current, { role: 'model' as const, content: result.reply }].slice(-40));
      const lastUserMessage = history[history.length - 1]?.content || '';
      if (onOpenWebsite && shouldOpenWebsiteStudio(lastUserMessage)) onOpenWebsite(lastUserMessage);
      else { const target = getExplicitWorkspaceNavigation(lastUserMessage); if (target) onNavigate?.(target); }
    } catch (err) {
      setError(await explainConnectionFailure(err));
    } finally { setSending(false); }
  }

  function toggleVoice() {
    if (listening) {
      try { recognitionRef.current?.stop(); } catch { /* Ignore stop race. */ }
      setListening(false);
      return;
    }
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setDiagnostic('O ditado por voz não está disponível neste navegador. Podes continuar a escrever normalmente.');
      return;
    }
    const recognition = new SpeechRecognition();
    recognition.lang = 'pt-PT';
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.onresult = (event: any) => {
      let transcript = '';
      for (let i = event.resultIndex; i < event.results.length; i++) transcript += event.results[i][0].transcript;
      setInput(transcript.trim());
    };
    recognition.onerror = () => { setListening(false); setDiagnostic('Não foi possível captar a voz. Verifica a permissão do microfone e tenta novamente.'); };
    recognition.onend = () => setListening(false);
    recognitionRef.current = recognition;
    setDiagnostic('');
    try { recognition.start(); setListening(true); }
    catch { setListening(false); setDiagnostic('Não foi possível iniciar o microfone. Tenta novamente.'); }
  }

  function speak(text: string) {
    if (!('speechSynthesis' in window)) {
      setDiagnostic('A leitura em voz alta não está disponível neste navegador.');
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'pt-PT';
    utterance.rate = 1;
    window.speechSynthesis.speak(utterance);
  }

  async function diagnoseConnection() {
    if (diagnosing) return;
    setDiagnosing(true);
    setDiagnostic('');
    try {
      const result = await api.diagnoseBusinessAI();
      setDiagnostic(result.message || 'Ligação Gemini confirmada.');
    } catch (err) {
      setDiagnostic(err instanceof Error ? err.message : 'O diagnóstico falhou. Tenta novamente.');
    } finally { setDiagnosing(false); }
  }

  function newConversation() {
    if (sending) return;
    setMessages([]);
    void api.clearBusinessAIHistory(projectId).catch(() => { /* Local new conversation still works if history storage is unavailable. */ });
    setError('');
    setInput('');
    setDiagnostic('');
    window.speechSynthesis?.cancel?.();
  }

  return <section className="ember-ai-panel flex h-full min-h-0 w-full flex-col overflow-hidden">
    <div className="flex items-center justify-between border-b border-white/[.07] px-4 py-4 sm:px-6">
      <div className="flex items-center gap-3">
        {onClose && <button type="button" onClick={onClose} aria-label="Voltar ao painel" title="Voltar ao painel" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-white/10 text-neutral-300 transition hover:border-white/20 hover:bg-white/[.05] hover:text-white"><ArrowLeft size={16}/></button>}
        <div className="grid h-9 w-9 place-items-center rounded-xl border border-white/10 bg-white/[.04] text-neutral-300"><svg viewBox="0 0 32 32" className="h-5 w-5" aria-hidden="true"><path d="M24 5H9.5A3.5 3.5 0 0 0 6 8.5v15A3.5 3.5 0 0 0 9.5 27H24M7 16h13M7 9h17M7 23h17" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/></svg></div>
        <div><div className="text-sm font-medium tracking-wide">EMBER AI</div><div className="mt-1 text-[10px] text-neutral-500">Copiloto de crescimento · {businessName || 'o teu negócio'}</div></div>
      </div>
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => void diagnoseConnection()} disabled={diagnosing || sending} className="rounded-lg border border-white/10 px-3 py-2 text-[10px] text-neutral-400 hover:border-[#55b88a]/35 hover:text-[#a7ddc1] disabled:opacity-40">{diagnosing ? 'A testar…' : 'Testar ligação'}</button>
        <button type="button" onClick={newConversation} disabled={sending || !messages.length} aria-label="Nova conversa" className="grid h-9 w-9 place-items-center rounded-lg border border-white/10 text-neutral-400 hover:text-white disabled:opacity-30"><Plus size={15}/></button>
      </div>
    </div>

    <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4 sm:px-7">
      {!messages.length ? <div className={"mx-auto flex "+(compact?"min-h-[230px]":"min-h-[300px]")+" max-w-2xl flex-col items-center justify-center py-4 text-center"}>
        <div className={"relative mb-4 grid "+(compact?"h-20 w-20":"h-28 w-28")+" place-items-center"}>
          <div className={'absolute inset-0 rounded-full border '+(listening?'border-[#55b88a]/55 animate-ping':'border-[#55b88a]/15')}/>
          <div className="ember-aurora-ring absolute inset-2 rounded-full border border-[#55b88a]/20 shadow-[0_0_40px_rgba(61,169,130,.12)]"/>
          <div className={`absolute ${compact ? "inset-4" : "inset-5"} rounded-full bg-[radial-gradient(circle_at_36%_28%,rgba(255,255,255,.22),rgba(61,169,130,.12)_34%,rgba(25,21,15,.9)_72%)] shadow-[inset_0_0_25px_rgba(61,169,130,.1),0_0_35px_rgba(61,169,130,.16)]`}/>
          <div className={`relative grid ${compact ? "h-11 w-11" : "h-14 w-14"} place-items-center rounded-full border border-[#a7ddc1]/40 bg-[#101a14]/80 text-[#a7ddc1] shadow-[0_0_25px_rgba(61,169,130,.18)]`}><Sparkles size={compact?19:23} strokeWidth={1.35}/></div>
          <div className="absolute -right-1 top-6 h-2 w-2 rounded-full bg-[#69c99a] shadow-[0_0_15px_#69c99a]"/>
          <div className="absolute bottom-4 -left-1 h-1.5 w-1.5 rounded-full bg-[#69c99a]/80"/>
        </div>
        <p className="text-[10px] uppercase tracking-[.32em] text-[#69c99a]">EMBER · COPILOTO DE CRESCIMENTO</p>
        <h2 className="mt-3 text-2xl font-medium tracking-tight sm:text-3xl">{listening ? 'Estou a ouvir.' : 'Em que posso ajudar?'}</h2>
        <p className="mt-2 max-w-md text-xs leading-5 text-neutral-400">Diz-me o teu objetivo. A EMBER analisa o contexto do negócio e transforma-o numa prioridade e em passos concretos.</p>
        <button type="button" onClick={toggleVoice} disabled={sending} className={'mt-4 flex items-center gap-3 rounded-full px-6 py-3 text-sm font-medium transition '+(listening?'bg-[#a7ddc1] text-[#0b120e] shadow-[0_0_35px_rgba(61,169,130,.22)]':'border border-[#55b88a]/35 bg-[#55b88a]/[.08] text-[#a7ddc1] hover:bg-[#55b88a]/[.15]')}><span className="grid h-7 w-7 place-items-center rounded-full bg-black/15">{listening?<MicOff size={15}/>:<Mic size={15}/>}</span>{listening?'Parar de ouvir':'Conversar por voz'}</button>
        <div className="mt-6 w-full text-left"><p className="mb-2 text-[9px] font-semibold uppercase tracking-[.18em] text-neutral-500">Escolhe o que queres resolver primeiro</p><div className="grid gap-2 sm:grid-cols-2">{starters.map((item) => <button key={item} type="button" onClick={() => void send(item)} disabled={sending} className="group rounded-xl border border-white/[.07] bg-white/[.025] p-4 text-xs leading-5 text-neutral-300 transition hover:-translate-y-0.5 hover:border-[#55b88a]/35 hover:bg-[#55b88a]/[.06] disabled:opacity-50">{item}<span className="ml-2 text-[#55b88a] opacity-0 transition group-hover:opacity-100">↗</span></button>)}</div></div>
        {onOpenWebsite && <button type="button" onClick={() => onOpenWebsite('Cria um website completo para o meu negócio. Usa a informação do meu workspace e prepara uma primeira versão premium, responsiva e editável.')} className="mt-3 rounded-xl border border-[#55b88a]/35 bg-[#55b88a]/10 px-5 py-3 text-xs font-medium text-[#a7ddc1] hover:bg-[#55b88a]/15">Criar website com a EMBER AI ↗</button>}
      </div> : <div className="mx-auto max-w-3xl space-y-5 py-3">{messages.map((message, index) => <div key={index} className={'flex gap-3 '+(message.role === 'user' ? 'justify-end' : 'justify-start')}>
        {message.role === 'model' && <div className="mt-1 grid h-8 w-8 shrink-0 place-items-center rounded-full border border-[#55b88a]/25 bg-[#55b88a]/[.07] text-[#69c99a]"><Sparkles size={14}/></div>}
        <div style={{ color: message.role === 'user' ? '#ffffff' : '#e5e7eb' }} className={'max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-6 '+(message.role === 'user' ? 'bg-[#24583d] text-white ring-1 ring-[#8fb49a]/20' : 'border border-white/[.07] bg-[#171718] text-neutral-200')}>
          <div className="whitespace-pre-wrap break-words">{message.content}</div>
          {message.role === 'model' && <button type="button" onClick={() => speak(message.content)} className="mt-3 flex items-center gap-2 text-[10px] text-[#69c99a] hover:text-white"><Volume2 size={13}/> Ouvir resposta</button>}
        </div>
        {message.role === 'user' && <div className="mt-1 grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/[.07] text-neutral-400"><User size={14}/></div>}
      </div>)}</div>}
      {sending && <div role="status" aria-label="A EMBER está a preparar uma resposta" className="mx-auto flex max-w-3xl items-start gap-3"><div className="mt-1 grid h-8 w-8 shrink-0 place-items-center rounded-full border border-[#55b88a]/25 text-[#69c99a]"><Sparkles size={14}/></div><div className="ember-ai-skeleton mt-1 flex-1 space-y-2 rounded-2xl border border-white/[.07] bg-[#171718] p-4"><span className="ember-skeleton-line w-3/4"/><span className="ember-skeleton-line w-full"/><span className="ember-skeleton-line w-2/5"/></div></div>}
      {diagnostic && <div role="status" className="mx-auto max-w-3xl rounded-lg border border-[#55b88a]/20 bg-[#55b88a]/[.06] p-3 text-xs leading-5 text-[#a7ddc1]">{diagnostic}</div>}
      {error && <div role="alert" className="mx-auto max-w-3xl rounded-lg border border-red-500/20 bg-red-500/[.06] p-3 text-xs leading-5 text-red-200">{error} <button type="button" onClick={() => void retryLastMessage()} disabled={sending} className="ml-2 underline disabled:opacity-50">Tentar novamente</button></div>}
      <div ref={bottomRef}/>
    </div>

    <form onSubmit={(event) => { event.preventDefault(); void send(); }} className="border-t border-white/[.07] bg-[#0b0b0c]/90 p-3 backdrop-blur sm:p-5">
      <div className="mx-auto flex max-w-3xl items-end gap-2 rounded-2xl border border-white/10 bg-[#151516] p-2 focus-within:border-[#55b88a]/40">
        <button type="button" onClick={toggleVoice} aria-label={listening?'Parar microfone':'Ditado por voz'} className={'grid h-10 w-10 shrink-0 place-items-center rounded-xl transition '+(listening?'bg-[#3f8b62] text-white':'text-[#a7c2aa] hover:bg-white/[.07] hover:text-white')}>{listening?<MicOff size={17}/>:<Mic size={17}/>}</button>
        <textarea value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send(); } }} rows={1} maxLength={3000} placeholder={listening?'A ouvir…':'Escreve uma mensagem…'} className="max-h-32 min-h-10 flex-1 resize-y bg-transparent px-2 py-2 text-sm text-[#f3f7f3] outline-none placeholder:text-[#9aa79d]" />
        <button type="submit" disabled={sending || !input.trim()} aria-label="Enviar mensagem" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#3f8b62] text-white shadow-[0_3px_12px_rgba(63,139,98,.24)] transition hover:bg-[#4d9b70] disabled:cursor-not-allowed disabled:opacity-65"><ArrowUp size={18}/></button>
      </div>
      <p className="mt-2 text-center text-[10px] text-[#8f9c92]">As respostas podem conter erros. Confirma dados importantes antes de decidir.</p>
    </form>
  </section>;
}
