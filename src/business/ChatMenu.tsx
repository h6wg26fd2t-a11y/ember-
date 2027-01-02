import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Menu, X } from 'lucide-react';

// Adds an always-visible menu to the EMBER AI header to jump between questions.
export default function ChatMenu() {
  const [header, setHeader] = useState<Element | null>(null);
  const [items, setItems] = useState<HTMLElement[] | null>(null);

  useEffect(() => {
    const find = () => setHeader(document.querySelector('.ember-ai-panel > div:first-child'));
    find();
    const observer = new MutationObserver(find);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  useEffect(() => setItems(null), [header]);

  if (!header) return null;

  const toggle = () => setItems(items ? null : Array.from(
    header.parentElement?.querySelectorAll<HTMLElement>(':scope > div:nth-child(2) .justify-end') || []
  ));

  return createPortal(
    <div className="relative ml-2 shrink-0">
      <button type="button" onClick={toggle} aria-label="Navegar na conversa" aria-expanded={!!items} className="grid h-10 w-10 place-items-center rounded-lg text-neutral-300 hover:bg-white/[.06] hover:text-white">
        {items ? <X size={18} /> : <Menu size={18} />}
      </button>
      {items && (
        <nav className="ember-scroll ember-shadow-popover absolute right-0 top-12 z-30 max-h-[60vh] w-[min(18rem,80vw)] overflow-y-auto rounded-xl border border-white/10 bg-[#121614] p-2 text-left">
          <p className="px-3 py-2 text-[10px] font-semibold uppercase tracking-[.18em] text-[#89ab91]">Nesta conversa</p>
          {!items.length && <p className="px-3 py-2 text-xs text-neutral-400">Ainda não há mensagens.</p>}
          {items.map((item, index) => (
            <button key={index} type="button" onClick={() => { item.scrollIntoView({ behavior: 'smooth', block: 'center' }); setItems(null); }} className="block w-full truncate rounded-lg px-3 py-2.5 text-left text-xs text-neutral-200 hover:bg-[#668b70]/15">
              {item.textContent}
            </button>
          ))}
        </nav>
      )}
    </div>,
    header
  );
}
