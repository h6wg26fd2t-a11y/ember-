import { GoogleGenAI } from '@google/genai';

export type BusinessAdBrief = {
  businessName: string;
  product: string;
  audience: string;
  offer: string;
  goal: 'sales' | 'traffic' | 'awareness';
  platform: string;
  tone: string;
};

export type BusinessAdCopy = {
  headline: string;
  body: string;
  cta: string;
  hashtags: string[];
  creativeDirection: string;
};

const clean = (value: unknown, max: number) => typeof value === 'string' ? value.trim().slice(0, max) : '';

export async function generateBusinessAdCopy(brief: BusinessAdBrief): Promise<BusinessAdCopy> {
  const apiKeys = [process.env.GEMINI_API_KEY, process.env.Gemini_API_Key_2]
    .map((value) => value?.trim() ?? '')
    .filter((value, index, values) => Boolean(value) && values.indexOf(value) === index);
  if (!apiKeys.length) throw new Error('AI_NOT_CONFIGURED');

  const prompt = [
    'És o estratega de marketing da EMBER para pequenos negócios e lojas online.',
    'Cria uma proposta de anúncio curta, convincente e natural em português europeu.',
    'Responde apenas com JSON válido: headline, body, cta, hashtags (array até 8 strings) e creativeDirection.',
    'Não inventes preços, descontos, stock, características, certificações, resultados, garantias, testemunhos ou urgência.',
    'Se a oferta estiver vazia, não inventes nenhuma promoção. Evita frases genéricas como "descobre a diferença".',
    'Adapta o comprimento e a chamada à ação à plataforma e ao objetivo. Não uses mais de 2 emojis e não uses hashtags irrelevantes.',
    'Headline: máximo 70 caracteres; body: máximo 280; cta: máximo 24; creativeDirection: máximo 200.',
    'Briefing fornecido pelo proprietário:',
    JSON.stringify({
      businessName: clean(brief.businessName, 80),
      product: clean(brief.product, 140),
      audience: clean(brief.audience, 180),
      offer: clean(brief.offer, 180),
      goal: brief.goal,
      platform: clean(brief.platform, 80),
      tone: clean(brief.tone, 80),
    }),
  ].join('\n');

  let response: Awaited<ReturnType<GoogleGenAI['models']['generateContent']>> | undefined;
  let lastKeyError: unknown;
  for (const apiKey of apiKeys) {
    const ai = new GoogleGenAI({ apiKey });
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        response = await ai.models.generateContent({ model: 'gemini-3.5-flash-lite', contents: prompt });
        break;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const item = error && typeof error === 'object' ? error as { status?: unknown; statusCode?: unknown; code?: unknown } : {};
        const status = Number(item.status ?? item.statusCode ?? item.code ?? 0);
        if (/API_KEY_INVALID|API key not valid|invalid api key/i.test(message)) { lastKeyError = error; break; }
        if ([429, 500, 502, 503, 504].includes(status) || /UNAVAILABLE|high demand|temporarily unavailable|RESOURCE_EXHAUSTED/i.test(message)) {
          if (attempt < 2) { await new Promise((resolve) => setTimeout(resolve, 800 * (attempt + 1))); continue; }
        }
        throw error;
      }
    }
    if (response) break;
  }
  if (!response) throw lastKeyError ?? new Error('AI_NOT_CONFIGURED');

  const raw = response.text?.trim() ?? '';
  const json = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  let parsed: Record<string, unknown>;
  try { parsed = JSON.parse(json) as Record<string, unknown>; }
  catch { throw new Error('AI_INVALID_RESPONSE'); }

  const result: BusinessAdCopy = {
    headline: clean(parsed.headline, 70),
    body: clean(parsed.body, 280),
    cta: clean(parsed.cta, 24),
    hashtags: Array.isArray(parsed.hashtags)
      ? parsed.hashtags.slice(0, 8).map((tag) => clean(tag, 32)).filter((tag) => /^#[\p{L}\p{N}_]+$/u.test(tag))
      : [],
    creativeDirection: clean(parsed.creativeDirection, 200),
  };
  if (!result.headline || !result.body || !result.cta || !result.creativeDirection) throw new Error('AI_INVALID_RESPONSE');
  return result;
}
