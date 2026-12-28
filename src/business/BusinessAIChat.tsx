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

  function newConversation() {
    if (sending) return;
    setMessages([]);
    setError('');
    setInput('');
  }

  return <section className="mx-auto flex h-[min(760px,calc(100dvh-190px))] min-h-[480px] max-w-5xl flex-col overflow-hidden rounded-2xl border border-white/[.08] bg-[#101011]">
    <div className="flex items-center justify-between border-b border-white/[.07] px-4 py-4 sm:px-6">
      <div className="flex items-center gap-3">
        <div className="grid h-10 w-10 place-items-center rounded-xl border border-[#c4a66e]/30 bg-[#c4a66e]/[.08] text-[#d9bd87]"><Sparkles size={19}/></div>
        <div><div className="text-sm font-medium">EMBER AI</div><div className="mt-1 text-[10px] text-neutral-500">A tua parceira para desenvolver {businessName || 'o teu projeto'}</div></div>
      </div>
      <button type="button" onClick={newConversation} disabled={sending || !messages.length} className="flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-[11px] text-neutral-400 hover:text-white disabled:opacity-30"><Plus size={14}/> Nova conversa</button>
    </div>

    <div className="flex-1 space-y-5 overflow-y-auto px-4 py-6 sm:px-6">
      {!messages.length ? <div className="mx-auto flex min-h-full max-w-2xl flex-col justify-center">
        <div className="mb-5 grid h-12 w-12 place-items-center rounded-2xl border border-[#c4a66e]/30 bg-[#c4a66e]/[.08] text-[#d9bd87]"><Bot size={23}/></div>
        <p className="text-[10px] tracking-[.28em] text-[#c4a66e]">O TEU COPILOTO DE NEGÓCIO</p>
        <h2 className="mt-3 text-2xl font-semibold tracking-tight sm:text-3xl">Olá. O que estás a construir?</h2>
        <p className="mt-3 max-w-lg text-sm leading-6 text-neutral-400">Conta-me a tua ideia, os teus objetivos ou aquilo que te está a bloquear. Vamos pensar juntos e transformar isso num plano concreto.</p>
        <div className="mt-7 grid gap-2 sm:grid-cols-2">{starters.map((item) => <button key={item} type="button" onClick={() => send(item)} disabled={sending} className="rounded-xl border border-white/[.08] bg-white/[.025] p-3 text-left text-xs leading-5 text-neutral-300 transition hover:border-[#c4a66e]/40 hover:bg-[#c4a66e]/[.05] disabled:opacity-50">{item}</button>)}</div>
      </div> : messages.map((message, index) => <div key={index} className={'flex gap-3 '+(message.role === 'user' ? 'justify-end' : 'justify-start')}>
        {message.role === 'model' && <div className="mt-1 grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[#c4a66e]/25 bg-[#c4a66e]/[.07] text-[#d9bd87]"><Sparkles size={15}/></div>}
        <div className={'max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-6 '+(message.role === 'user' ? 'bg-[#c4a66e] text-[#17130b]' : 'border border-white/[.07] bg-[#19191b] text-neutral-200')}>
          <div className="whitespace-pre-wrap break-words">{message.content}</div>
        </div>
        {message.role === 'user' && <div className="mt-1 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white/[.07] text-neutral-400"><User size={15}/></div>}
      </div>)}
      {sending && <div className="flex items-center gap-3 text-xs text-neutral-500"><div className="grid h-8 w-8 place-items-center rounded-lg border border-[#c4a66e]/25 text-[#d9bd87]"><Sparkles size={15}/></div>A EMBER AI está a pensar…</div>}
      {error && <div role="alert" className="ml-11 rounded-lg border border-red-500/20 bg-red-500/[.06] p-3 text-xs leading-5 text-red-200">{error} <button type="button" onClick={() => send(messages[messages.length - 1]?.content || '')} className="ml-2 underline">Tentar novamente</button></div>}
      <div ref={bottomRef}/>
    </div>

    <form onSubmit={(event) => { event.preventDefault(); void send(); }} className="border-t border-white/[.07] bg-[#0c0c0d] p-3 sm:p-5">
      <div className="mx-auto flex max-w-3xl items-end gap-2 rounded-xl border border-white/10 bg-[#151516] p-2 focus-within:border-[#c4a66e]/45">
        <textarea value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send(); } }} rows={1} maxLength={3000} placeholder="Fala-me sobre o teu projeto…" className="max-h-32 min-h-10 flex-1 resize-y bg-transparent px-2 py-2 text-sm text-white outline-none placeholder:text-neutral-600" />
        <button type="submit" disabled={sending || !input.trim()} aria-label="Enviar mensagem" className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[#c4a66e] text-black transition hover:bg-[#d9bd87] disabled:cursor-not-allowed disabled:opacity-40"><ArrowUp size={18}/></button>
      </div>
      <p className="mt-2 text-center text-[9px] text-neutral-600">A IA pode cometer erros. Confirma dados importantes antes de tomares decisões.</p>
    </form>
  </section>;
}
