export function normalizePhone(raw: string): string {
  return raw.replace(/\D/g, '');
}

export function personKey(brand: string, phone: string): string {
  const brandNorm = brand.trim().toLowerCase().replace(/\s+/g, ' ');
  return `${brandNorm}:${normalizePhone(phone)}`;
}
