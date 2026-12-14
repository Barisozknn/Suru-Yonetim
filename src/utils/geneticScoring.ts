import type { Hayvan, SutKaydi, AgirlikKaydi, SaglikOlayi, UremeKaydi, BuzagiKaydi, SkorDetay } from '../types';
import { SABLONLAR, normalizeAgirlik } from './tdiWeights';
import type { TDIAgirliklari, Isletme } from './tdiWeights';

// Tüm katsayılar src/constants/geneticParams.ts içinde (etiketli: literatür / tahmini)
import {
  H2, REPEATABILITY, Z_MAKS, KUCUK_SURU_ESIK,
  DOGUM_AGIRLIGI_REF, DOGUM_AGIRLIGI_VARSAYILAN, HSI_CEZA, SAGLIK_DECAY_K, SEZON_DUZELTME,
  LAKTASYON_DUZELTME, WOOD, DIM_GECERLI_MAKS, MIN_SUT_GUN, MIN_KIZ_SUT, MIN_KIZ_FERTILITE,
  MIN_ADG_ARALIK_GUN, SAGLIK_REFERANS_YIL, SAGLIK_MARUZ_MIN_YIL, SAGLIK_MARUZ_MAKS_YIL,
  SONUC_PENCERESI_GUN, MIN_BUZAGI_BOGA,
} from '../constants/geneticParams';

// ─── Genel İstatistik Yardımcıları ────────────────────────────────────

const median = (values: number[]): number => {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * Sürü/grup merkez ve yayılım ölçüsü.
 * - n >= KUCUK_SURU_ESIK: ortalama ve örneklem standart sapması
 * - n <  KUCUK_SURU_ESIK: medyan ve MAD (1.4826·MAD) — uç değerlere dayanıklı
 */
export const suruIstatistik = (values: number[]): { ort: number; sd: number } => {
  const v = values.filter(x => Number.isFinite(x));
  if (v.length === 0) return { ort: 0, sd: 1 };
  if (v.length < 2) return { ort: v[0], sd: 1 };

  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  const sampleSd = Math.sqrt(v.reduce((s, x) => s + (x - mean) ** 2, 0) / (v.length - 1));

  if (v.length >= KUCUK_SURU_ESIK) return { ort: mean, sd: sampleSd || 1 };

  const med = median(v);
  const mad = 1.4826 * median(v.map(x => Math.abs(x - med)));
  return { ort: med, sd: mad || sampleSd || 1 };
};

/** z-skorunu ±Z_MAKS ile sınırlar */
export const clampZ = (z: number): number => Math.max(-Z_MAKS, Math.min(Z_MAKS, z));

/**
 * Küçülme (shrinkage) ağırlığı — tekrarlanabilirlik modeli:
 *   w = n·t / (1 + (n−1)·t)
 * n=1 → w=t; n büyüdükçe w→1. Az veriyle uç puan almayı engeller.
 */
export const shrinkWeight = (n: number, t: number): number => {
  if (n <= 0) return 0;
  return (n * t) / (1 + (n - 1) * t);
};

/**
 * Boğa (yavru testi) küçülme ağırlığı: w = n / (n + k),  k = (4 − h²) / h²,  n = KIZ SAYISI.
 */
export const sireShrinkWeight = (kizSayisi: number, h2: number): number => {
  if (kizSayisi <= 0) return 0;
  const k = (4 - h2) / h2;
  return kizSayisi / (kizSayisi + k);
};

/** Skoru 0-100'e çevirir: 50 + 15·z(kırpılmış)·w */
const zToScore = (z: number, w: number): number =>
  Math.max(0, Math.min(100, 50 + 15 * clampZ(z) * w));

// ─── Sürü İstatistikleri (hayvan bazlı) ───────────────────────────────

/**
 * ADG (g/gün). Yöntem:
 *  - ≥3 tartım ve aralık ≥ MIN_ADG_ARALIK_GUN: doğrusal regresyon eğimi
 *  - 2 tartım ve aralık ≥ MIN_ADG_ARALIK_GUN: iki nokta farkı
 *  - Aksi halde (tek tartım / çok kısa aralık): son tartım ile ırk doğum ağırlığı referansı (doğum tarihi gerekir)
 *  - Hesaplanamıyorsa null
 */
const adgOf = (records: AgirlikKaydi[], hayvan: Hayvan | undefined): number | null => {
  const sorted = [...records].sort((a, b) => new Date(a.tarih).getTime() - new Date(b.tarih).getTime());
  if (sorted.length === 0) return null;
  const t0 = new Date(sorted[0].tarih).getTime();
  const gun = (r: AgirlikKaydi) => (new Date(r.tarih).getTime() - t0) / 86400000;
  const aralik = gun(sorted[sorted.length - 1]);

  if (sorted.length >= 2 && aralik >= MIN_ADG_ARALIK_GUN) {
    if (sorted.length >= 3) {
      const xs = sorted.map(gun);
      const ys = sorted.map(r => r.kg);
      const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
      const my = ys.reduce((a, b) => a + b, 0) / ys.length;
      const sxx = xs.reduce((s, x) => s + (x - mx) ** 2, 0);
      if (sxx > 0) {
        const sxy = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0);
        return (sxy / sxx) * 1000;
      }
    }
    return ((sorted[sorted.length - 1].kg - sorted[0].kg) / aralik) * 1000;
  }

  if (hayvan && hayvan.dogumTarihi) {
    const son = sorted[sorted.length - 1];
    const refAgirlik = DOGUM_AGIRLIGI_REF[hayvan.irk] ?? DOGUM_AGIRLIGI_VARSAYILAN;
    const gunFarki = Math.max(1, (new Date(son.tarih).getTime() - new Date(hayvan.dogumTarihi).getTime()) / 86400000);
    return ((son.kg - refAgirlik) / gunFarki) * 1000;
  }
  return null;
};
const adgPerAnimal = (agirlikKayitlari: AgirlikKaydi[], hayvanlar: Hayvan[]): number[] => {
  const byAnimal: Record<string, AgirlikKaydi[]> = {};
  agirlikKayitlari.forEach(r => {
    if (!byAnimal[r.hayvanId]) byAnimal[r.hayvanId] = [];
    byAnimal[r.hayvanId].push(r);
  });
  const out: number[] = [];
  Object.entries(byAnimal).forEach(([hayvanId, records]) => {
    const adg = adgOf(records, hayvanlar.find(h => h.id === hayvanId));
    if (adg !== null && adg > -1500 && adg < 4000) out.push(adg);
  });
  return out;
};

export const calcHerdADGAvg = (agirlikKayitlari: AgirlikKaydi[], hayvanlar: Hayvan[]): number => {
  if (agirlikKayitlari.length === 0) return 0;
  return suruIstatistik(adgPerAnimal(agirlikKayitlari, hayvanlar)).ort;
};

export const calcHerdADGStdDev = (agirlikKayitlari: AgirlikKaydi[], hayvanlar: Hayvan[], _avg?: number): number => {
  if (agirlikKayitlari.length === 0) return 1;
  return suruIstatistik(adgPerAnimal(agirlikKayitlari, hayvanlar)).sd;
};

// ─── Sağlık Skoru Yardımcı Fonksiyonları ───────────────────────────────────
//
// HSI (Health Score Index): baz 100; her olay zaman-azalmalı ceza düşürür
// (decay = e^(-k·yıl)). Ceza puanları ve k TAHMİNİDİR (geneticParams.ts).

/** Hayvanın sürüde maruz kaldığı süre (yıl), [MIN, MAKS] aralığına kırpılır */
const maruzKalmaYili = (hayvan: Hayvan | undefined, bugun: Date): number => {
  if (!hayvan) return SAGLIK_REFERANS_YIL;
  const baslangic = hayvan.ciftligeGelisTarihi || hayvan.dogumTarihi;
  const bitisStr = hayvan.olumTarihi || hayvan.satisTarihi;
  const bas = baslangic ? new Date(baslangic).getTime() : NaN;
  const bit = bitisStr ? new Date(bitisStr).getTime() : bugun.getTime();
  if (!Number.isFinite(bas) || !Number.isFinite(bit) || bit <= bas) return SAGLIK_REFERANS_YIL;
  const yil = (bit - bas) / (1000 * 60 * 60 * 24 * 365);
  return Math.max(SAGLIK_MARUZ_MIN_YIL, Math.min(SAGLIK_MARUZ_MAKS_YIL, yil));
};

/**
 * Bir hayvanın sağlık olaylarından HSI (0-100).
 * Ceza yükü maruz kalma süresine göre normalize edilir (yük × referans_yıl / maruz_yıl):
 * sürüde kısa süre bulunan hayvanın az kaydı "daha sağlıklı" görünmesin diye.
 */
const hesaplaHSI = (records: SaglikOlayi[], bugun: Date = new Date(), maruzYil: number = SAGLIK_REFERANS_YIL): number => {
  let toplamCeza = 0;
  records.forEach(r => {
    let ceza = 0;
    if (r.tur === 'Aşı') {
      ceza = HSI_CEZA.ASI;
    } else if (r.tur === 'Operasyon') {
      ceza = HSI_CEZA.OPERASYON;
    } else if (r.tur === 'İlaç') {
      ceza = HSI_CEZA.ILAC;
    } else if (r.tur === 'Muayene') {
      ceza = (r.hastalikAdi && r.hastalikAdi.trim().length > 0)
        ? HSI_CEZA.MUAYENE_HASTALIK
        : HSI_CEZA.MUAYENE_RUTIN;
    } else {
      ceza = HSI_CEZA.DIGER;
    }

    if (ceza === 0) return;

    const yilGecmis = Math.max(0,
      (bugun.getTime() - new Date(r.tarih).getTime()) / (1000 * 60 * 60 * 24 * 365)
    );
    toplamCeza += ceza * Math.exp(-SAGLIK_DECAY_K * yilGecmis);
  });

  const yuk = toplamCeza * (SAGLIK_REFERANS_YIL / maruzYil);
  return Math.max(0, 100 - yuk);
};

/** Yalnızca sağlık kaydı OLAN hayvanların HSI değerleri (kayıt yoksa "sağlıklı" varsayılmaz) */
const healthPerAnimal = (saglikOlaylari: SaglikOlayi[], hayvanlar: Hayvan[]): number[] => {
  const bugun = new Date();
  const byAnimal: Record<string, SaglikOlayi[]> = {};
  hayvanlar.forEach(h => { byAnimal[h.id] = []; });
  saglikOlaylari.forEach(r => { if (byAnimal[r.hayvanId] !== undefined) byAnimal[r.hayvanId].push(r); });
  return hayvanlar
    .filter(h => byAnimal[h.id].length > 0)
    .map(h => hesaplaHSI(byAnimal[h.id], bugun, maruzKalmaYili(h, bugun)));
};
export const calcHerdHealthAvg = (saglikOlaylari: SaglikOlayi[], hayvanlar: Hayvan[]): number => {
  const skorlar = healthPerAnimal(saglikOlaylari, hayvanlar);
  if (skorlar.length === 0) return 100;
  return suruIstatistik(skorlar).ort;
};

export const calcHerdHealthStdDev = (saglikOlaylari: SaglikOlayi[], hayvanlar: Hayvan[], _avg?: number): number => {
  const skorlar = healthPerAnimal(saglikOlaylari, hayvanlar);
  if (skorlar.length < 2) return 1;
  return suruIstatistik(skorlar).sd;
};

// ─── Fertilite Yardımcı: Tohumlama bazlı gebelik oranı (CR) ─────────────────
// Her tohumlama için ilk sonuç olayına bakılır. Sonuç kaydı HİÇ olmayan tohumlamalar
// (kayıt eksikliği / henüz sonuç yok) paydadan çıkarılır. Başarı: belirlenen pencere içinde
// "Gebe" kontrolü (≤ GEBELIK_KONTROL gün) veya doğum (≤ DOGUM gün).
interface CRSonuc { cr: number; tohumlamaSayisi: number }

const calcCRFromRecords = (records: UremeKaydi[]): CRSonuc => {
  const tohumlamalar = records
    .filter(r => r.tur === 'Tohumlama/Aşım' || r.tur === 'Doğal Aşım')
    .sort((a, b) => new Date(a.tarih).getTime() - new Date(b.tarih).getTime());

  let degerlendirilen = 0;
  let basarili = 0;
  tohumlamalar.forEach(tohum => {
    const tohTarih = new Date(tohum.tarih).getTime();
    const ilkSonuc = records
      .filter(r => new Date(r.tarih).getTime() > tohTarih)
      .sort((a, b) => new Date(a.tarih).getTime() - new Date(b.tarih).getTime())
      .find(r =>
        r.tur === 'Doğum' ||
        (r.tur === 'Gebelik Kontrolü' && (r.durum === 'Gebe' || r.durum === 'Gebe Değil')) ||
        r.tur === 'Tohumlama/Aşım' ||
        r.tur === 'Doğal Aşım' ||
        r.tur === 'Kızgınlık'
      );

    if (!ilkSonuc) return; // sonuç yok → değerlendirme dışı
    degerlendirilen++;
    const gun = (new Date(ilkSonuc.tarih).getTime() - tohTarih) / 86400000;
    if (ilkSonuc.tur === 'Doğum' && gun <= SONUC_PENCERESI_GUN.DOGUM) basarili++;
    else if (ilkSonuc.tur === 'Gebelik Kontrolü' && ilkSonuc.durum === 'Gebe' && gun <= SONUC_PENCERESI_GUN.GEBELIK_KONTROL) basarili++;
  });

  return { cr: degerlendirilen > 0 ? basarili / degerlendirilen : 0, tohumlamaSayisi: degerlendirilen };
};
// Fertilite (CR)
export const calcHerdFertilityAvg = (uremeKayitlari: UremeKaydi[]): number => {
  const { cr, tohumlamaSayisi } = calcCRFromRecords(uremeKayitlari);
  if (tohumlamaSayisi === 0) return 0;
  return cr;
};

export const calcHerdFertilityStdDev = (uremeKayitlari: UremeKaydi[], hayvanlar: Hayvan[], avg: number): number => {
  if (hayvanlar.length < 2) return 0.1;

  const crs: number[] = [];
  hayvanlar.forEach(h => {
    const hRecords = uremeKayitlari.filter(r => r.hayvanId === h.id);
    const { cr, tohumlamaSayisi } = calcCRFromRecords(hRecords);
    if (tohumlamaSayisi > 0) crs.push(cr);
  });

  if (crs.length < 2) return 0.1;
  const sumOfSquares = crs.reduce((sum, val) => sum + Math.pow(val - avg, 2), 0);
  return Math.sqrt(sumOfSquares / (crs.length - 1)) || 0.1;
};

// ─── Çevresel Düzeltme Fonksiyonları ────────────────────────────────────────
// NOT: Katsayılar TAHMİNİDİR (geneticParams.ts); kaynak doğrulanmamıştır, ileride sürü verisinden kalibre edilmelidir.
export const correctForSeason = (value: number, date: string): number => {
  const month = new Date(date).getMonth() + 1; // 1-12
  const katsayi = SEZON_DUZELTME[month] ?? 1.00;
  return value / katsayi;
};

// laktasyonBiliniyorMu: doğum kaydı yoksa false — düzeltme uygulanmaz
export const correctForLactation = (milkLitre: number, lactNo: number, laktasyonBiliniyorMu: boolean = true): number => {
  if (!laktasyonBiliniyorMu) return milkLitre;
  let corrected = milkLitre;
  if (lactNo === 1) corrected *= LAKTASYON_DUZELTME[1];
  else if (lactNo === 2) corrected *= LAKTASYON_DUZELTME[2];
  else if (lactNo === 3) corrected *= LAKTASYON_DUZELTME[3];
  else if (lactNo === 4) corrected *= LAKTASYON_DUZELTME[4];
  else corrected *= LAKTASYON_DUZELTME['5+'];
  return corrected;
};

export const applyHeritability = (correctedValue: number, h2: number): number => {
  return correctedValue * h2;
};

/**
 * Bireysel hayvan güvenilirliği (%), tekrarlı kayıt modeli:
 *   r² = n·h² / (1 + (n−1)·t)
 * t verilmezse t = h² (eski davranış). Doğru kullanım için REPEATABILITY değerini verin.
 */
export const calculateReliability = (dataPointCount: number, h2: number, t: number = h2): number => {
  if (dataPointCount <= 0) return 0;
  const r2 = (dataPointCount * h2) / (1 + (dataPointCount - 1) * t);
  return Math.min(99, Math.round(Math.min(1, r2) * 100));
};

/** Boğa güvenilirliği (%): r² = n/(n+k), n = kız sayısı */
export const calculateSireReliability = (kizSayisi: number, h2: number): number =>
  Math.min(99, Math.round(sireShrinkWeight(kizSayisi, h2) * 100));

// ─── Süt: Laktasyon (DIM) düzeltmeli hayvan değeri ─────────────────────────
// Wood eğrisi şekli: f(t) = t^b · e^(−c·t). Bir ölçüm, laktasyonun o günündeki
// beklenen oranına bölünerek "ortalama laktasyon günü" eşdeğerine çevrilir.
const woodF = (dim: number): number => Math.pow(dim, WOOD.B) * Math.exp(-WOOD.C * dim);
const WOOD_ORT = (() => {
  let toplam = 0, n = 0;
  for (let d = WOOD.DIM_MIN; d <= WOOD.DIM_MAKS; d++) { toplam += woodF(d); n++; }
  return toplam / n;
})();

export const correctForDIM = (litre: number, dim: number): number => {
  const f = Math.max(WOOD.FAKTOR_MIN, Math.min(WOOD.FAKTOR_MAKS, woodF(Math.max(1, dim)) / WOOD_ORT));
  return litre / f;
};

export interface SutOzet {
  /** Mevsim + DIM + laktasyon sırası düzeltmeli ortalama (L/gün) */
  deger: number;
  hamOrt: number;
  gunSayisi: number;
  laktasyonSayisi: number;
}

/** Doğum kayıtlarından (ms, artan) sıralı doğum zamanları */
export const dogumZamanlari = (uremeKayitlari: UremeKaydi[], hayvanId?: string): number[] =>
  uremeKayitlari
    .filter(r => r.tur === 'Doğum' && (hayvanId === undefined || r.hayvanId === hayvanId))
    .map(r => new Date(r.tarih).getTime())
    .filter(Number.isFinite)
    .sort((a, b) => a - b);

/**
 * Bir hayvanın süt kayıtlarından düzeltilmiş değer.
 * Her ölçüm günü kendi laktasyonuna (doğum kaydına göre) ve DIM'ine göre düzeltilir.
 * Doğum kaydı yoksa yalnızca mevsim düzeltmesi uygulanır. DIM < DIM_MIN (kolostrum) ölçümleri atlanır.
 * MIN_SUT_GUN'den az ölçüm günü varsa null (yetersiz veri).
 */
export const hesaplaSutDegeri = (records: SutKaydi[], dogumlar: number[]): SutOzet | null => {
  const byDate: Record<string, number> = {};
  records.forEach(r => {
    const d = new Date(r.tarih).toISOString().split('T')[0];
    byDate[d] = (byDate[d] || 0) + r.litre;
  });

  const degerler: number[] = [];
  const hamlar: number[] = [];
  const laktasyonlar = new Set<number>();

  Object.entries(byDate).forEach(([tarih, toplam]) => {
    const t = new Date(tarih).getTime();
    let k = 0, son = 0;
    for (const b of dogumlar) { if (b <= t) { k++; son = b; } else break; }
    const dim = k > 0 ? (t - son) / 86400000 : -1;
    const bilinen = k > 0 && dim <= DIM_GECERLI_MAKS;

    if (bilinen && dim < WOOD.DIM_MIN) return; // kolostrum / geçiş dönemi

    let v = correctForSeason(toplam, tarih);
    if (bilinen) {
      v = correctForLactation(correctForDIM(v, dim), k, true);
      laktasyonlar.add(k);
    }
    degerler.push(v);
    hamlar.push(toplam);
  });

  if (degerler.length < MIN_SUT_GUN) return null;
  const ort = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
  return { deger: ort(degerler), hamOrt: ort(hamlar), gunSayisi: degerler.length, laktasyonSayisi: laktasyonlar.size };
};

const milkPerAnimal = (sutKayitlari: SutKaydi[], uremeKayitlari: UremeKaydi[]): number[] => {
  const byAnimal: Record<string, SutKaydi[]> = {};
  sutKayitlari.forEach(r => { (byAnimal[r.hayvanId] ||= []).push(r); });
  const out: number[] = [];
  Object.entries(byAnimal).forEach(([id, recs]) => {
    const o = hesaplaSutDegeri(recs, dogumZamanlari(uremeKayitlari, id));
    if (o) out.push(o.deger);
  });
  return out;
};

/** Sürü/grup süt ortalaması — bireysel skorla AYNI düzeltmeler uygulanır (tutarlı kıyas) */
export const calcHerdMilkAvg = (sutKayitlari: SutKaydi[], uremeKayitlari: UremeKaydi[] = []): number => {
  if (sutKayitlari.length === 0) return 0;
  return suruIstatistik(milkPerAnimal(sutKayitlari, uremeKayitlari)).ort;
};

export const calcHerdMilkStdDev = (sutKayitlari: SutKaydi[], _avg?: number, uremeKayitlari: UremeKaydi[] = []): number => {
  if (sutKayitlari.length === 0) return 1;
  return suruIstatistik(milkPerAnimal(sutKayitlari, uremeKayitlari)).sd;
};

export const bosSkor = (h2: number): SkorDetay => ({
  hamDeger: 0, cevreselDuzeltme: 0, duzeltilmisDeger: 0, h2Katsayisi: h2,
  genetikTahmin: 0, normalizedSkor: 50, guvenilirlik: 0, veriSayisi: 0,
});

// ─── Süt Verimi TDİ ─────────────────────────────────────────────────────────
// İnek: kendi ölçüm günleri (≥ MIN_SUT_GUN). Boğa: kızlarının hayvan bazlı düzeltilmiş
// değerlerinin ortalaması (her kız bir birim; ≥ MIN_KIZ_SUT kız).
export const calculateMilkTDI = (
  hayvan: Hayvan,
  sutKayitlari: SutKaydi[],
  suruOrtalamasi: number,
  suruStdDev: number,
  hayvanlar: Hayvan[] = [],
  uremeKayitlari: UremeKaydi[] = []
): SkorDetay => {
  const bogaMi = hayvan.tur === 'Boğa';
  let deger: number, hamOrt: number, gunToplam: number, kizSayisi = 0;

  if (bogaMi) {
    const kizlar = hayvanlar.filter(h => h.babaKupeNo === hayvan.kupeNo && h.cinsiyet === 'Dişi');
    const ozetler = kizlar
      .map(k => hesaplaSutDegeri(sutKayitlari.filter(r => r.hayvanId === k.id), dogumZamanlari(uremeKayitlari, k.id)))
      .filter((o): o is SutOzet => o !== null);
    kizSayisi = ozetler.length;
    if (kizSayisi < MIN_KIZ_SUT) return bosSkor(H2.SUT_VERIMI);
    deger = ozetler.reduce((s, o) => s + o.deger, 0) / kizSayisi;
    hamOrt = ozetler.reduce((s, o) => s + o.hamOrt, 0) / kizSayisi;
    gunToplam = ozetler.reduce((s, o) => s + o.gunSayisi, 0);
  } else {
    const ozet = hesaplaSutDegeri(
      sutKayitlari.filter(r => r.hayvanId === hayvan.id),
      dogumZamanlari(uremeKayitlari, hayvan.id)
    );
    if (!ozet) return bosSkor(H2.SUT_VERIMI);
    deger = ozet.deger; hamOrt = ozet.hamOrt; gunToplam = ozet.gunSayisi;
  }

  const w = bogaMi
    ? sireShrinkWeight(kizSayisi, H2.SUT_VERIMI)
    : shrinkWeight(gunToplam, REPEATABILITY.SUT_VERIMI);
  const guven = bogaMi
    ? calculateSireReliability(kizSayisi, H2.SUT_VERIMI)
    : calculateReliability(gunToplam, H2.SUT_VERIMI, REPEATABILITY.SUT_VERIMI);

  const sapma = deger - suruOrtalamasi;
  const z = sapma / Math.max(0.1, suruStdDev);

  return {
    hamDeger: hamOrt,
    cevreselDuzeltme: deger - hamOrt,
    duzeltilmisDeger: deger,
    h2Katsayisi: H2.SUT_VERIMI,
    genetikTahmin: applyHeritability(sapma * w, H2.SUT_VERIMI),
    normalizedSkor: zToScore(z, w),
    guvenilirlik: guven,
    veriSayisi: gunToplam,
  };
};
// ─── Büyüme (ADG) TDİ ───────────────────────────────────────────────────────
export const calculateGrowthTDI = (hayvan: Hayvan, agirlikKayitlari: AgirlikKaydi[], suruOrtalamasi: number, suruStdDev: number): SkorDetay => {
  const records = agirlikKayitlari.filter(r => r.hayvanId === hayvan.id);
  if (records.length === 0) return bosSkor(H2.BUYUME_ADG);

  const hamAdg = adgOf(records, hayvan);
  // Hesaplanamıyor (tek tartım ve doğum tarihi yok): veri yok sayılır
  if (hamAdg === null) return bosSkor(H2.BUYUME_ADG);

  const adg = Math.max(-1500, Math.min(4000, hamAdg));
  const w = shrinkWeight(records.length, REPEATABILITY.BUYUME_ADG);
  const sapma = adg - suruOrtalamasi;
  const z = sapma / Math.max(1, suruStdDev);

  return {
    hamDeger: adg,
    cevreselDuzeltme: 0,
    duzeltilmisDeger: adg,
    h2Katsayisi: H2.BUYUME_ADG,
    genetikTahmin: applyHeritability(sapma * w, H2.BUYUME_ADG),
    normalizedSkor: zToScore(z, w),
    guvenilirlik: calculateReliability(records.length, H2.BUYUME_ADG, REPEATABILITY.BUYUME_ADG),
    veriSayisi: records.length,
  };
};

// ─── Sağlık TDİ ─────────────────────────────────────────────────────────────
// Sağlık kaydı yoksa skor hesaplanmaz (veri yok); "kayıt yok = sağlıklı" varsayılmaz.
export const calculateHealthTDI = (hayvan: Hayvan, saglikOlaylari: SaglikOlayi[], suruOrtSaglik: number, suruStdDevSaglik: number): SkorDetay => {
  const records = saglikOlaylari.filter(r => r.hayvanId === hayvan.id);
  if (records.length === 0) return bosSkor(H2.SAGLIK);

  const bugun = new Date();
  const hsi = hesaplaHSI(records, bugun, maruzKalmaYili(hayvan, bugun));
  const sapma = hsi - suruOrtSaglik;
  const w = shrinkWeight(records.length, REPEATABILITY.SAGLIK);

  // StdDev çok küçükse (tüm hayvanlar benzer) küçük sabit ölçek kullan
  const sd = Math.max(0.5, suruStdDevSaglik);
  const z = sapma / sd;

  return {
    hamDeger: hsi,
    cevreselDuzeltme: 0,
    duzeltilmisDeger: hsi,
    h2Katsayisi: H2.SAGLIK,
    genetikTahmin: applyHeritability(sapma * w, H2.SAGLIK),
    normalizedSkor: zToScore(z, w),
    guvenilirlik: calculateReliability(records.length, H2.SAGLIK, REPEATABILITY.SAGLIK),
    veriSayisi: records.length,
  };
};

// ─── Üreme (Fertilite) TDİ ──────────────────────────────────────────────────
export const calculateFertilityTDI = (
  hayvan: Hayvan,
  uremeKayitlari: UremeKaydi[],
  suruOrtCR: number,
  suruStdDevCR: number,
  hayvanlar: Hayvan[] = []
): SkorDetay => {
  let records = uremeKayitlari.filter(r => r.hayvanId === hayvan.id);
  const bogaMi = hayvan.tur === 'Boğa';
  let kizSayisi = 0;

  if (bogaMi) {
    const kizlar = hayvanlar.filter(h => h.babaKupeNo === hayvan.kupeNo && h.cinsiyet === 'Dişi');
    const kizIdleri = new Set(kizlar.map(k => k.id));
    records = uremeKayitlari.filter(r => kizIdleri.has(r.hayvanId));
    // Kız sayısı: değerlendirilmiş (sonuçlu) tohumlaması olan kızlar
    kizSayisi = kizlar.filter(k => calcCRFromRecords(records.filter(r => r.hayvanId === k.id)).tohumlamaSayisi > 0).length;
  }

  const { cr, tohumlamaSayisi } = calcCRFromRecords(records);
  if (tohumlamaSayisi === 0) return bosSkor(H2.FERTILITE);
  if (bogaMi && kizSayisi < MIN_KIZ_FERTILITE) return bosSkor(H2.FERTILITE);

  const sapma = cr - suruOrtCR;
  const z = sapma / Math.max(0.05, suruStdDevCR);
  const w = bogaMi
    ? sireShrinkWeight(kizSayisi, H2.FERTILITE)
    : shrinkWeight(tohumlamaSayisi, REPEATABILITY.FERTILITE);
  const guven = bogaMi
    ? calculateSireReliability(kizSayisi, H2.FERTILITE)
    : calculateReliability(tohumlamaSayisi, H2.FERTILITE, REPEATABILITY.FERTILITE);

  return {
    hamDeger: cr,
    cevreselDuzeltme: 0,
    duzeltilmisDeger: cr,
    h2Katsayisi: H2.FERTILITE,
    genetikTahmin: applyHeritability(sapma * w, H2.FERTILITE),
    normalizedSkor: zToScore(z, w),
    guvenilirlik: guven,
    veriSayisi: tohumlamaSayisi,
  };
};

// ─── Doğum Kolaylığı TDİ ────────────────────────────────────────────────────
// Veri: buzağı kayıtlarındaki "doğum değerlendirmesi". Sağlıklı = kolay doğum (1);
// Güç Doğum / Ölü Doğum = zor (0); Düşük doğum kolaylığı özelliği sayılmaz (dışlanır).
// İnek: kendi doğumları (anne). Boğa: yavrularının doğumları (direkt etki, ≥ MIN_BUZAGI_BOGA yavru).
interface DogumSayim { kolay: number; toplam: number }
export interface DogumIndeksi { anne: Map<string, DogumSayim>; baba: Map<string, DogumSayim> }

export const dogumIndeksiOlustur = (hayvanlar: Hayvan[], buzagiKayitlari: BuzagiKaydi[]): DogumIndeksi => {
  const durum = new Map<string, string | undefined>();
  buzagiKayitlari.forEach(b => durum.set(b.hayvanId, b.dogumDegerlendirmesi));
  const anne = new Map<string, DogumSayim>();
  const baba = new Map<string, DogumSayim>();
  const ekle = (m: Map<string, DogumSayim>, kupe: string | undefined, kolay: boolean) => {
    if (!kupe) return;
    const c = m.get(kupe) ?? { kolay: 0, toplam: 0 };
    c.toplam++;
    if (kolay) c.kolay++;
    m.set(kupe, c);
  };
  hayvanlar.forEach(h => {
    const d = durum.get(h.id);
    if (!d || d === 'Düşük') return;
    const kolay = d === 'Sağlıklı';
    ekle(anne, h.anneKupeNo, kolay);
    ekle(baba, h.babaKupeNo, kolay);
  });
  return { anne, baba };
};

/** Grup (dişi) kolay doğum oranı ve fenotipik SS = √(p(1−p)) (p ∈ [0.05, 0.95]) */
export const dogumKolayligiGrupStat = (kupeNolar: string[], idx: DogumIndeksi): { ort: number; sd: number } => {
  let kolay = 0, toplam = 0;
  kupeNolar.forEach(k => {
    const c = idx.anne.get(k);
    if (c) { kolay += c.kolay; toplam += c.toplam; }
  });
  if (toplam === 0) return { ort: 0, sd: 1 };
  const p = Math.max(0.05, Math.min(0.95, kolay / toplam));
  return { ort: p, sd: Math.sqrt(p * (1 - p)) };
};

export const calculateCalvingTDI = (hayvan: Hayvan, idx: DogumIndeksi, suruOrt: number, suruSd: number): SkorDetay => {
  if (!hayvan.kupeNo) return bosSkor(H2.DOGUM_KOLAYLIGI);
  const bogaMi = hayvan.tur === 'Boğa';
  const c = (bogaMi ? idx.baba : idx.anne).get(hayvan.kupeNo);
  if (!c || c.toplam === 0) return bosSkor(H2.DOGUM_KOLAYLIGI);
  if (bogaMi && c.toplam < MIN_BUZAGI_BOGA) return bosSkor(H2.DOGUM_KOLAYLIGI);

  const oran = c.kolay / c.toplam;
  const w = bogaMi
    ? sireShrinkWeight(c.toplam, H2.DOGUM_KOLAYLIGI)
    : shrinkWeight(c.toplam, REPEATABILITY.DOGUM_KOLAYLIGI);
  const guven = bogaMi
    ? calculateSireReliability(c.toplam, H2.DOGUM_KOLAYLIGI)
    : calculateReliability(c.toplam, H2.DOGUM_KOLAYLIGI, REPEATABILITY.DOGUM_KOLAYLIGI);
  const sapma = oran - suruOrt;
  const z = sapma / Math.max(0.05, suruSd);

  return {
    hamDeger: oran,
    cevreselDuzeltme: 0,
    duzeltilmisDeger: oran,
    h2Katsayisi: H2.DOGUM_KOLAYLIGI,
    genetikTahmin: applyHeritability(sapma * w, H2.DOGUM_KOLAYLIGI),
    normalizedSkor: zToScore(z, w),
    guvenilirlik: guven,
    veriSayisi: c.toplam,
  };
};

// ─── Genel TDİ ──────────────────────────────────────────────────────────────
export type TDIOzellik = 'sut' | 'buyume' | 'saglik' | 'ureme' | 'dogum';

export const OZELLIK_ETIKETLERI: Record<TDIOzellik, string> = {
  sut: 'Süt Verimi',
  buyume: 'Büyüme (ADG)',
  saglik: 'Sağlık Direnci',
  ureme: 'Üreme (Fertilite)',
  dogum: 'Doğum Kolaylığı',
};

export interface DokumSatiri {
  anahtar: TDIOzellik;
  etiket: string;
  /** Kullanıcının belirlediği (normalize) ağırlık, 0-1 */
  tanimliAgirlik: number;
  /** Eksik veri çıkarıldıktan sonra fiilî ağırlık, 0-1 (kullanılmıyorsa 0) */
  fiiliAgirlik: number;
  skor: number;
  hamDeger: number;
  duzeltilmisDeger: number;
  /** Genel puana katkı (puan) = skor × fiili ağırlık */
  katki: number;
  guvenilirlik: number;
  veriSayisi: number;
  kullanildi: boolean;
  neden?: string;
}

const cozAgirlikParam = (a: TDIAgirliklari | Isletme): TDIAgirliklari =>
  typeof a === 'string' ? normalizeAgirlik(SABLONLAR[a])! : (normalizeAgirlik(a) ?? normalizeAgirlik(SABLONLAR['Karma'])!);

/**
 * Genel puanın özellik bazlı dökümü. Verisi olmayan (veriSayisi = 0) veya ağırlığı 0 olan
 * özellikler hesaba katılmaz; kalan ağırlıklar yeniden dağıtılır.
 */
export const skorDokumu = (
  skorlar: Partial<Record<TDIOzellik, SkorDetay | undefined>>,
  agirlik: TDIAgirliklari | Isletme
): DokumSatiri[] => {
  const w = cozAgirlikParam(agirlik);
  const anahtarlar: TDIOzellik[] = ['sut', 'buyume', 'saglik', 'ureme', 'dogum'];
  const satirlar: DokumSatiri[] = anahtarlar.map(k => {
    const s = skorlar[k];
    const verisiVar = !!s && s.veriSayisi > 0;
    const kullanildi = verisiVar && w[k] > 0;
    return {
      anahtar: k, etiket: OZELLIK_ETIKETLERI[k], tanimliAgirlik: w[k], fiiliAgirlik: 0,
      skor: s?.normalizedSkor ?? 50, hamDeger: s?.hamDeger ?? 0, duzeltilmisDeger: s?.duzeltilmisDeger ?? 0,
      katki: 0, guvenilirlik: s?.guvenilirlik ?? 0, veriSayisi: s?.veriSayisi ?? 0, kullanildi,
      neden: kullanildi ? undefined : (w[k] <= 0 ? 'Ağırlık 0' : 'Veri yok / yetersiz'),
    };
  });
  const toplamW = satirlar.filter(x => x.kullanildi).reduce((s, x) => s + x.tanimliAgirlik, 0);
  satirlar.forEach(x => {
    if (x.kullanildi && toplamW > 0) {
      x.fiiliAgirlik = x.tanimliAgirlik / toplamW;
      x.katki = x.skor * x.fiiliAgirlik;
    }
  });
  return satirlar;
};

const dokumdenSkorlar = (
  sut: SkorDetay | undefined, buyume: SkorDetay, saglik: SkorDetay, ureme: SkorDetay, dogum?: SkorDetay
) => ({ sut, buyume, saglik, ureme, dogum });

export const calculateOverallTDI = (
  sutSkoru: SkorDetay | undefined,
  buyumeSkoru: SkorDetay,
  saglikSkoru: SkorDetay,
  uremeSkoru: SkorDetay,
  agirlik: TDIAgirliklari | Isletme,
  dogumSkoru?: SkorDetay
): number => {
  const d = skorDokumu(dokumdenSkorlar(sutSkoru, buyumeSkoru, saglikSkoru, uremeSkoru, dogumSkoru), agirlik);
  if (!d.some(x => x.kullanildi)) return 50;
  return d.reduce((s, x) => s + x.katki, 0);
};

/** Genel güvenilirlik (%): katılan özelliklerin fiili ağırlıklı ortalaması; hiç veri yoksa 0. */
export const calculateOverallReliability = (
  sutSkoru: SkorDetay | undefined,
  buyumeSkoru: SkorDetay,
  saglikSkoru: SkorDetay,
  uremeSkoru: SkorDetay,
  agirlik: TDIAgirliklari | Isletme,
  dogumSkoru?: SkorDetay
): number => {
  const d = skorDokumu(dokumdenSkorlar(sutSkoru, buyumeSkoru, saglikSkoru, uremeSkoru, dogumSkoru), agirlik);
  return d.reduce((s, x) => s + x.guvenilirlik * x.fiiliAgirlik, 0);
};
// ─── Pedigri / Inbreeding (Wright — tablo yöntemi / akrabalık katsayısı) ─────
// F(yavru) = akrabalık(baba, anne). Akrabalık katsayısı özyinelemeli hesaplanır:
//   akr(a,a) = 0.5 · (1 + F_a)
//   akr(a,b) = 0.5 · (akr(baba_a, b) + akr(anne_a, b))   (a, b'den genç olan)
// Bu yöntem ortak ataların çift sayımını ve (1+Fa) düzeltmesini doğru ele alır.
// "Genç" olan, pedigri nesil derinliğine göre belirlenir (doğum tarihine bağımlı değil).
interface AncestorNode {
  id: string;
  depth: number;
}

export const getAncestorsWithDepth = (hayvanId: string, hayvanlar: Hayvan[], currentDepth: number = 0, maxDepth: number = 3): AncestorNode[] => {
  if (currentDepth > maxDepth) return [];
  const h = hayvanlar.find(x => x.id === hayvanId);
  if (!h) return [];

  let nodes: AncestorNode[] = [{ id: h.id, depth: currentDepth }];

  if (h.anneKupeNo) {
    const anne = hayvanlar.find(x => x.kupeNo === h.anneKupeNo);
    if (anne) nodes = nodes.concat(getAncestorsWithDepth(anne.id, hayvanlar, currentDepth + 1, maxDepth));
  }
  if (h.babaKupeNo) {
    const baba = hayvanlar.find(x => x.kupeNo === h.babaKupeNo);
    if (baba) nodes = nodes.concat(getAncestorsWithDepth(baba.id, hayvanlar, currentDepth + 1, maxDepth));
  }
  return nodes;
};

export const calculateInbreedingCoeff = (sireId: string | null, damId: string | null, hayvanlar: Hayvan[]): number => {
  if (!sireId || !damId) return 0;

  const byId = new Map<string, Hayvan>();
  const byKupe = new Map<string, Hayvan>();
  hayvanlar.forEach(h => { byId.set(h.id, h); if (h.kupeNo) byKupe.set(h.kupeNo, h); });

  const parentsOf = (id: string): [string | null, string | null] => {
    const h = byId.get(id);
    if (!h) return [null, null];
    const baba = h.babaKupeNo ? byKupe.get(h.babaKupeNo) : undefined;
    const anne = h.anneKupeNo ? byKupe.get(h.anneKupeNo) : undefined;
    // Kendi kendinin atası olamaz (hatalı veri koruması)
    return [baba && baba.id !== id ? baba.id : null, anne && anne.id !== id ? anne.id : null];
  };

  // Nesil derinliği: kurucu = 0; döngü korumalı
  const genMemo = new Map<string, number>();
  const gen = (id: string, stack: Set<string> = new Set()): number => {
    const m = genMemo.get(id);
    if (m !== undefined) return m;
    if (stack.has(id)) return 0; // döngü
    stack.add(id);
    const [s, d] = parentsOf(id);
    const g = (s || d) ? 1 + Math.max(s ? gen(s, stack) : -1, d ? gen(d, stack) : -1) : 0;
    stack.delete(id);
    genMemo.set(id, g);
    return g;
  };

  const kinMemo = new Map<string, number>();
  const F = (id: string): number => {
    const [s, d] = parentsOf(id);
    return s && d ? kin(s, d) : 0;
  };
  const kin = (a: string | null, b: string | null): number => {
    if (!a || !b) return 0;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    const m = kinMemo.get(key);
    if (m !== undefined) return m;

    let result: number;
    if (a === b) {
      result = 0.5 * (1 + F(a));
    } else {
      // Daha genç (nesil derinliği büyük) olanı genişlet
      let x = a, y = b;
      if (gen(x) < gen(y)) { x = b; y = a; }
      const [s, d] = parentsOf(x);
      result = (!s && !d) ? 0 : 0.5 * (kin(s, y) + kin(d, y));
    }
    kinMemo.set(key, result);
    return result;
  };

  return Math.max(0, Math.min(1, kin(sireId, damId)));
};

