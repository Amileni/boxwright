import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { findDriver } from './boxwright.ts';
import {
  allowed,
  compareSpecs,
  matchProduct,
  parseProductPage,
  parseRobots,
  slug,
  unzip,
} from './retailer.ts';

const ROBOTS = `User-agent: *
Crawl-delay: 2
Disallow: /cart/
Disallow: *?*filter=*
Disallow: /*/*json$
Disallow: */search/*
Sitemap: https://www.soundimports.eu/sitemap.xml`;

const PAGE = `<script type="application/ld+json">[{"@type":"BreadcrumbList"},{"@context":"http://schema.org","@type":"Product",
"name":"Dayton Audio PC83-4 3&quot; Full-Range","brand":{"@type":"Brand","name":"Dayton Audio"},"gtin13":"0848791004001","sku":"PC83-4",
"review":[{"reviewBody":"Good.<br />
Very"}],"offers":{"@type":"Offer","price":"15.65","priceCurrency":"EUR","availability":"https://schema.org/InStock","inventoryLevel":"10"}}]</script>
<span class="hurry"> 10+  In stock</span><div class="stock hurry">10+ expected on 24-12-2026</div>
<a target="_blank" class="open-media" href=" https://docs.soundimports.eu/pdf_PC83-4.pdf">Data sheet</a>
<a target="_blank" class="open-media" href=" https://docs.soundimports.eu/pc83-4%20Measurement%20File.zip">Measurement Files</a>
<dl><div><dt>Article number
   <dd>PC83-4</dd></div><div><dt>Impedance (Z) </dt><dd>4 Ω</dd></div><div><dt>Resonant Frequency (Fs) </dt><dd>80 Hz</dd></div>
<div><dt>Voice Coil Inductance (Le) </dt><dd>0.38 mH</dd></div><div><dt>Surface Area of Cone (Sd) </dt><dd>30.2 cm²</dd></div>
<div><dt>Total Q (Qts) </dt><dd>0.54</dd></div><div><dt>Surround Material </dt><dd>Rubber</dd></div></dl>`;

/** A one-file zip made by hand (deflated). */
function zipOf(name: string, text: string): Buffer {
  const data = deflateRawSync(Buffer.from(text));
  const n = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt16LE(n.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt16LE(n.length, 28);
  central.writeUInt32LE(0, 42);
  const cdStart = 30 + n.length + data.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + n.length, 12);
  end.writeUInt32LE(cdStart, 16);
  return Buffer.concat([local, n, data, central, n, end]);
}

describe('Soundimports connector', () => {
  it('follows robots.txt rules and crawl delay', () => {
    const r = parseRobots(ROBOTS);
    expect(r.delay).toBe(2);
    expect(allowed(r, '/en/dayton-audio-pc83-4.html')).toBe(true);
    expect(allowed(r, '/cart/add/1/')).toBe(false);
    expect(allowed(r, '/en/woofers/?filter=x')).toBe(false);
    expect(allowed(r, '/en/search/pc83')).toBe(false);
    expect(allowed(r, '/en/x.html?format=json')).toBe(false);
  });

  it('finds the product page of a model in the sitemap', () => {
    expect(slug('XO2W-2.5K')).toBe('xo2w-25k');
    const urls = [
      'https://www.soundimports.eu/en/xo2w-25k.html',
      'https://www.soundimports.eu/en/dayton-audio-xo2w-25k.html',
      'https://www.soundimports.eu/en/dayton-audio-xo2w-25k-pair.html',
      'https://www.soundimports.eu/en/dayton-audio-xo2w-2k.html',
    ];
    expect(matchProduct(urls, 'Dayton Audio', 'XO2W-2.5K')[0]).toBe(urls[1]);
  });

  it('reads price, stock, specifications and documents', () => {
    const p = parseProductPage(PAGE, 'https://www.soundimports.eu/en/dayton-audio-pc83-4.html');
    expect(p.price).toEqual({ value: 15.65, currency: 'EUR', vat: 'included' });
    expect(p.inStock).toBe(true);
    expect(p.stock).toBe('10+ In stock');
    expect(p.restock).toBe('10+ expected on 24-12-2026');
    expect(p.specs['Resonant Frequency (Fs)']).toBe('80 Hz');
    expect(p.specs['Article number']).toBe('PC83-4');
    expect(p.documents.measurements).toContain('Measurement%20File.zip');
    const rows = compareSpecs(p.specs, findDriver('PC83-4')!);
    const by = Object.fromEntries(rows.map((r) => [r.field, r]));
    expect(by.le!.retailer).toBeCloseTo(0.00038);
    expect(by.sd!.retailer).toBeCloseTo(0.00302);
    expect(Math.abs(by.fs!.differencePct!)).toBeLessThan(1);
  });

  it('unzips deflated entries', () => {
    const [f] = unzip(zipOf('FRD/X@0.frd', '20 80 0\n'));
    expect(f!.name).toBe('FRD/X@0.frd');
    expect(f!.data.toString()).toBe('20 80 0\n');
  });
});
