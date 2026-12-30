/**
 * Detect an explicit, affirmative request to create or edit a website.
 * Merely mentioning a site, asking a question, or saying not to create one
 * must never force the user out of the AI conversation.
 */
export function shouldOpenWebsiteStudio(message: string): boolean {
  const value = message.trim().toLocaleLowerCase('pt-PT');
  if (!value) return false;

  const negativeIntent = /\b(não|nao|nunca|sem)\b.{0,45}\b(criar|fazer|construir|gerar|desenhar|editar|abrir)\b/;
  if (negativeIntent.test(value)) return false;

  const target = '(?:website|web\\s+site|site|p[aá]gina|loja\\s+online)';
  const action = '(?:cria(?:r)?|faz(?:er)?|constr[oó]i(?:r)?|gera(?:r)?|desenha(?:r)?|edita(?:r)?|abre(?:r)?|transforma(?:r)?)';
  const explicitAction = new RegExp('\\b' + action + '\\b.{0,45}\\b' + target + '\\b');
  const directNeed = new RegExp('\\b(?:quero|preciso de|necessito de)\\s+(?:(?:um|uma|o|a)\\s+)?' + target + '\\b');
  const request = new RegExp('\\b(?:podes|pode|consegues|consegue|ajuda-me a|ajuda a)\\s+' + action + '\\b.{0,45}\\b' + target + '\\b');

  return explicitAction.test(value) || directNeed.test(value) || request.test(value);
}
