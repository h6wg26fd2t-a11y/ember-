export function sanitizeThemeColor(value: unknown, fallback = '#287b59'): string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
}
