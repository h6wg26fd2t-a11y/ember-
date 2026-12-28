import { GoogleGenAI } from '@google/genai';

export type WebsiteBrief = {
  brand: string;
  category: string;
  audience: string;
  offer: string;
  currentHeadline?: string;
  currentDescription?: string;
};

export type WebsiteCopy = {
  headline: string;
  description: string;
  cta: string;
  aboutHeadline: string;
  aboutDescription: string;
  productSectionHeadline: string;
};

function clean(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

export async function generateWebsiteCopy(brief: WebsiteBrief): Promise<WebsiteCopy> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new Error('AI_NOT_CONFIGURED');

  const ai = new GoogleGenAI({ apiKey });
  const prompt = [
    'Cria copy original, clara e premium para o website de um pequeno negócio.',
    'Responde apenas com um objeto JSON válido, sem markdown, com as chaves: headline, description, cta, aboutHeadline, aboutDescription, productSectionHeadline.',
    'Escreve em português europeu. Evita promessas não verificadas, superlativos vazios, factos inventados, preços, testemunhos ou garantias.',
    'Headline: máximo 90 caracteres; description: máximo 280; cta: máximo 28; aboutHeadline: máximo 70; aboutDescription: máximo 240; productSectionHeadline: máximo 60.',
    'Brief do negócio:',
    JSON.stringify({
      brand: clean(brief.brand, 50),
      category: clean(brief.category, 70),
      audience: clean(brief.audience, 160),
      offer: clean(brief.offer, 180),
      currentHeadline: clean(brief.currentHeadline, 100),
      currentDescription: clean(brief.currentDescription, 350),
    }),
  ].join('\n');

  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    contents: prompt,
  });
  const raw = response.text?.trim() ?? '';
  const json = raw.replace(/^\`\`\`(?:json)?\s*/i, '').replace(/\s*\`\`\`$/, '');
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(json) as Record<string, unknown>;
  } catch {
    throw new Error('AI_INVALID_RESPONSE');
  }
  const result: WebsiteCopy = {
    headline: clean(parsed.headline, 90),
    description: clean(parsed.description, 280),
    cta: clean(parsed.cta, 28),
    aboutHeadline: clean(parsed.aboutHeadline, 70),
    aboutDescription: clean(parsed.aboutDescription, 240),
    productSectionHeadline: clean(parsed.productSectionHeadline, 60),
  };
  if (Object.values(result).some((value) => !value)) throw new Error('AI_INVALID_RESPONSE');
  return result;
}
