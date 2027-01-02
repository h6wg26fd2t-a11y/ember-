// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import GrowthGuide from '../../src/business/GrowthGuide';
import { api } from '../../src/lib/api';

describe('EMBER AI growth recommendation',()=>{
 beforeEach(()=>vi.restoreAllMocks());
 it('loads one AI recommendation and records approval without claiming execution',async()=>{
  const recommendation={
   id:'rec-test',title:'Prepara uma campanha',evidence:'O produto principal ainda não tem campanha.',
   recommendation:'Prepara um rascunho para apresentar o produto.',
   nextAction:'Revê o texto antes de o usar.',
   actionType:'draft_campaign' as const,
   actionPayload:{task:'Criar rascunho',draftTitle:'Conhece a coleção',draftBody:'Descobre os detalhes.',audience:'Clientes potenciais',channel:'instagram' as const},
   metric:'Cliques no link',confidence:'medium' as const,status:'pending' as const,generatedAt:new Date().toISOString(),
  };
  vi.spyOn(api,'getBusinessAutomation').mockResolvedValue({automation:{workspaceId:'w',weeklySummaryEnabled:false,updatedAt:'',lastRun:null}});
  vi.spyOn(api,'generateBusinessAIRecommendation').mockResolvedValue({recommendation});
  const decide=vi.spyOn(api,'decideBusinessAIRecommendation').mockResolvedValue({recommendation:{...recommendation,status:'approved'},executed:false});
  const navigate=vi.fn();
  render(<GrowthGuide compact salesCount={0} projectCount={1} goalCount={1} isDemo={false} projectId="p1" onNavigate={navigate}/>);
  await waitFor(()=>expect(screen.getByText('Prepara uma campanha')).toBeTruthy());
  expect(screen.getByText('Conhece a coleção')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Aprovar plano'}));
  await waitFor(()=>expect(screen.getByText('Plano aprovado e guardado. Ainda não foi executado.')).toBeTruthy());
  expect(decide).toHaveBeenCalledWith('rec-test','approved','p1');
  expect(screen.getByRole('button',{name:'Abrir Ads Studio'})).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Abrir Ads Studio'}));
  expect(navigate).toHaveBeenCalledWith('Ads Studio');
 });
});
