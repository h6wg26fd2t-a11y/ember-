// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import WebsiteStudio from '../../src/business/WebsiteStudio';

describe('Website Studio',()=>{
 beforeEach(()=>localStorage.clear());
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
 it('applies and persists a visual design preset in the live preview',()=>{
  const first=render(<WebsiteStudio workspaceId="local"/>);
  fireEvent.click(screen.getByRole('button',{name:/Nocturne/}));
  expect(screen.getByTestId('website-preview').getAttribute('data-design')).toBe('nocturne');
  first.unmount();
  render(<WebsiteStudio workspaceId="local"/>);
  expect(screen.getByTestId('website-preview').getAttribute('data-design')).toBe('nocturne');
  expect(screen.getByRole('button',{name:/Nocturne/}).getAttribute('aria-pressed')).toBe('true');
 });
 it('exports the selected visual theme and sends the main button to a real section',async()=>{
  let exported:Blob|undefined;
  const create=vi.fn((blob:Blob)=>{exported=blob;return 'blob:website';}),revoke=vi.fn();
  Object.defineProperty(URL,'createObjectURL',{configurable:true,value:create});
  Object.defineProperty(URL,'revokeObjectURL',{configurable:true,value:revoke});
  render(<WebsiteStudio workspaceId="local"/>);
  fireEvent.click(screen.getByRole('button',{name:/Nocturne/}));
  fireEvent.click(screen.getByRole('button',{name:'Exportar'}));
  expect(exported).toBeTruthy();
  const html=await exported!.text();
  expect(html).toContain('body{background:#111115;color:#f3f0e9}');
  expect(html).toContain('class="cta" href="#contacto"');
 });
 it('creates, edits and removes a custom website section',()=>{
  render(<WebsiteStudio workspaceId="local"/>);
  fireEvent.click(screen.getByRole('button',{name:/Adicionar secção/}));
  fireEvent.change(screen.getByLabelText('Título da secção'),{target:{value:'Uma marca com propósito'}});
  expect(screen.getByTestId('website-preview').textContent).toContain('Uma marca com propósito');
  fireEvent.click(screen.getByRole('button',{name:'Eliminar'}));
  expect(screen.getByTestId('website-preview').textContent).not.toContain('Uma marca com propósito');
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
