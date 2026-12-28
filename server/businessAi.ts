import { GoogleGenAI } from '@google/genai';

export type BusinessChatMessage = { role: 'user' | 'model'; content: string };

function clean(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

export async function replyAsBusinessAI(input: {
  messages: BusinessChatMessage[];
  business: { name: string; projectName: string; projectType: string; description: string; goal: string };
  sales: { revenue: number; orders: number; averageOrderValue: number; currency: string; topProducts: Array<{ name: string; revenue: number }> };
}): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new Error('AI_NOT_CONFIGURED');
  const ai = new GoogleGenAI({ apiKey });
  const history = input.messages.slice(-16).map((message) => ({
    role: message.role,
    parts: [{ text: clean(message.content, 3000) }],
  }));
  const prompt = [
    'És a EMBER AI, copiloto estratégico e operacional de pequenos negócios e projetos.',
    'Fala em português europeu, de forma natural, próxima, clara e prática. Não digas que és humana.',
    'Ajuda a pessoa a pensar, validar ideias, definir público, proposta de valor, preços, marca, website, marketing, aquisição de clientes, vendas e operações.',
    'Faz uma pergunta de cada vez quando faltarem dados. Dá passos concretos e exemplos adaptados ao projeto.',
    'Usa os dados do workspace apenas como contexto; nunca inventes vendas, clientes, resultados, integrações ou ações executadas.',
    'Não afirmes que publicaste websites, enviaste campanhas, alteraste definições ou executaste ações. Podes preparar planos e rascunhos, mas pede aprovação antes de qualquer ação externa.',
    'Quando não houver vendas importadas, explica que ainda não tens dados reais suficientes para conclusões comerciais.',
    'Mantém respostas organizadas e concisas, sem listas enormes. Se a pessoa estiver só a explorar uma ideia, conversa com ela e ajuda-a a desenvolvê-la.',
    'CONTEXTO DO WORKSPACE (dados fornecidos pela aplicação):',
    JSON.stringify(input.business),
    'RESUMO DE VENDAS (apenas se houver dados importados):',
    JSON.stringify(input.sales),
    'Conversa recente:',
  ].join('\n');
  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    contents: history,
    config: { systemInstruction: prompt, temperature: 0.7, maxOutputTokens: 900 },
  });
  const answer = response.text?.trim() ?? '';
  if (!answer || answer.length > 7000) throw new Error('AI_INVALID_RESPONSE');
  return answer;
}


/** Minimal authenticated Gemini connectivity check; never returns the API key. */
export async function diagnoseGeminiConnection(): Promise<{ ok: true; model: string }> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new Error('AI_NOT_CONFIGURED');
  const ai = new GoogleGenAI({ apiKey });
  await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    contents: 'Responde apenas: OK',
    config: { maxOutputTokens: 8, temperature: 0 },
  });
  return { ok: true, model: 'gemini-2.5-flash' };
}
