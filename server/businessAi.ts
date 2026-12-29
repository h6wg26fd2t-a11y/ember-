import { GoogleGenAI } from '@google/genai';

export type BusinessChatMessage = { role: 'user' | 'model'; content: string };

function clean(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

// Render may contain legacy Gemini variable names; try each configured key
// without exposing values, and fall through only when Google rejects a key.
function configuredGeminiApiKeys(): string[] {
  return [process.env.GEMINI_API_KEY, process.env.Gemini_API_Key_2]
    .map((value) => value?.trim() ?? '')
    .filter((value, index, values) => Boolean(value) && values.indexOf(value) === index);
}

function isRejectedGeminiKey(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /API_KEY_INVALID|API key not valid|invalid api key/i.test(message);
}

export async function replyAsBusinessAI(input: {
  messages: BusinessChatMessage[];
  business: { name: string; projectName: string; projectType: string; description: string; goal: string };
  sales: { revenue: number; orders: number; averageOrderValue: number; currency: string; topProducts: Array<{ name: string; revenue: number }> };
}): Promise<string> {
  const apiKeys = configuredGeminiApiKeys();
  if (apiKeys.length === 0) throw new Error('AI_NOT_CONFIGURED');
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
  let response: Awaited<ReturnType<GoogleGenAI['models']['generateContent']>> | undefined;
  let lastKeyError: unknown;
  for (const apiKey of apiKeys) {
    try {
      response = await new GoogleGenAI({ apiKey }).models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: history,
        config: { systemInstruction: prompt, temperature: 0.7, maxOutputTokens: 900 },
      });
      break;
    } catch (error) {
      if (!isRejectedGeminiKey(error)) throw error;
      lastKeyError = error;
    }
  }
  if (!response) throw lastKeyError ?? new Error('AI_NOT_CONFIGURED');
  const answer = response.text?.trim() ?? '';
  if (!answer || answer.length > 7000) throw new Error('AI_INVALID_RESPONSE');
  return answer;
}


/** Minimal authenticated Gemini connectivity check; never returns the API key. */
export async function diagnoseGeminiConnection(): Promise<{ ok: true; model: string }> {
  const apiKeys = configuredGeminiApiKeys();
  if (apiKeys.length === 0) throw new Error('AI_NOT_CONFIGURED');
  let lastKeyError: unknown;
  for (const apiKey of apiKeys) {
    try {
      await new GoogleGenAI({ apiKey }).models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: 'Responde apenas: OK',
        config: { maxOutputTokens: 8, temperature: 0 },
      });
      return { ok: true, model: 'gemini-3.5-flash-lite' };
    } catch (error) {
      if (!isRejectedGeminiKey(error)) throw error;
      lastKeyError = error;
    }
  }
  throw lastKeyError ?? new Error('AI_NOT_CONFIGURED');
}
