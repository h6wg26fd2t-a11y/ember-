import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Link2, RefreshCw, ShieldCheck, Unplug } from 'lucide-react';
import { api } from '../lib/api.ts';

type Provider = 'shopify' | 'woocommerce';
type Integration = { provider: Provider; projectId: string | null; storeUrl: string; connectedAt: string; lastTestedAt: string | null; lastSyncedAt: string | null; lastSyncCount: number };

export default function StoreIntegrations({ canManage, projectId, onSynced }: { canManage: boolean; projectId?: string; onSynced: () => Promise<void> }) {
  const [integrations, setIntegrations] = useState<Integration[]>([]);
  const [encryptionConfigured, setEncryptionConfigured] = useState(false);
  const [provider, setProvider] = useState<Provider>('shopify');
  const [storeUrl, setStoreUrl] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [consumerKey, setConsumerKey] = useState('');
  const [consumerSecret, setConsumerSecret] = useState('');
  const [busy, setBusy] = useState<Provider | 'load' | null>('load');
  const [notice, setNotice] = useState('');
  const lastSyncRef = useRef<Record<string, string | null>>({});
  const onSyncedRef = useRef(onSynced);
  useEffect(() => { onSyncedRef.current = onSynced; }, [onSynced]);

  const refresh = useCallback(async (silent = false) => {
    if (!silent) setBusy('load');
    try {
      const result = await api.getBusinessIntegrations(projectId);
      const changed = result.integrations.some(item => {
        const key = `${projectId || 'default'}:${item.provider}`;
        const previous = lastSyncRef.current[key];
        lastSyncRef.current[key] = item.lastSyncedAt;
        return previous !== undefined && previous !== item.lastSyncedAt && item.lastSyncedAt !== null;
      });
      setIntegrations(result.integrations);
      setEncryptionConfigured(result.encryptionConfigured);
      if (changed) await onSyncedRef.current();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Não foi possível carregar as integrações.');
    } finally { if (!silent) setBusy(null); }
  }, [projectId]);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => { const timer = window.setInterval(() => { void refresh(true); }, 60_000); return () => window.clearInterval(timer); }, [refresh]);

  const byProvider = (name: Provider) => integrations.find(item => item.provider === name);
  const connect = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(provider); setNotice('');
    try {
      const payload = provider === 'shopify'
        ? { storeUrl, accessToken, projectId }
        : { storeUrl, consumerKey, consumerSecret, projectId };
      const result = await api.connectBusinessStore(provider, payload);
      setIntegrations(current => [...current.filter(item => item.provider !== provider), result.integration]);
      lastSyncRef.current[`${projectId || 'default'}:${provider}`] = result.integration.lastSyncedAt;
      setAccessToken(''); setConsumerKey(''); setConsumerSecret('');
      setNotice(provider === 'shopify' ? 'Shopify ligado. A ligação foi testada com sucesso.' : 'WooCommerce ligado. A ligação foi testada com sucesso.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Não foi possível ligar a loja.');
    } finally { setBusy(null); }
  };

  const sync = async (name: Provider) => {
    setBusy(name); setNotice('');
    try {
      const result = await api.syncBusinessStore(name, projectId);
      await refresh(true);
      setNotice(result.imported > 0 ? `Sincronização concluída: ${result.imported} encomendas importadas para a análise comercial.` : 'Não foram encontradas encomendas elegíveis. Os dados anteriores foram preservados.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Não foi possível sincronizar a loja.');
    } finally { setBusy(null); }
  };

  const disconnect = async (name: Provider) => {
    if (!window.confirm('Queres desligar esta loja da EMBER? Os dados já importados não serão apagados.')) return;
    setBusy(name); setNotice('');
    try {
      await api.disconnectBusinessStore(name, projectId);
      setIntegrations(current => current.filter(item => item.provider !== name));
      setNotice('Loja desligada. Os dados já importados foram mantidos.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Não foi possível desligar a loja.');
    } finally { setBusy(null); }
  };

  const card = (name: Provider, title: string, description: string) => {
    const item = byProvider(name);
    return <section className="rounded-xl border border-white/[.08] bg-black/20 p-5" key={name}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h3 className="text-sm font-semibold text-neutral-100">{title}</h3><p className="mt-1 max-w-xl text-xs leading-5 text-neutral-500">{description}</p></div>
        <span className={'rounded-full border px-3 py-1 text-[10px] '+(item?'border-[#69c99a]/25 bg-[#69c99a]/[.08] text-[#8ed3aa]':'border-white/10 bg-white/[.03] text-neutral-500')}>{item?'Ligada':'Não ligada'}</span>
      </div>
      {item ? <div className="mt-4 rounded-lg border border-white/[.06] bg-white/[.025] p-3">
        <div className="flex items-center gap-2 text-xs text-neutral-200"><CheckCircle2 size={14} className="text-[#78c9a1]"/>{item.storeUrl}</div>
        <p className="mt-2 text-[10px] text-neutral-500">{item.lastSyncedAt ? `Última sincronização: ${new Date(item.lastSyncedAt).toLocaleString('pt-PT')} · ${item.lastSyncCount} encomendas` : 'Ainda não foi feita nenhuma sincronização.'}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" disabled={!canManage || busy!==null} onClick={()=>void sync(name)} className="inline-flex items-center gap-2 rounded-lg bg-[#326f4e] px-3 py-2 text-xs font-semibold text-white disabled:opacity-40"><RefreshCw size={13}/>{busy===name?'A sincronizar…':'Sincronizar encomendas'}</button>
          <button type="button" disabled={!canManage || busy!==null} onClick={()=>void disconnect(name)} className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-xs text-neutral-400 disabled:opacity-40"><Unplug size={13}/>Desligar</button>
        </div>
      </div> : <p className="mt-4 text-[11px] text-neutral-500">Ainda não existe uma ligação para este fornecedor neste projeto.</p>}
    </section>;
  };

  return <div className="space-y-4">
    <div className="rounded-xl border border-[#69c99a]/15 bg-[#69c99a]/[.045] p-5">
      <div className="flex items-center gap-2 text-sm font-medium text-neutral-100"><ShieldCheck size={16} className="text-[#78c9a1]"/> Ligações seguras</div>
      <p className="mt-2 text-xs leading-5 text-neutral-400">A EMBER importa encomendas pagas para o projeto selecionado e atualiza o Commerce, Analytics e a Inteligência. Depois de ligares a loja, a sincronização é automática a cada 15 minutos; também podes sincronizar manualmente. As credenciais ficam cifradas no servidor e a EMBER nunca altera produtos, preços ou encomendas na tua loja.</p>
      {!encryptionConfigured&&<p className="mt-3 rounded-lg border border-amber-500/20 bg-amber-500/[.06] p-3 text-[11px] text-amber-200">A configuração segura ainda não está ativa no servidor. É necessário definir a chave de encriptação antes de ligar qualquer loja.</p>}
    </div>
    {card('shopify','Shopify','Liga uma loja Shopify através de um token Admin API de uma aplicação personalizada.')}
    {card('woocommerce','WooCommerce','Liga uma loja WordPress/WooCommerce através de chaves REST API com permissões de leitura.')}
    <section className="rounded-xl border border-white/[.08] bg-[#111112] p-5">
      <h3 className="text-sm font-semibold text-neutral-100">{byProvider(provider)?'Atualizar ligação':'Ligar uma loja'}</h3>
      <div className="mt-4 flex gap-2">
        <button type="button" onClick={()=>setProvider('shopify')} className={'rounded-lg px-3 py-2 text-xs '+(provider==='shopify'?'bg-[#326f4e] text-white':'border border-white/10 text-neutral-400')}>Shopify</button>
        <button type="button" onClick={()=>setProvider('woocommerce')} className={'rounded-lg px-3 py-2 text-xs '+(provider==='woocommerce'?'bg-[#326f4e] text-white':'border border-white/10 text-neutral-400')}>WooCommerce</button>
      </div>
      
      <form onSubmit={connect} className="mt-4 space-y-3">
        <label className="block text-[11px] text-neutral-400">Endereço da loja<input required value={storeUrl} onChange={e=>setStoreUrl(e.target.value)} placeholder={provider==='shopify'?'a-minha-loja.myshopify.com':'https://a-minha-loja.pt'} className="mt-2 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-3 text-xs text-white outline-none focus:border-[#69c99a]/40"/></label>
        {provider==='shopify' ? <label className="block text-[11px] text-neutral-400">Token Admin API<input required type="password" autoComplete="new-password" value={accessToken} onChange={e=>setAccessToken(e.target.value)} placeholder="shpat_…" className="mt-2 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-3 text-xs text-white outline-none focus:border-[#69c99a]/40"/></label> : <>
          <label className="block text-[11px] text-neutral-400">Consumer key<input required type="password" autoComplete="new-password" value={consumerKey} onChange={e=>setConsumerKey(e.target.value)} placeholder="ck_…" className="mt-2 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-3 text-xs text-white outline-none focus:border-[#69c99a]/40"/></label>
          <label className="block text-[11px] text-neutral-400">Consumer secret<input required type="password" autoComplete="new-password" value={consumerSecret} onChange={e=>setConsumerSecret(e.target.value)} placeholder="cs_…" className="mt-2 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-3 text-xs text-white outline-none focus:border-[#69c99a]/40"/></label>
        </>}
        <button type="submit" disabled={!canManage || !encryptionConfigured || busy!==null} className="inline-flex items-center gap-2 rounded-lg bg-[#326f4e] px-4 py-3 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"><Link2 size={13}/>{busy===provider?'A testar ligação…':'Testar e guardar ligação'}</button>
        {!canManage&&<p className="text-[10px] text-neutral-500">Só o proprietário ou um administrador pode gerir integrações.</p>}
      </form>
    </section>
    {notice&&<p role="status" className="rounded-lg border border-white/[.07] bg-white/[.035] p-3 text-xs text-neutral-300">{notice}</p>}
  </div>;
}
