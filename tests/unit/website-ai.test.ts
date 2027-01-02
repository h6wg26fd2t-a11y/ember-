// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildWebsitePrompt } from '../../server/websiteAi.ts';

describe('Website Studio conversational context', () => {
  const base = { brand: 'North Studio', category: 'Moda', audience: 'Adultos', offer: 'Roupa essencial' };

  it('includes the existing website and previous decisions in the Gemini prompt', () => {
    const prompt = buildWebsitePrompt({
      ...base,
      userPrompt: 'Muda apenas o título para algo mais curto.',
      currentDraft: {
        brand: 'North Studio',
        headline: 'Essentials, made to last.',
        description: 'Peças essenciais para todos os dias.',
        cta: 'Descobrir coleção',
        accent: '#287b59',
        showAbout: false,
        showContact: true,
        products: [{ name: 'Hoodie real', description: 'Algodão orgânico', price: '79 €' }],
        generatedSections: [{ eyebrow: 'MATERIAIS', title: 'Feito com cuidado', body: 'Materiais selecionados.', style: 'editorial' }],
      },
      conversationHistory: [
        { role: 'user', content: 'Quero um estilo minimalista.' },
        { role: 'assistant', content: 'Mantive uma composição minimalista.' },
      ],
    });

    expect(prompt).toContain('Muda apenas o título para algo mais curto.');
    expect(prompt).toContain('Quero um estilo minimalista.');
    expect(prompt).toContain('North Studio');
    expect(prompt).toContain('Essentials, made to last.');
    expect(prompt).toContain('Hoodie real');
    expect(prompt).toContain('showAbout');
    expect(prompt).toContain('false');
    expect(prompt).toContain('Esta é uma edição incremental: mantém todos os elementos e textos atuais exatamente iguais');
    expect(prompt).toContain('changedFields deve conter apenas headline');
    expect(prompt).not.toContain('79 €');
  });

  it('bounds history length and each message before including it in the prompt', () => {
    const prompt = buildWebsitePrompt({
      ...base,
      conversationHistory: Array.from({ length: 20 }, (_, index) => ({
        role: 'user' as const,
        content: ('history-message-' + index + '-').padEnd(1200, 'x'),
      })),
    });

    expect(prompt).toContain('history-message-19-');
    expect(prompt).toContain('history-message-8-');
    expect(prompt).not.toContain('history-message-7-');
    expect(prompt).not.toContain('history-message-0-');
  });

  it('does not trust malformed draft values as structured instructions', () => {
    const prompt = buildWebsitePrompt({
      ...base,
      currentDraft: {
        brand: 123,
        headline: { unexpected: 'object' },
        showAbout: false,
        products: 'not-an-array',
      },
      conversationHistory: [{ role: 'user', content: 'Quero um site simples.' }],
    });

    expect(prompt).toContain('"brand":"North Studio"');
    expect(prompt).toContain('"headline":""');
    expect(prompt).toContain('"products":[]');
    expect(prompt).toContain('Quero um site simples.');
  });
});
