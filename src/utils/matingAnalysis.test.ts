import { describe, it, expect } from 'vitest';
import { degerlendirInbreeding, pedigriKalitesiHesapla, suruPedigriOzeti } from './matingAnalysis';
import { spearman, sutBacktest } from './tdiBacktest';

const h = (kupeNo: string, anne?: string, baba?: string, ekstra: any = {}) =>
  ({ id: kupeNo, kupeNo, anneKupeNo: anne, babaKupeNo: baba, durum: 'Aktif', ...ekstra }) as any;

describe('degerlendirInbreeding', () => {
  it('eşikler: <6.25 güvenli, 6.25–12.5 uyarı, ≥12.5 yüksek', () => {
    expect(degerlendirInbreeding(0).seviye).toBe('guvenli');
    expect(degerlendirInbreeding(0.03).seviye).toBe('guvenli');
    expect(degerlendirInbreeding(0.0625).seviye).toBe('uyari'); // kuzenler
    expect(degerlendirInbreeding(0.1).seviye).toBe('uyari');
    expect(degerlendirInbreeding(0.125).seviye).toBe('yuksek'); // yarım kardeş
    expect(degerlendirInbreeding(0.25).seviye).toBe('yuksek');
  });

  it('düşük pedigri kalitesinde uyarı notu eklenir', () => {
    expect(degerlendirInbreeding(0, true).mesaj).toContain('eksik');
    expect(degerlendirInbreeding(0, false).mesaj).not.toContain('eksik');
  });
});

describe('pedigriKalitesiHesapla', () => {
  it('soy bilgisi yoksa tamlık 0, düşük', () => {
    const k = pedigriKalitesiHesapla(h('A'), [h('A')]);
    expect(k.tamlik).toBe(0);
    expect(k.seviye).toBe('dusuk');
  });

  it('tam 3 nesil pedigri → tamlık 1, iyi', () => {
    // 14 ata: M,F; MM,MF,FM,FF; 8 büyük büyükebeveyn
    const hayvanlar: any[] = [];
    const kur = (ad: string, g: number) => {
      if (g === 3) { hayvanlar.push(h(ad)); return; }
      hayvanlar.push(h(ad, `${ad}M`, `${ad}F`));
      kur(`${ad}M`, g + 1); kur(`${ad}F`, g + 1);
    };
    kur('X', 0);
    const x = hayvanlar.find(a => a.kupeNo === 'X');
    const k = pedigriKalitesiHesapla(x, hayvanlar);
    expect(k.nesilTamamlik).toEqual([1, 1, 1]);
    expect(k.seviye).toBe('iyi');
  });

  it('yalnızca anne-baba biliniyorsa nesil1 = 1, diğerleri 0; kayıtsız referans sayılır', () => {
    const hayvanlar = [h('C', 'M', 'F'), h('M', 'GM'), h('F')];
    const k = pedigriKalitesiHesapla(hayvanlar[0], hayvanlar);
    expect(k.nesilTamamlik[0]).toBe(1);
    expect(k.nesilTamamlik[1]).toBe(0);
    expect(k.kayitsizReferans).toBe(1); // GM kayıtlı değil
  });

  it('döngüsel pedigri sonsuz döngüye girmez', () => {
    const hayvanlar = [h('A', 'B'), h('B', 'A')];
    expect(() => pedigriKalitesiHesapla(hayvanlar[0], hayvanlar)).not.toThrow();
  });

  it('sürü özeti', () => {
    const hayvanlar = [h('C', 'M', 'F'), h('M'), h('F'), h('Z')];
    const o = suruPedigriOzeti(hayvanlar);
    expect(o.hayvanSayisi).toBe(4);
    expect(o.ikiEbeveynOrani).toBeCloseTo(0.25, 8);
    expect(suruPedigriOzeti([]).hayvanSayisi).toBe(0);
  });
});

describe('spearman', () => {
  it('mükemmel pozitif/negatif ve bağlar', () => {
    expect(spearman([1, 2, 3, 4], [10, 20, 30, 40])).toBeCloseTo(1, 8);
    expect(spearman([1, 2, 3, 4], [4, 3, 2, 1])).toBeCloseTo(-1, 8);
    expect(spearman([1, 2, 2, 4], [1, 2, 2, 4])).toBeCloseTo(1, 8);
  });
  it('n<3 veya sabit dizi → null', () => {
    expect(spearman([1, 2], [1, 2])).toBeNull();
    expect(spearman([1, 1, 1], [1, 2, 3])).toBeNull();
  });
});

describe('sutBacktest', () => {
  const gunStr = (n: number) => new Date(Date.UTC(2025, 0, 1) + n * 86400000).toISOString().split('T')[0];

  it('veri yoksa yetersiz', () => {
    expect(sutBacktest([], [], [], 'Süt').seviye).toBe('yetersiz');
  });

  it('tutarlı verim farkı olan sürüde yüksek pozitif korelasyon', () => {
    const inekler = Array.from({ length: 14 }, (_, i) =>
      ({ id: `i${i}`, kupeNo: `I${i}`, tur: 'İnek', irk: 'Holstein', cinsiyet: 'Dişi', durum: 'Aktif' })) as any[];
    const sut: any[] = [];
    inekler.forEach((c, i) => {
      for (let g = 0; g < 40; g++) {
        // ineğe özgü sabit seviye (15 + i) + küçük gürültü
        sut.push({ id: `${c.id}-${g}`, hayvanId: c.id, tarih: gunStr(g * 3), litre: 15 + i + ((g * 7 + i) % 3) * 0.1 });
      }
    });
    const r = sutBacktest(inekler, sut, [], 'Süt');
    expect(r.seviye).not.toBe('yetersiz');
    expect(r.n).toBe(14);
    expect(r.rho!).toBeGreaterThan(0.9);
    expect(r.seviye).toBe('guclu');
  });
});
