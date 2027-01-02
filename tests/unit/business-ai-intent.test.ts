import { describe, expect, it } from 'vitest';
import { getExplicitWorkspaceNavigation, shouldOpenWebsiteStudio } from '../../src/business/businessAiIntent.ts';

describe('EMBER AI website intent routing', () => {
  it.each([
    'Quero criar o website da minha marca.',
    'Podes fazer um site para a minha loja?',
    'Ajuda-me a construir uma página para o negócio.',
    'Gera uma loja online para vender os meus produtos.',
    'Preciso de um website.',
    'Edita o site para ficar mais premium.',
  ])('opens Website Studio for an explicit request: %s', (message) => {
    expect(shouldOpenWebsiteStudio(message)).toBe(true);
  });

  it.each([
    'O que achas do meu site atual?',
    'Quero saber se o site está bom.',
    'Não quero criar um site agora.',
    'Não faças um website.',
    'Como consigo mais clientes?',
    'Tenho uma loja online e as vendas caíram.',
    '',
  ])('keeps ordinary conversation in the AI chat: %s', (message) => {
    expect(shouldOpenWebsiteStudio(message)).toBe(false);
  });
});


describe('EMBER AI explicit workspace actions', () => {
  it.each([
    ['Abre as encomendas.', 'Orders'],
    ['Mostra o Analytics.', 'Analytics'],
    ['Quero ver os produtos.', 'Commerce'],
    ['Abre os anúncios.', 'Ads Studio'],
    ['Vai para as automações.', 'Automations'],
    ['Abre as definições.', 'Settings'],
  ])('routes an explicit navigation command: %s', (message, section) => {
    expect(getExplicitWorkspaceNavigation(message)).toBe(section);
  });

  it.each([
    'O que achas das minhas encomendas?',
    'Como posso melhorar as vendas?',
    'Tenho produtos novos.',
    'Não abras as encomendas.',
    '',
  ])('does not navigate during ordinary conversation: %s', (message) => {
    expect(getExplicitWorkspaceNavigation(message)).toBeNull();
  });
});
