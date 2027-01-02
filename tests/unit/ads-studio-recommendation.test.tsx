// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdsStudio from '../../src/business/AdsStudio';
import { api } from '../../src/lib/api';

describe('Ads Studio approved EMBER AI drafts',()=>{
 beforeEach(()=>vi.restoreAllMocks());
 it('imports an approved recommendation and saves it without publishing',async()=>{
  const recommendation={
   id:'rec-campaign',title:'Prepara uma campanha para a mochila',
   evidence:'O catálogo já tem a mochila registada.',
   recommendation:'Apresenta a mochila a pessoas interessadas em acessórios.',
   nextAction:'Revê o anúncio antes de o publicar.',
   actionType:'draft_campaign' as const,
   actionPayload:{task:'Preparar campanha',product:'Mochila',draftTitle:'Leva o essencial contigo',draftBody:'Conhece a mochila e os seus detalhes.',cta:'Saber mais',audience:'Pessoas interessadas em acessórios',channel:'instagram' as const},
   metric:'Cliques no website',confidence:'medium' as const,status:'approved' as const,generatedAt:new Date().toISOString(),
  };
  vi.spyOn(api,'getBusinessMarketingDraft').mockResolvedValue({draft:null,updatedAt:null});
  vi.spyOn(api,'getBusinessAutomation').mockResolvedValue({automation:{workspaceId:'w',weeklySummaryEnabled:false,updatedAt:'',lastRun:null,aiRecommendation:recommendation}});
  const save=vi.spyOn(api,'saveBusinessMarketingDraft').mockResolvedValue({ok:true,updatedAt:new Date().toISOString()});
  const mark=vi.spyOn(api,'markBusinessAIRecommendationPrepared').mockResolvedValue({recommendation:{...recommendation,status:'prepared',preparedAt:new Date().toISOString()}});
  render(<AdsStudio businessName="Loja Norte" workspaceId="w" projectId="p1"/>);
  const importButton=await screen.findByRole('button',{name:'Guardar como rascunho no Ads Studio'});
  await waitFor(()=>expect(importButton.hasAttribute('disabled')).toBe(false));
  fireEvent.click(importButton);
  await waitFor(()=>expect(save).toHaveBeenCalledOnce());
  expect(save.mock.calls[0][0]).toMatchObject({
   product:'Mochila',audience:'Pessoas interessadas em acessórios',goal:'sales',
   campaign:{headline:'Leva o essencial contigo',body:'Conhece a mochila e os seus detalhes.',cta:'Saber mais'},
  });
  expect(mark).toHaveBeenCalledWith('rec-campaign','p1');
 });
});
