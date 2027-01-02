// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import WebsiteStudio from '../../src/business/WebsiteStudio';
import { api } from '../../src/lib/api';

describe('Website Studio',()=>{
 beforeEach(()=>{localStorage.clear();vi.restoreAllMocks();});
 it('edits the brand and headline in the live preview',()=>{
  render(<WebsiteStudio workspaceId="local"/>);
  fireEvent.change(screen.getByLabelText('Nome da marca'),{target:{value:'Atelier Norte'}});
  fireEvent.change(screen.getByLabelText('Título principal'),{target:{value:'Design com propósito.'}});
  expect(screen.getByText('ATELIER NORTE')).toBeTruthy();
  expect(screen.getByText('Design com propósito.')).toBeTruthy();
 });
 it('creates a local concept based on the business category',()=>{
  render(<WebsiteStudio workspaceId="local"/>);
  fireEvent.change(screen.getByLabelText('Tipo de negócio'),{target:{value:'Restaurante'}});
  fireEvent.click(screen.getByRole('button',{name:'Usar conceito rápido'}));
  expect(screen.getByText('Sabores que ficam na memória.')).toBeTruthy();
  expect(screen.getByRole('status').textContent).toContain('modelos locais');
 });
 it('switches to a mobile preview and persists the draft for the workspace',()=>{
  const first=render(<WebsiteStudio workspaceId="local"/>);
  fireEvent.change(screen.getByLabelText('Nome da marca'),{target:{value:'Loja Açoriana'}});
  fireEvent.click(screen.getByRole('button',{name:'Pré-visualização telemóvel'}));
  expect(screen.getByRole('button',{name:'Pré-visualização telemóvel'}).getAttribute('aria-pressed')).toBe('true');
  first.unmount();
  render(<WebsiteStudio workspaceId="local"/>);
  expect((screen.getByLabelText('Nome da marca') as HTMLInputElement).value).toBe('Loja Açoriana');
  expect(screen.getByText('LOJA AÇORIANA')).toBeTruthy();
 });

 it('restores a project-specific conversation and sends it as context for the next edit',async()=>{
  const projectId='project-chat-memory';
  const historyKey='ember-website-ai-chat-workspace-chat-memory-'+projectId;
  localStorage.setItem(historyKey,JSON.stringify([
   {role:'user',content:'Quero um estilo minimalista.'},
   {role:'assistant',content:'Mantive o estilo minimalista.'},
  ]));
  vi.spyOn(api,'getBusinessWebsiteDraft').mockResolvedValue({draft:null,updatedAt:null,publishedUrl:null,publishedAt:null,needsRepublish:false});
  vi.spyOn(api,'saveBusinessWebsiteDraft').mockResolvedValue({ok:true,updatedAt:new Date().toISOString()});
  const generatedCopy={
   brand:'A tua marca',category:'O teu negócio',audience:'Pessoas que podem beneficiar do teu produto ou serviço.',
   offer:'Um produto ou serviço que queres apresentar online.',message:'Alterei apenas o título.',
   heroLayout:'split' as const,heroImagePosition:'center' as const,showAbout:true,showContact:true,
   seoTitle:'',seoDescription:'',headline:'Um título mais curto.',description:'Peças essenciais para todos os dias. Design cuidado, sem excessos.',
   cta:'Descobrir coleção',aboutHeadline:'Feito para fazer parte do teu dia.',
   aboutDescription:'Peças essenciais com materiais e acabamentos cuidados.',
   productSectionHeadline:'Escolhas com intenção.',accent:'#287b59',animation:'fade' as const,
   valueHeadline:'',valueDescription:'',closingHeadline:'',closingDescription:'',
   sections:[{eyebrow:'VALOR',title:'Uma escolha cuidada',body:'Detalhes com intenção.',style:'minimal' as const},{eyebrow:'MARCA',title:'Simplicidade',body:'Uma experiência simples.',style:'editorial' as const}],
   changedFields:['headline'],
  };
  const generate=vi.spyOn(api,'generateBusinessWebsiteCopy').mockResolvedValue({copy:generatedCopy,provider:'gemini'});
  render(<WebsiteStudio workspaceId="workspace-chat-memory" projectId={projectId}/>);
  await waitFor(()=>expect(screen.getByText('Quero um estilo minimalista.')).toBeTruthy());
  fireEvent.change(screen.getByPlaceholderText(/Quero uma loja de roupa/),{target:{value:'Muda apenas o título.'}});
  fireEvent.click(screen.getByRole('button',{name:'Criar / alterar site'}));
  await waitFor(()=>expect(screen.getByText('Um título mais curto.')).toBeTruthy());
  expect(generate).toHaveBeenCalledOnce();
  const brief=generate.mock.calls[0][0];
  expect(brief.conversationHistory).toEqual([
   {role:'user',content:'Quero um estilo minimalista.'},
   {role:'assistant',content:'Mantive o estilo minimalista.'},
   {role:'user',content:'Muda apenas o título.'},
  ]);
  expect(brief.currentDraft).toMatchObject({headline:'Essentials, made to last.'});
  await waitFor(()=>{
   const saved=JSON.parse(localStorage.getItem(historyKey)||'[]');
   expect(saved).toHaveLength(4);
   expect(saved[3].content).toBe('Alterei apenas o título.');
  });
  expect(screen.getAllByText('Peças essenciais para todos os dias. Design cuidado, sem excessos.').length).toBeGreaterThan(0);
 });
 it('keeps chat history separate between different projects',async()=>{
  vi.spyOn(api,'getBusinessWebsiteDraft').mockResolvedValue({draft:null,updatedAt:null,publishedUrl:null,publishedAt:null,needsRepublish:false});
  localStorage.setItem('ember-website-ai-chat-workspace-project-a',JSON.stringify([{role:'user',content:'Conversa do projeto A.'}]));
  localStorage.setItem('ember-website-ai-chat-workspace-project-b',JSON.stringify([{role:'user',content:'Conversa do projeto B.'}]));
  const view=render(<WebsiteStudio workspaceId="workspace" projectId="project-a"/>);
  expect(screen.getByText('Conversa do projeto A.')).toBeTruthy();
  view.rerender(<WebsiteStudio workspaceId="workspace" projectId="project-b"/>);
  await waitFor(()=>expect(screen.getByText('Conversa do projeto B.')).toBeTruthy());
  expect(screen.queryByText('Conversa do projeto A.')).toBeNull();
 });

 it('exports a standalone HTML file',()=>{
  const create=vi.fn(()=> 'blob:website'),revoke=vi.fn();
  Object.defineProperty(URL,'createObjectURL',{configurable:true,value:create});
  Object.defineProperty(URL,'revokeObjectURL',{configurable:true,value:revoke});
  render(<WebsiteStudio workspaceId="local"/>);
  fireEvent.click(screen.getByRole('button',{name:'Exportar'}));
  expect(create).toHaveBeenCalledOnce();
  expect(revoke).toHaveBeenCalledWith('blob:website');
  expect(screen.getByRole('status').textContent).toContain('exportado em HTML');
 });
});
