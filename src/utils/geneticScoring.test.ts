import { describe, it, expect } from 'vitest';
import {
  calculateInbreedingCoeff, correctForSeason, correctForLactation,
  calculateReliability, applyHeritability,
  shrinkWeight, sireShrinkWeight, suruIstatistik, clampZ, calculateOverallTDI, calculateHealthTDI,
  calculateGrowthTDI, calculateOverallReliability, calculateSireReliability,
  correctForDIM, hesaplaSutDegeri, dogumZamanlari, calculateMilkTDI, calculateFertilityTDI,
  calcHerdMilkAvg, dogumIndeksiOlustur, dogumKolayligiGrupStat, calculateCalvingTDI, skorDokumu,
} from './geneticScoring';
import { normalizeAgirlik, cozAgirlik, SABLONLAR } from './tdiWeights';
import type { Hayvan } from '../types';

const h = (kupeNo: string, baba?: string, anne?: string): Hayvan =>
  ({ id: kupeNo, kupeNo, babaKupeNo: baba, anneKupeNo: anne } as unknown as Hayvan);

describe('calculateInbreedingCoeff (Wright)', () => {
  it('akraba olmayan: F = 0', () => {
    const herd = [h('S'), h('D')];
    expect(calculateInbreedingCoeff('S', 'D', herd)).toBe(0);
  });

  it('baba x kız: F = 0.25', () => {
    const herd = [h('S'), h('M'), h('D', 'S', 'M')];
    expect(calculateInbreedingCoeff('S', 'D', herd)).toBeCloseTo(0.25, 5);
  });

  it('tam kardeş: F = 0.25', () => {
    const herd = [h('B'), h('A'), h('S', 'B', 'A'), h('D', 'B', 'A')];
    expect(calculateInbreedingCoeff('S', 'D', herd)).toBeCloseTo(0.25, 5);
  });

  it('yarım kardeş (ortak baba): F = 0.125', () => {
    const herd = [h('B'), h('A1'), h('A2'), h('S', 'B', 'A1'), h('D', 'B', 'A2')];
    expect(calculateInbreedingCoeff('S', 'D', herd)).toBeCloseTo(0.125, 5);
  });

  it('amca-yeğen (ortak büyükbaba, yarım): F = 0.0625', () => {
    // GP babası; S = GP'nin oğlu; D = GP'nin oğlunun kızı (yarım kardeşin kızı)
    const herd = [h('GP'), h('X'), h('Y'), h('Z'),
      h('S', 'GP', 'X'), h('P', 'GP', 'Y'), h('D', 'P', 'Z')];
    expect(calculateInbreedingCoeff('S', 'D', herd)).toBeCloseTo(0.0625, 5);
  });

  it('ata inbreed ise (1+Fa) düzeltmesi uygulanır', () => {
    // C = tam kardeş çiftleşmesinin yavrusu (Fc=0.25). C x C'nin yarım kardeşi değil;
    // basit kontrol: C ve onun babası B'nin yavrusu (baba x kız): F = 0.5*(1+Fb)=0.5
    const herd = [h('B'), h('A'), h('C', 'B', 'A'),
      h('E', 'B', 'A'), h('K', 'E', 'C')]; // K: tam kardeşler E x C'nin yavrusu
    expect(calculateInbreedingCoeff('E', 'C', herd)).toBeCloseTo(0.25, 5);
    // B x K (K, B'nin torunu ve inbreed): kin = 0.5*(kin(B,E)+kin(B,C)) = 0.25
    expect(calculateInbreedingCoeff('B', 'K', herd)).toBeCloseTo(0.25, 5);
  });

  it('eksik id / döngü: çökmeden 0 döner', () => {
    expect(calculateInbreedingCoeff(null, 'D', [])).toBe(0);
    const loop = [h('A', 'B'), h('B', 'A')];
    expect(() => calculateInbreedingCoeff('A', 'B', loop)).not.toThrow();
  });
});

describe('düzeltme ve istatistik yardımcıları', () => {
  it('yaz ayında süt yukarı düzeltilir, nisan referans', () => {
    expect(correctForSeason(10, '2025-07-15')).toBeGreaterThan(10);
    expect(correctForSeason(10, '2025-04-15')).toBeCloseTo(10, 5);
  });

  it('laktasyon: 4. referans, 1. yukarı, bilinmiyorsa değişmez', () => {
    expect(correctForLactation(20, 4)).toBe(20);
    expect(correctForLactation(20, 1)).toBeGreaterThan(20);
    expect(correctForLactation(20, 1, false)).toBe(20);
  });

  it('güvenilirlik: 0 veri → 0, veri arttıkça artar, %99 sınırı', () => {
    expect(calculateReliability(0, 0.3)).toBe(0);
    expect(calculateReliability(10, 0.3)).toBeGreaterThan(calculateReliability(2, 0.3));
    expect(calculateReliability(100000, 0.3)).toBeLessThanOrEqual(99);
  });

  it('h² çarpımı', () => {
    expect(applyHeritability(10, 0.3)).toBeCloseTo(3, 5);
  });
});

describe('Faz 2: küçülme, güvenilirlik, eksik veri', () => {
  const sk = (normalizedSkor: number, veriSayisi: number, guvenilirlik = 50) => ({
    hamDeger: 0, cevreselDuzeltme: 0, duzeltilmisDeger: 0, h2Katsayisi: 0.3,
    genetikTahmin: 0, normalizedSkor, guvenilirlik, veriSayisi,
  });

  it('shrinkWeight: n=1 → t, n artınca 1e yaklaşır, n=0 → 0', () => {
    expect(shrinkWeight(0, 0.5)).toBe(0);
    expect(shrinkWeight(1, 0.5)).toBeCloseTo(0.5, 5);
    expect(shrinkWeight(50, 0.5)).toBeGreaterThan(0.95);
    expect(shrinkWeight(5, 0.5)).toBeGreaterThan(shrinkWeight(2, 0.5));
  });

  it('boğa ağırlığı kız sayısıyla artar: n/(n+k)', () => {
    // h²=0.3 → k=(4-0.3)/0.3=12.33
    expect(sireShrinkWeight(0, 0.3)).toBe(0);
    expect(sireShrinkWeight(10, 0.3)).toBeCloseTo(10 / (10 + 12.3333), 3);
    expect(calculateSireReliability(100, 0.3)).toBeGreaterThan(calculateSireReliability(10, 0.3));
  });

  it('güvenilirlik: tekrarlanabilirlik arttıkça düşer', () => {
    expect(calculateReliability(5, 0.3, 0.6)).toBeLessThan(calculateReliability(5, 0.3, 0.3));
  });

  it('suruIstatistik: küçük grupta medyan/MAD, uç değere dayanıklı', () => {
    const { ort } = suruIstatistik([10, 11, 12, 13, 200]);
    expect(ort).toBe(12); // ortalama 49 olurdu
    const big = suruIstatistik(Array.from({ length: 20 }, (_, i) => i));
    expect(big.ort).toBeCloseTo(9.5, 5);
  });

  it('clampZ ±3', () => {
    expect(clampZ(10)).toBe(3);
    expect(clampZ(-10)).toBe(-3);
    expect(clampZ(1.2)).toBe(1.2);
  });

  it('genel TDİ: verisi olmayan özellik 50 olarak katılmaz, ağırlık yeniden dağıtılır', () => {
    // Sadece süt verisi var (80); diğerleri veri yok (50, veriSayisi 0)
    const o = calculateOverallTDI(sk(80, 5), sk(50, 0), sk(50, 0), sk(50, 0), 'Süt');
    expect(o).toBeCloseTo(80, 5);
    const hepsiYok = calculateOverallTDI(sk(50, 0), sk(50, 0), sk(50, 0), sk(50, 0), 'Süt');
    expect(hepsiYok).toBe(50);
  });

  it('genel güvenilirlik katılan özelliklerin ağırlıklı ortalaması', () => {
    const g = calculateOverallReliability(sk(60, 3, 40), sk(50, 0, 0), sk(50, 0, 0), sk(50, 0, 0), 'Süt');
    expect(g).toBeCloseTo(40, 5);
    expect(calculateOverallReliability(sk(50, 0), sk(50, 0), sk(50, 0), sk(50, 0), 'Süt')).toBe(0);
  });

  it('sağlık kaydı yoksa veri yok sayılır (sağlıklı varsayılmaz)', () => {
    const hayvan = { id: 'a', kupeNo: 'a' } as unknown as Hayvan;
    const r = calculateHealthTDI(hayvan, [], 90, 5);
    expect(r.veriSayisi).toBe(0);
    expect(r.normalizedSkor).toBe(50);
  });

  it('tek tartım + doğum tarihi yok → büyüme verisi yok', () => {
    const hayvan = { id: 'a', kupeNo: 'a', irk: 'Holstein' } as unknown as Hayvan;
    const r = calculateGrowthTDI(hayvan, [{ id: '1', hayvanId: 'a', tarih: '2025-01-01', kg: 100 } as any], 800, 100);
    expect(r.veriSayisi).toBe(0);
  });

  it('az veri uç puanı küçültür: aynı sapma, 1 tartım < 6 tartım', () => {
    const hayvan = { id: 'a', kupeNo: 'a', irk: 'Holstein', dogumTarihi: '2024-01-01' } as unknown as Hayvan;
    const tek = calculateGrowthTDI(hayvan, [{ id: '1', hayvanId: 'a', tarih: '2025-01-01', kg: 400 } as any], 800, 100);
    const cok = calculateGrowthTDI(hayvan, Array.from({ length: 6 }, (_, i) => ({
      id: String(i), hayvanId: 'a', tarih: `2025-0${i + 1}-01`, kg: 100 + i * 60,
    })) as any, 800, 100);
    expect(Math.abs(tek.normalizedSkor - 50)).toBeLessThan(Math.abs(cok.normalizedSkor - 50) + 0.0001);
    expect(tek.guvenilirlik).toBeLessThan(cok.guvenilirlik);
  });
});
describe('Faz 3: ölçüm kalitesi', () => {
  const day = (n: number) => new Date(Date.UTC(2025, 0, 1) + n * 86400000).toISOString().split('T')[0];
  const sut = (hayvanId: string, gun: number, litre: number) =>
    ({ id: `${hayvanId}${gun}`, hayvanId, tarih: day(gun), litre }) as any;
  const ureme = (hayvanId: string, gun: number, tur: string, durum?: string) =>
    ({ id: `${hayvanId}${tur}${gun}`, hayvanId, tarih: day(gun), tur, durum }) as any;

  it('DIM düzeltmesi: erken laktasyon (düşük beklenen) yukarı, pikte ~aşağı/eşit', () => {
    expect(correctForDIM(20, 10)).toBeGreaterThan(correctForDIM(20, 70));
    // geç laktasyonda ölçüm yukarı düzeltilir
    expect(correctForDIM(20, 280)).toBeGreaterThan(20);
  });

  it('süt değeri: <3 ölçüm günü → null', () => {
    expect(hesaplaSutDegeri([sut('a', 100, 20), sut('a', 101, 20)], [])).toBeNull();
  });

  it('süt değeri: kolostrum (DIM<5) ölçümleri atlanır', () => {
    const dogum = [new Date(day(0)).getTime()];
    const r = hesaplaSutDegeri([sut('a', 2, 5), sut('a', 60, 25), sut('a', 61, 25), sut('a', 62, 25)], dogum);
    expect(r!.gunSayisi).toBe(3);
  });

  it('aynı ham verim: geç laktasyon DIM düzeltmesiyle erkenden daha yüksek değerlenir', () => {
    const dogum = [new Date(day(0)).getTime()];
    const gec = hesaplaSutDegeri([200, 201, 202].map(g => sut('a', g, 20)), dogum)!;
    const pik = hesaplaSutDegeri([70, 71, 72].map(g => sut('a', g, 20)), dogum)!;
    expect(gec.deger).toBeGreaterThan(pik.deger);
  });

  it('doğum yoksa yalnız mevsim düzeltmesi; laktasyon sayısı 0', () => {
    const r = hesaplaSutDegeri([10, 11, 12].map(g => sut('a', g, 20)), [])!;
    expect(r.laktasyonSayisi).toBe(0);
  });

  it('dogumZamanlari sıralı ve hayvana göre filtrelenir', () => {
    const z = dogumZamanlari([ureme('a', 300, 'Doğum'), ureme('a', 10, 'Doğum'), ureme('b', 5, 'Doğum')], 'a');
    expect(z.length).toBe(2);
    expect(z[0]).toBeLessThan(z[1]);
  });

  it('boğa süt skoru: <3 yeterli kız → veri yok', () => {
    const boga = { id: 'b', kupeNo: 'B', tur: 'Boğa', irk: 'Holstein' } as any;
    const kizlar = ['k1', 'k2'].map(id => ({ id, kupeNo: id, babaKupeNo: 'B', cinsiyet: 'Dişi', tur: 'İnek' })) as any;
    const kayit = kizlar.flatMap((k: any) => [10, 11, 12].map(g => sut(k.id, g, 20)));
    const r = calculateMilkTDI(boga, kayit, 20, 3, kizlar, []);
    expect(r.veriSayisi).toBe(0);
  });

  it('fertilite: sonucu olmayan tohumlama paydadan çıkar; pencere dışı gebelik başarı sayılmaz', () => {
    const inek = { id: 'a', kupeNo: 'a', tur: 'İnek' } as any;
    // 1. tohumlama → 30 gün sonra Gebe (başarılı); 2. tohumlama sonucu yok (değerlendirilmez)
    const r1 = calculateFertilityTDI(inek, [
      ureme('a', 0, 'Tohumlama/Aşım'), ureme('a', 30, 'Gebelik Kontrolü', 'Gebe'),
      ureme('a', 400, 'Tohumlama/Aşım'),
    ], 0.5, 0.2, []);
    expect(r1.veriSayisi).toBe(1);
    expect(r1.hamDeger).toBe(1);
    // Gebe kontrolü 200 gün sonra → pencere dışı: başarısız
    const r2 = calculateFertilityTDI(inek, [
      ureme('a', 0, 'Tohumlama/Aşım'), ureme('a', 200, 'Gebelik Kontrolü', 'Gebe'),
    ], 0.5, 0.2, []);
    expect(r2.hamDeger).toBe(0);
  });

  it('boğa fertilite: <5 kız → veri yok', () => {
    const boga = { id: 'b', kupeNo: 'B', tur: 'Boğa' } as any;
    const kizlar = ['k1', 'k2', 'k3'].map(id => ({ id, kupeNo: id, babaKupeNo: 'B', cinsiyet: 'Dişi' })) as any;
    const kayit = kizlar.flatMap((k: any) => [ureme(k.id, 0, 'Tohumlama/Aşım'), ureme(k.id, 30, 'Gebelik Kontrolü', 'Gebe')]);
    expect(calculateFertilityTDI(boga, kayit, 0.5, 0.2, kizlar).veriSayisi).toBe(0);
  });

  it('sürü süt ortalaması bireysel ile aynı düzeltmeleri kullanır', () => {
    const kayit = [10, 11, 12].map(g => sut('a', g, 20));
    const avg = calcHerdMilkAvg(kayit, []);
    const ind = hesaplaSutDegeri(kayit, [])!;
    expect(avg).toBeCloseTo(ind.deger, 8);
  });
});
describe('Faz 4: ağırlıklar, doğum kolaylığı, döküm', () => {
  const sk = (normalizedSkor: number, veriSayisi: number, guvenilirlik = 50) => ({
    hamDeger: 1, cevreselDuzeltme: 0, duzeltilmisDeger: 1, h2Katsayisi: 0.3,
    genetikTahmin: 0, normalizedSkor, guvenilirlik, veriSayisi,
  });

  it('şablon ağırlıkları 1e normalize edilir; hepsi 0 ise null', () => {
    Object.values(SABLONLAR).forEach(a => {
      const n = normalizeAgirlik(a)!;
      expect(n.sut + n.buyume + n.saglik + n.ureme + n.dogum).toBeCloseTo(1, 8);
    });
    expect(normalizeAgirlik({ sut: 0, buyume: 0, saglik: 0, ureme: 0, dogum: 0 })).toBeNull();
    const n = normalizeAgirlik({ sut: -5, buyume: 10, saglik: NaN, ureme: 10, dogum: 0 })!;
    expect(n.buyume).toBeCloseTo(0.5, 8);
    expect(n.sut).toBe(0);
  });

  it('cozAgirlik: ayar yoksa işletme şablonu; Özel hepsi 0 ise varsayılan', () => {
    expect(cozAgirlik(undefined, 'Besi').buyume).toBeGreaterThan(0.6);
    const zero = { sut: 0, buyume: 0, saglik: 0, ureme: 0, dogum: 0 };
    const r = cozAgirlik({ sablon: 'Özel', ozel: zero }, 'Süt');
    expect(r.sut).toBeGreaterThan(0.4);
  });

  it('özel ağırlıkla genel puan değişir', () => {
    const args = [sk(80, 5), sk(40, 5), sk(50, 5), sk(50, 5)] as const;
    const sut = calculateOverallTDI(...args, { sut: 1, buyume: 0, saglik: 0, ureme: 0, dogum: 0 });
    const buyume = calculateOverallTDI(...args, { sut: 0, buyume: 1, saglik: 0, ureme: 0, dogum: 0 });
    expect(sut).toBeCloseTo(80, 8);
    expect(buyume).toBeCloseTo(40, 8);
  });

  it('döküm: fiili ağırlıklar toplamı 1, katkılar toplamı genel puana eşit, eksik veri nedeni', () => {
    const d = skorDokumu(
      { sut: sk(70, 4), buyume: sk(50, 0), saglik: sk(60, 2), ureme: sk(30, 3), dogum: sk(50, 0) },
      'Karma'
    );
    const kullanilan = d.filter(x => x.kullanildi);
    expect(kullanilan.reduce((s, x) => s + x.fiiliAgirlik, 0)).toBeCloseTo(1, 8);
    expect(d.find(x => x.anahtar === 'buyume')!.neden).toBe('Veri yok / yetersiz');
    const genel = calculateOverallTDI(sk(70, 4), sk(50, 0), sk(60, 2), sk(30, 3), 'Karma', sk(50, 0));
    expect(d.reduce((s, x) => s + x.katki, 0)).toBeCloseTo(genel, 8);
  });

  it('ağırlığı 0 olan özellik nedeni "Ağırlık 0"', () => {
    const d = skorDokumu({ sut: sk(70, 4), buyume: sk(50, 3) }, 'Besi');
    expect(d.find(x => x.anahtar === 'sut')!.neden).toBe('Ağırlık 0');
  });

  const hay = (id: string, kupeNo: string, ekstra: any = {}) => ({ id, kupeNo, ...ekstra }) as any;
  const bz = (hayvanId: string, d: string) => ({ id: hayvanId, hayvanId, dogumDegerlendirmesi: d, agizSutuVerildi: true }) as any;

  it('doğum kolaylığı indeksi: Düşük dışlanır, Sağlıklı kolay sayılır', () => {
    const hayvanlar = [
      hay('c1', 'C1', { anneKupeNo: 'A', babaKupeNo: 'B' }),
      hay('c2', 'C2', { anneKupeNo: 'A', babaKupeNo: 'B' }),
      hay('c3', 'C3', { anneKupeNo: 'A', babaKupeNo: 'B' }),
      hay('c4', 'C4', { anneKupeNo: 'A', babaKupeNo: 'B' }),
    ];
    const idx = dogumIndeksiOlustur(hayvanlar, [bz('c1', 'Sağlıklı'), bz('c2', 'Güç Doğum'), bz('c3', 'Düşük'), bz('c4', 'Sağlıklı')]);
    expect(idx.anne.get('A')).toEqual({ kolay: 2, toplam: 3 });
  });

  it('doğum kolaylığı: inek skoru ve veri yok durumu; boğa <5 yavru → veri yok', () => {
    const inek = hay('A', 'A', { tur: 'İnek' });
    const boga = hay('B', 'B', { tur: 'Boğa' });
    const mk = (n: number, kolay: number) => {
      const hayvanlar = Array.from({ length: n }, (_, i) => hay(`c${i}`, `C${i}`, { anneKupeNo: 'A', babaKupeNo: 'B' }));
      const kayit = hayvanlar.map((h, i) => bz(h.id, i < kolay ? 'Sağlıklı' : 'Güç Doğum'));
      return dogumIndeksiOlustur(hayvanlar, kayit);
    };
    const iyi = calculateCalvingTDI(inek, mk(4, 4), 0.8, 0.4);
    const kotu = calculateCalvingTDI(inek, mk(4, 0), 0.8, 0.4);
    expect(iyi.normalizedSkor).toBeGreaterThan(50);
    expect(kotu.normalizedSkor).toBeLessThan(50);
    expect(calculateCalvingTDI(inek, dogumIndeksiOlustur([], []), 0.8, 0.4).veriSayisi).toBe(0);
    expect(calculateCalvingTDI(boga, mk(4, 4), 0.8, 0.4).veriSayisi).toBe(0);
    expect(calculateCalvingTDI(boga, mk(6, 6), 0.8, 0.4).veriSayisi).toBe(6);
  });

  it('grup istatistiği: p kırpılır, sd = √(p(1−p))', () => {
    const idx = { anne: new Map([['A', { kolay: 10, toplam: 10 }]]), baba: new Map() };
    const s = dogumKolayligiGrupStat(['A'], idx);
    expect(s.ort).toBeCloseTo(0.95, 8);
    expect(s.sd).toBeCloseTo(Math.sqrt(0.95 * 0.05), 8);
  });
});