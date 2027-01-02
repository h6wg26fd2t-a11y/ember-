// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import InventoryManager from '../../src/business/InventoryManager';
import { api } from '../../src/lib/api';

describe('Store inventory manager',()=>{
 beforeEach(()=>vi.restoreAllMocks());
 it('shows low-stock alerts and saves inventory changes to the published store',async()=>{
  vi.spyOn(api,'getBusinessWebsiteDraft').mockResolvedValue({
   draft:{products:[
    {name:'Mochila',price:'30 €',stock:2},
    {name:'Boné',price:'15 €',stock:0},
    {name:'T-shirt',price:'20 €'},
   ]},
   updatedAt:new Date().toISOString(),publishedUrl:'/site/loja',publishedAt:new Date().toISOString(),needsRepublish:false,
  });
  const update=vi.spyOn(api,'updateBusinessProductStock').mockResolvedValue({
   product:{name:'Mochila',stock:10},updatedAt:new Date().toISOString(),publishedStockUpdated:true,
  });
  render(<InventoryManager projectId="p1" canManage onNavigate={vi.fn()}/>);
  await waitFor(()=>expect(screen.getByText('Mochila')).toBeTruthy());
  expect(screen.getAllByText('Stock baixo').length).toBeGreaterThan(0);
  expect(screen.getByText('Esgotado')).toBeTruthy();
  fireEvent.change(screen.getByRole('spinbutton',{name:'Stock de Mochila'}),{target:{value:'10'}});
  fireEvent.click(screen.getAllByRole('button',{name:'Guardar stock'})[0]);
  await waitFor(()=>expect(update).toHaveBeenCalledWith(0,10,'p1'));
  await waitFor(()=>expect(screen.getByText('Stock atualizado no catálogo e na loja publicada.')).toBeTruthy());
 });
});
