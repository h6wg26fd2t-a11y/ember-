import { Component, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import ChatMenu from './business/ChatMenu.tsx';
import './index.css';
import './ember-theme.css';
import './ember-glass.css';

type BoundaryState = { failed: boolean };

class AppErrorBoundary extends Component<{ children: ReactNode }, BoundaryState> {
  state: BoundaryState = { failed: false };

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Keep diagnostics in the browser console without exposing internals to users.
    console.error('[EMBER] A aplicação encontrou um erro de interface.', error, info.componentStack);
  }

  render() {
    if (this.state.failed) {
      return (
        <main className="flex min-h-screen items-center justify-center bg-[#090b0a] px-6 text-white">
          <section className="w-full max-w-md rounded-2xl border border-[#668b70]/25 bg-[#111512] p-7 text-center shadow-2xl">
            <div className="mx-auto mb-5 grid h-11 w-11 place-items-center rounded-xl border border-[#668b70]/30 bg-[#668b70]/10 text-[#a7c7ad]">E</div>
            <p className="text-[10px] font-semibold tracking-[.24em] text-[#91b99a]">EMBER BUSINESS</p>
            <h1 className="mt-3 text-xl font-medium">Não foi possível abrir esta área.</h1>
            <p className="mt-3 text-sm leading-6 text-neutral-400">A tua sessão e os dados guardados não foram apagados. Atualiza a página para tentar novamente.</p>
            <button type="button" onClick={() => window.location.reload()} className="mt-6 min-h-11 w-full rounded-lg bg-[#668b70] px-5 py-3 text-sm font-semibold text-[#071009] transition hover:bg-[#7da987]">Atualizar aplicação</button>
          </section>
        </main>
      );
    }
    return this.props.children;
  }
}

const root = document.getElementById('root');
if (!root) throw new Error('EMBER root element was not found.');

createRoot(root).render(
  <AppErrorBoundary>
    <App />
    <ChatMenu />
  </AppErrorBoundary>
);
