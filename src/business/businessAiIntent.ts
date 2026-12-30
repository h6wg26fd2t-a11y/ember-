/**
 * Detect an explicit, affirmative request to create or edit a website.
 * Merely mentioning a site, asking a question, or saying not to create one
 * must never force the user out of the AI conversation.
 */
export function shouldOpenWebsiteStudio(message: string): boolean {
  const value = message.trim().toLocaleLowerCase('pt-PT');
  if (!value || /\b(não|nao|nunca|sem)\b.{0,35}\b(cries?|criar|faças?|fazer|construas?|construir|geres?|gerar|edites?|editar|abr(?:as?|ir))\b/.test(value)) return false;
  const mentionsWebsite = /\b(website|web site|site|p[aá]gina|loja online)\b/.test(value);
  if (!mentionsWebsite) return false;
  return /\b(quero|preciso|podes|pode|consegues|consegue|ajuda-me a|ajuda a|cria|criar|faz|fazer|constr[oó]i|construir|gera|gerar|desenha|desenhar|edita|editar|abre|abrir|transforma|transformar)\b/.test(value);
}
