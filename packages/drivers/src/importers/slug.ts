/** Lowercase, ASCII, dash-separated identifier part. */
export function slug(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9._]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function driverId(brand: string, model: string): string {
  return `${slug(brand) || 'unknown'}/${slug(model) || 'unnamed'}`;
}
