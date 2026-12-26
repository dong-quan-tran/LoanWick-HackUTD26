// All SDK-specific conversions live here. Encoding is reversible and collision-free.
export const publicId = (raw: string) => {
  if (/^[A-Za-z0-9_-]{1,100}$/.test(raw)) return `db.r.${raw}`;
  const payment = raw.match(/^([A-Za-z0-9_-]{1,100})\/(\d{1,10})$/);
  if (payment) return `db.p.${payment[1]}.${payment[2]}`;
  return `db.b.${btoa(String.fromCharCode(...new TextEncoder().encode(raw))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')}`;
};
export const nativeId = (value: string) => {
  if (value.startsWith('db.r.')) return value.slice(5);
  if (value.startsWith('db.p.')) { const match = value.match(/^db\.p\.([A-Za-z0-9_-]+)\.(\d+)$/); if (match) return `${match[1]}/${match[2]}`; }
  if (!value.startsWith('db.b.')) throw new Error('Choose an application from the live portfolio.');
  return new TextDecoder().decode(Uint8Array.from(atob(value.slice(5).replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0)));
};
