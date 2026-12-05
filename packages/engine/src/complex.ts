/** Minimal complex arithmetic for the circuit solver. */
export interface Complex {
  re: number;
  im: number;
}

export const c = (re: number, im = 0): Complex => ({ re, im });
export const add = (a: Complex, b: Complex): Complex => c(a.re + b.re, a.im + b.im);
export const sub = (a: Complex, b: Complex): Complex => c(a.re - b.re, a.im - b.im);
export const mul = (a: Complex, b: Complex): Complex =>
  c(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
export const scale = (a: Complex, k: number): Complex => c(a.re * k, a.im * k);
export function div(a: Complex, b: Complex): Complex {
  const m = b.re * b.re + b.im * b.im;
  return c((a.re * b.re + a.im * b.im) / m, (a.im * b.re - a.re * b.im) / m);
}
export const inv = (a: Complex): Complex => div(c(1), a);
export const abs = (a: Complex): number => Math.hypot(a.re, a.im);
export const arg = (a: Complex): number => Math.atan2(a.im, a.re);
