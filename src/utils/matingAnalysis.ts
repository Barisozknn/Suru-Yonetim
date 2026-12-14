import type { Hayvan } from '../types';
import { INBREEDING_ESIKLERI } from '../constants/geneticParams';

// ─── Eşleştirme: yavru akrabalı yetiştirme (F) değerlendirmesi ────────────────

export type InbreedingSeviye = 'guvenli' | 'uyari' | 'yuksek';

export interface InbreedingDegerlendirme {
  seviye: InbreedingSeviye;
  baslik: string;
  mesaj: string;
}

/**
 * Tahmini yavru F değerini sınıflar: F < %6,25 güvenli; %6,25–%12,5 uyarı; ≥ %12,5 yüksek
 * (≥ %12,5: yarım kardeş eşleşmesi düzeyi — başka eş önerilir).
 */
export const degerlendirInbreeding = (f: number, pedigriKalitesiDusuk: boolean = false): InbreedingDegerlendirme => {
  const ek = pedigriKalitesiDusuk
    ? ' Pedigri kayıtları eksik olduğu için gerçek akrabalık bu değerden yüksek olabilir.'
    : '';
  if (f >= INBREEDING_ESIKLERI.YUKSEK) {
    return {
      seviye: 'yuksek',
      baslik: 'Yüksek akrabalık',
      mesaj: 'Yavruda akrabalı yetiştirme depresyonu (verim, fertilite ve yaşama gücünde düşüş) ve çekinik kusur riski belirgin biçimde artar. Başka bir eş seçilmesi önerilir.' + ek,
    };
  }
  if (f >= INBREEDING_ESIKLERI.UYARI) {
    return {
      seviye: 'uyari',
      baslik: 'Orta düzey akrabalık',
      mesaj: 'Eşler arasında yakın akrabalık var (örn. kuzenler düzeyi). Mümkünse daha uzak akraba bir eş tercih edin; mecbursanız sonraki eşleştirmelerde akrabalığı artırmayın.' + ek,
    };
  }
  return {
    seviye: 'guvenli',
    baslik: 'Düşük akrabalık',
    mesaj: 'Kayıtlı pedigride yakın bir akrabalık tespit edilmedi.' + ek,
  };
};

// ─── Pedigri veri kalitesi ─────────────────────────────────────────────────

export type KaliteSeviye = 'iyi' | 'orta' | 'dusuk';

export interface PedigriKalitesi {
  /** Nesil bazında (1: anne-baba, 2: büyükanne/baba, 3: ...) bulunan ata oranı */
  nesilTamamlik: number[];
  /** Ortalama tamlık, 0-1 */
  tamlik: number;
  /** Küpe numarası girilmiş ama sürü kaydı olmayan ata sayısı (soy zinciri burada kopuyor) */
  kayitsizReferans: number;
  seviye: KaliteSeviye;
}

export const PEDIGRI_NESIL = 3;

const seviyeOf = (t: number): KaliteSeviye => (t >= 0.75 ? 'iyi' : t >= 0.4 ? 'orta' : 'dusuk');

export const pedigriKalitesiHesapla = (hayvan: Hayvan, hayvanlar: Hayvan[], nesil: number = PEDIGRI_NESIL): PedigriKalitesi => {
  const byKupe = new Map<string, Hayvan>();
  hayvanlar.forEach(h => { if (h.kupeNo) byKupe.set(h.kupeNo, h); });

  const bulunan = new Array(nesil + 1).fill(0) as number[];
  let kayitsiz = 0;

  const yuru = (h: Hayvan, g: number, gorulen: Set<string>) => {
    if (g > nesil || gorulen.has(h.id)) return;
    const yeni = new Set(gorulen).add(h.id); // döngü koruması
    [h.anneKupeNo, h.babaKupeNo].forEach(k => {
      if (!k) return;
      const p = byKupe.get(k);
      if (p && !yeni.has(p.id)) {
        bulunan[g]++;
        yuru(p, g + 1, yeni);
      } else if (!p) {
        kayitsiz++;
      }
    });
  };
  yuru(hayvan, 1, new Set());

  const nesilTamamlik = Array.from({ length: nesil }, (_, i) => Math.min(1, bulunan[i + 1] / Math.pow(2, i + 1)));
  const tamlik = nesilTamamlik.reduce((a, b) => a + b, 0) / nesil;
  return { nesilTamamlik, tamlik, kayitsizReferans: kayitsiz, seviye: seviyeOf(tamlik) };
};

export interface SuruPedigriOzeti {
  hayvanSayisi: number;
  /** Anne ve babası kayıtlı hayvanların oranı (0-1) */
  ikiEbeveynOrani: number;
  ortalamaTamlik: number;
  seviye: KaliteSeviye;
}

export const suruPedigriOzeti = (hayvanlar: Hayvan[]): SuruPedigriOzeti => {
  const aktif = hayvanlar.filter(h => h.durum === 'Aktif');
  if (aktif.length === 0) return { hayvanSayisi: 0, ikiEbeveynOrani: 0, ortalamaTamlik: 0, seviye: 'dusuk' };
  const byKupe = new Set(hayvanlar.map(h => h.kupeNo).filter(Boolean));
  const ikili = aktif.filter(h => h.anneKupeNo && h.babaKupeNo && byKupe.has(h.anneKupeNo) && byKupe.has(h.babaKupeNo)).length;
  const ort = aktif.reduce((s, h) => s + pedigriKalitesiHesapla(h, hayvanlar).tamlik, 0) / aktif.length;
  return { hayvanSayisi: aktif.length, ikiEbeveynOrani: ikili / aktif.length, ortalamaTamlik: ort, seviye: seviyeOf(ort) };
};
