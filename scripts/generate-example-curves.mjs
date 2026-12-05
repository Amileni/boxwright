// Generates synthetic example files (FRD, ZMA) for a fictitious 6.5" woofer
// from a lumped-parameter model. Output dir passed as argv[2].
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const out = process.argv[2];
const rho = 1.204,
  c = 343.2;
const d = { Re: 5.6, Le: 0.35e-3, Bl: 6.2, Mms: 0.014, Cms: 1.1e-3, Rms: 0.9, Sd: 0.0132 };

const ws = 2 * Math.PI;
const Fs = 1 / (ws * Math.sqrt(d.Mms * d.Cms));
const Qms = (ws * Fs * d.Mms) / d.Rms;
const Qes = (ws * Fs * d.Mms * d.Re) / d.Bl ** 2;
const Qts = 1 / (1 / Qes + 1 / Qms);
const Vas = rho * c * c * d.Sd ** 2 * d.Cms;

// complex helpers
const C = (re, im = 0) => ({ re, im });
const add = (a, b) => C(a.re + b.re, a.im + b.im);
const mul = (a, b) => C(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
const div = (a, b) => {
  const m = b.re ** 2 + b.im ** 2;
  return C((a.re * b.re + a.im * b.im) / m, (a.im * b.re - a.re * b.im) / m);
};
const abs = (a) => Math.hypot(a.re, a.im);
const arg = (a) => (Math.atan2(a.im, a.re) * 180) / Math.PI;

const freqs = [];
for (let i = 0; i <= 240; i++) freqs.push(10 * Math.pow(2000, i / 240)); // 10 Hz .. 20 kHz

let frd =
  '* Boxwright synthetic example - NOT a real driver\n* Fictitious 6.5in woofer, infinite baffle, 2.83 V / 1 m, on-axis\n* Freq(Hz)  SPL(dB)  Phase(deg)\n';
let zma =
  '* Boxwright synthetic example - NOT a real driver\n* Fictitious 6.5in woofer, free air\n* Freq(Hz)  Z(ohm)  Phase(deg)\n';

for (const f of freqs) {
  const w = ws * f;
  const Zm = C(d.Rms, w * d.Mms - 1 / (w * d.Cms)); // mechanical impedance
  const Zmot = div(C(d.Bl ** 2), Zm); // motional impedance (electrical side)
  const Ze = add(C(d.Re, w * d.Le), Zmot);
  zma += `${f.toFixed(2)}\t${abs(Ze).toFixed(3)}\t${arg(Ze).toFixed(2)}\n`;

  // cone velocity for 2.83 V: v = Bl*i / Zm, i = V / (Re + jwLe) with back-EMF folded in Ze
  const i = div(C(2.83), Ze);
  const v = div(mul(C(d.Bl), i), Zm);
  // half-space far-field pressure at 1 m: p = j*w*rho*Sd*v / (2*pi*r)
  const p = mul(C(0, (w * rho * d.Sd) / (2 * Math.PI)), v);
  const spl = 20 * Math.log10(abs(p) / 20e-6);
  frd += `${f.toFixed(2)}\t${spl.toFixed(2)}\t${arg(p).toFixed(2)}\n`;
}

writeFileSync(join(out, 'synthetic-w165.frd'), frd);
writeFileSync(join(out, 'synthetic-w165.zma'), zma);
console.log(
  JSON.stringify({
    Fs: +Fs.toFixed(2),
    Qms: +Qms.toFixed(3),
    Qes: +Qes.toFixed(3),
    Qts: +Qts.toFixed(3),
    VasL: +(Vas * 1000).toFixed(2),
  }),
);
