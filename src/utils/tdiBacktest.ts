import type { Hayvan, SutKaydi, UremeKaydi } from '../types';
import { hesaplaSutDegeri, dogumZamanlari } from './geneticScoring';
import { createTDIEvaluator } from './tdiEngine';
import type { TDIAgirliklari } from './tdiWeights';

/** Spearman sıra korelasyonu (bağlarda ortalama sıra). n<3 veya sabit dizi → null */
export const spearman = (x: number[], y: number[]): number | null => {
  const n = x.length;
  if (n < 3 || y.length !== n) return null;
  const rank = (v: number[]): number[] => {
    const idx = v.map((val, i) => ({ val, i })).sort((a, b) => a.val - b.val);
    const r = new Array(n).fill(0) as number[];
    let i = 0;
    while (i < n) {
      let j = i;
      while (j + 1 < n && idx[j + 1].val === idx[i].val) j++;
      const ort = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) r[idx[k].i] = ort;
      i = j + 1;
    }
    return r;
  };
  const rx = rank(x), ry = rank(y);
  const mx = rx.reduce((a, b) => a + b, 0) / n;
  const my = ry.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (rx[i] - mx) * (ry[i] - my);
    sxx += (rx[i] - mx) ** 2;
    syy += (ry[i] - my) ** 2;
  }
  if (sxx === 0 || syy === 0) return null;
  return sxy / Math.sqrt(sxx * syy);
};

export type BacktestSeviye = 'guclu' | 'orta' | 'zayif' | 'yok' | 'yetersiz';

export interface BacktestSonuc {
  /** Karşılaştırılan inek sayısı */
  n: number;
  rho: number | null;
  seviye: BacktestSeviye;
  /** Ayrım tarihi (bu tarihten önceki veriyle puanlandı) */
  ayrimTarihi: string | null;
  aciklama: string;
}

export const MIN_BACKTEST_INEK = 10;
const MIN_GUN = 3;

const seviyeOf = (rho: number): BacktestSeviye =>
  rho >= 0.5 ? 'guclu' : rho >= 0.3 ? 'orta' : rho >= 0.1 ? 'zayif' : 'yok';

/**
 * Geriye dönük doğrulama (süt verimi): ayrım tarihinden ÖNCEKİ veriyle hesaplanan süt TDİ puanı,
 * aynı ineklerin ayrım tarihinden SONRAKİ düzeltilmiş süt değeriyle sıra korelasyonu (Spearman).
 * Ayrım tarihi: süt kayıtlarının medyan tarihi. Her iki tarafta ≥3 ölçüm günü olan inekler alınır.
 * Not: Bu bir tahmin gücü göstergesidir; hayvan sayısı azsa gürültülüdür.
 */
export const sutBacktest = (
  hayvanlar: Hayvan[],
  sutKayitlari: SutKaydi[],
  uremeKayitlari: UremeKaydi[],
  agirlik: TDIAgirliklari | 'Süt' | 'Besi' | 'Karma'
): BacktestSonuc => {
  const yetersiz = (aciklama: string, ayrim: string | null = null): BacktestSonuc =>
    ({ n: 0, rho: null, seviye: 'yetersiz', ayrimTarihi: ayrim, aciklama });

  if (sutKayitlari.length === 0) return yetersiz('Süt kaydı yok.');
  const zamanlar = sutKayitlari.map(r => new Date(r.tarih).getTime()).filter(Number.isFinite).sort((a, b) => a - b);
  if (zamanlar.length < MIN_GUN * 2) return yetersiz('Süt kaydı çok az.');
  const T = zamanlar[Math.floor(zamanlar.length / 2)];
  const ayrim = new Date(T).toISOString().split('T')[0];

  const once = sutKayitlari.filter(r => new Date(r.tarih).getTime() < T);
  const sonra = sutKayitlari.filter(r => new Date(r.tarih).getTime() >= T);
  const onceUreme = uremeKayitlari.filter(r => new Date(r.tarih).getTime() < T);

  const evaluate = createTDIEvaluator(
    { hayvanlar, sutKayitlari: once, agirlikKayitlari: [], saglikOlaylari: [], uremeKayitlari: onceUreme },
    agirlik
  );

  const onceSkor: number[] = [];
  const sonraDeger: number[] = [];
  hayvanlar.filter(h => h.tur === 'İnek').forEach(h => {
    const post = hesaplaSutDegeri(sonra.filter(r => r.hayvanId === h.id), dogumZamanlari(uremeKayitlari, h.id));
    if (!post) return;
    const pre = evaluate(h).sutSkoru;
    if (pre.veriSayisi < MIN_GUN) return;
    onceSkor.push(pre.normalizedSkor);
    sonraDeger.push(post.deger);
  });

  if (onceSkor.length < MIN_BACKTEST_INEK) {
    return { ...yetersiz(`Doğrulama için en az ${MIN_BACKTEST_INEK} ineğin hem önceki hem sonraki dönem süt verisi gerekir (şu an ${onceSkor.length}).`, ayrim), n: onceSkor.length };
  }
  const rho = spearman(onceSkor, sonraDeger);
  if (rho === null) return { ...yetersiz('Korelasyon hesaplanamadı (değerler sabit).', ayrim), n: onceSkor.length };
  return {
    n: onceSkor.length,
    rho,
    seviye: seviyeOf(rho),
    ayrimTarihi: ayrim,
    aciklama:
      rho >= 0.5 ? 'Geçmiş verideki sıralama, sonraki verimi güçlü biçimde öngörüyor.'
      : rho >= 0.3 ? 'Sıralama sonraki verimi orta düzeyde öngörüyor.'
      : rho >= 0.1 ? 'Öngörü gücü zayıf; veri arttıkça yeniden değerlendirin.'
      : 'Sıralama sonraki verimle ilişkili görünmüyor; katsayı ve ağırlıkları gözden geçirin.',
  };
};
