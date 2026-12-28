import React, { useEffect, useRef, useState } from 'react';
import { ArrowUp, Bot, Plus, Sparkles, User } from 'lucide-react';
import { api } from '../lib/api.ts';

type ChatMessage = { role: 'user' | 'model'; content: string };
const starters = [
  'Ajuda-me a desenvolver a minha ideia de negócio.',
  'Quem poderá ser o meu público-alvo?',
  'Como posso conseguir os meus primeiros clientes?',
  'Quero criar o website do meu negócio.',
];

export default function BusinessAIChat({ workspaceId, businessName }: { workspaceId: string; businessName: string }) {
  const storageKey = 'ember-ai-chat-' + workspaceId;
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [diagnosing, setDiagnosing] = useState(false);
  const [diagnostic, setDiagnostic] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || '[]');
      if (Array.isArray(saved)) setMessages(saved.filter((item) =>
        item && (item.role === 'user' || item.role === 'model') && typeof item.content === 'string'
      ).slice(-40));
    } catch { setMessages([]); }
  }, [storageKey]);

  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(messages.slice(-40))); } catch { /* Local history is optional. */ }
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, storageKey]);

  async function send(text = input) {
    const content = text.trim();
    if (!content || sending) return;
    const next = [...messages, { role: 'user' as const, content }];
    setMessages(next);
    setInput('');
    setSending(true);
    setError('');
    try {
      const result = await api.chatWithBusinessAI(next.slice(-16));
      setMessages((current) => [...current, { role: 'model' as const, content: result.reply }].slice(-40));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível contactar a EMBER AI. Tenta novamente.');
    } finally { setSending(false); }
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
    } finally {
      setDiagnosing(false);
    }
  }

  function newConversation() {
    if (sending) return;
    setMessages([]);
    setError('');
    setInput('');
  }

  return <section className="ember-ai-panel relative mx-auto flex h-[min(760px,calc(100dvh-190px))] min-h-[480px] max-w-5xl flex-col overflow-hidden rounded-2xl border border-[#c4a66e]/20 bg-[radial-gradient(ellipse_at_50%_-20%,rgba(196,166,110,.13),transparent_55%),#101011] shadow-[0_24px_90px_rgba(0,0,0,.28)]">
    <div className="flex items-center justify-between border-b border-white/[.07] bg-white/[.015] px-4 py-4 backdrop-blur sm:px-6">
      <div className="flex items-center gap-3">
        <div className="ember-ai-orb grid h-10 w-10 place-items-center rounded-xl border border-[#c4a66e]/40 bg-[radial-gradient(circle_at_35%_25%,rgba(255,235,190,.3),rgba(196,166,110,.08)_55%,rgba(0,0,0,.2))] text-[#e2c58d] shadow-[0_0_28px_rgba(196,166,110,.12)]"><Sparkles size={19}/></div>
        <div><div className="text-sm font-medium">EMBER AI</div><div className="mt-1 flex items-center gap-2 text-[10px] text-neutral-500"><span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,.65)]"/> Contexto de {businessName || 'o teu projeto'}</div></div>
      </div>
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => void diagnoseConnection()} disabled={diagnosing || sending} className="rounded-lg border border-[#c4a66e]/25 px-3 py-2 text-[10px] text-[#d9bd87] hover:bg-[#c4a66e]/[.08] disabled:opacity-40">{diagnosing ? 'A testar…' : 'Testar ligação'}</button>
        <button type="button" onClick={newConversation} disabled={sending || !messages.length} className="flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-[11px] text-neutral-400 hover:text-white disabled:opacity-30"><Plus size={14}/> Nova conversa</button>
      </div>
    </div>

    <div className="flex-1 space-y-5 overflow-y-auto px-4 py-6 sm:px-6">
      {!messages.length ? <div className="mx-auto flex min-h-full max-w-2xl flex-col justify-center">
        <div className="ember-ai-orb mb-6 grid h-16 w-16 place-items-center rounded-[22px] border border-[#c4a66e]/35 bg-[radial-gradient(circle_at_35%_25%,rgba(255,235,190,.24),rgba(196,166,110,.08)_55%,rgba(0,0,0,.25))] text-[#e2c58d] shadow-[0_0_55px_rgba(196,166,110,.13)]"><Bot size={29}/></div>
        <p className="flex items-center gap-2 text-[10px] tracking-[.28em] text-[#c4a66e]"><span className="h-px w-7 bg-[#c4a66e]/50"/> O TEU COPILOTO DE NEGÓCIO</p>
        <h2 className="mt-3 text-2xl font-semibold tracking-tight sm:text-3xl">Olá. O que estás a construir?</h2>
        <p className="mt-3 max-w-lg text-sm leading-6 text-neutral-400">Conta-me a tua ideia, os teus objetivos ou aquilo que te está a bloquear. Vamos pensar juntos e transformar isso num plano concreto.</p>
        <div className="mt-7 grid gap-2 sm:grid-cols-2">{starters.map((item) => <button key={item} type="button" onClick={() => send(item)} disabled={sending} className="group rounded-xl border border-white/[.08] bg-gradient-to-br from-white/[.045] to-white/[.015] p-4 text-left text-xs leading-5 text-neutral-300 transition duration-300 hover:-translate-y-0.5 hover:border-[#c4a66e]/45 hover:from-[#c4a66e]/[.09] hover:to-white/[.02] hover:shadow-[0_12px_30px_rgba(0,0,0,.2)] disabled:opacity-50">{item}</button>)}</div>
      </div> : messages.map((message, index) => <div key={index} className={'flex gap-3 '+(message.role === 'user' ? 'justify-end' : 'justify-start')}>
        {message.role === 'model' && <div className="mt-1 grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[#c4a66e]/25 bg-[#c4a66e]/[.07] text-[#d9bd87]"><Sparkles size={15}/></div>}
        <div className={'max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-6 '+(message.role === 'user' ? 'bg-[#c4a66e] text-[#17130b]' : 'border border-white/[.07] bg-[#19191b] text-neutral-200')}>
          <div className="whitespace-pre-wrap break-words">{message.content}</div>
        </div>
        {message.role === 'user' && <div className="mt-1 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white/[.07] text-neutral-400"><User size={15}/></div>}
      </div>)}
      {sending && <div className="flex items-center gap-3 text-xs text-neutral-500"><div className="grid h-8 w-8 place-items-center rounded-lg border border-[#c4a66e]/25 text-[#d9bd87]"><Sparkles size={15}/></div>A EMBER AI está a pensar…</div>}
      {diagnostic && <div role="status" className="ml-11 rounded-lg border border-[#c4a66e]/20 bg-[#c4a66e]/[.06] p-3 text-xs leading-5 text-[#e2c58d]">{diagnostic}</div>}
      {error && <div role="alert" className="ml-11 rounded-lg border border-red-500/20 bg-red-500/[.06] p-3 text-xs leading-5 text-red-200">{error} <button type="button" onClick={() => send(messages[messages.length - 1]?.content || '')} className="ml-2 underline">Tentar novamente</button></div>}
      <div ref={bottomRef}/>
    </div>

    <form onSubmit={(event) => { event.preventDefault(); void send(); }} className="border-t border-white/[.07] bg-[#0c0c0d]/90 p-3 backdrop-blur sm:p-5">
      <div className="mx-auto flex max-w-3xl items-end gap-2 rounded-xl border border-white/10 bg-[#151516] p-2 focus-within:border-[#c4a66e]/45">
        <textarea value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send(); } }} rows={1} maxLength={3000} placeholder="Fala-me sobre o teu projeto…" className="max-h-32 min-h-10 flex-1 resize-y bg-transparent px-2 py-2 text-sm text-white outline-none placeholder:text-neutral-600" />
        <button type="submit" disabled={sending || !input.trim()} aria-label="Enviar mensagem" className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[#c4a66e] text-black transition hover:bg-[#d9bd87] disabled:cursor-not-allowed disabled:opacity-40"><ArrowUp size={18}/></button>
      </div>
      <p className="mt-2 text-center text-[9px] text-neutral-600">A IA pode cometer erros. Confirma dados importantes antes de tomares decisões.</p>
    </form>
  </section>;
}
