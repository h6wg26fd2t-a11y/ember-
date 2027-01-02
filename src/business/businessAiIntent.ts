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
  const action = '(?:cria(?:r)?|faz(?:er)?|constr(?:ói|uir)|gera(?:r)?|desenha(?:r)?|edita(?:r)?|abre(?:r)?|transforma(?:r)?)';
  const explicitAction = new RegExp('\\b' + action + '\\b.{0,45}\\b' + target + '\\b');
  const directNeed = new RegExp('\\b(?:quero|preciso de|necessito de)\\s+(?:(?:um|uma|o|a)\\s+)?' + target + '\\b');
  const request = new RegExp('\\b(?:podes|pode|consegues|consegue|ajuda-me a|ajuda a)\\s+' + action + '\\b.{0,45}\\b' + target + '\\b');

  return explicitAction.test(value) || directNeed.test(value) || request.test(value);
}


/** Route only explicit navigation commands; ordinary questions stay in the AI conversation. */
export function getExplicitWorkspaceNavigation(message: string): string | null {
  const value = message.trim().toLocaleLowerCase('pt-PT');
  if (!value) return null;
  const command = /\\b(?:abre|abrir|mostra|mostrar|vai para|leva-me a|leva me a|navega para|quero ver|quero abrir)\\b/;
  if (!command.test(value)) return null;
  if (/\\b(encomendas|pedidos|orders)\\b/.test(value)) return 'Orders';
  if (/\\b(analytics|an[aá]lise|an[aá]lises|relat[oó]rios|resultados)\\b/.test(value)) return 'Analytics';
  if (/\\b(produtos|cat[aá]logo|com[eé]rcio|commerce|loja)\\b/.test(value)) return 'Commerce';
  if (/\\b(an[uú]ncios|publicidade|ads)\\b/.test(value)) return 'Ads Studio';
  if (/\\b(automa[cç][oõ]es|automa[cç][aã]o)\\b/.test(value)) return 'Automations';
  if (/\\b(defini[cç][oõ]es|configura[cç][oõ]es)\\b/.test(value)) return 'Settings';
  if (/\\b(planos|premium|subscri[cç][aã]o)\\b/.test(value)) return 'Plans';
  return null;
}
