import type { Hayvan, SutKaydi, AgirlikKaydi, SaglikOlayi, UremeKaydi, BuzagiKaydi, SkorDetay } from '../types';
import type { TDIAgirliklari, Isletme } from './tdiWeights';
import { MIN_GRUP_BOYUTU, DUSUK_GUVENILIRLIK_ESIK, MIN_SAGLIK_KAYITLI_HAYVAN, H2 } from '../constants/geneticParams';
import {
  calculateMilkTDI, calculateGrowthTDI, calculateHealthTDI, calculateFertilityTDI,
  calculateOverallTDI, calculateOverallReliability, bosSkor,
  calculateCalvingTDI, dogumIndeksiOlustur, dogumKolayligiGrupStat, skorDokumu,
  type DokumSatiri,
  calcHerdMilkAvg, calcHerdMilkStdDev, calcHerdADGAvg, calcHerdADGStdDev,
  calcHerdHealthAvg, calcHerdHealthStdDev, calcHerdFertilityAvg, calcHerdFertilityStdDev,
} from './geneticScoring';

export interface TDIVeri {
  hayvanlar: Hayvan[];
  sutKayitlari: SutKaydi[];
  agirlikKayitlari: AgirlikKaydi[];
  saglikOlaylari: SaglikOlayi[];
  uremeKayitlari: UremeKaydi[];
  buzagiKayitlari?: BuzagiKaydi[];
}

export interface TDISonuc {
  sutSkoru: SkorDetay;
  buyumeSkoru: SkorDetay;
  saglikSkoru: SkorDetay;
  uremeSkoru: SkorDetay;
  dogumSkoru: SkorDetay;
  /** Genel puanın özellik bazlı dökümü */
  dokum: DokumSatiri[];
  overall: number;
  /** Genel güvenilirlik (%) */
  guvenilirlik: number;
  /** Güvenilirlik eşiğin altındaysa false ("yetersiz veri") */
  yeterliVeri: boolean;
  /** Kullanılan karşılaştırma grubu açıklaması */
  grupAciklama: string;
}

/**
 * Karşılaştırma grubu: aynı ırk + cinsiyet; yeterli sayıda hayvan yoksa
 * aynı cinsiyet, o da yetersizse tüm sürü.
 */
export const getKarsilastirmaGrubu = (
  hayvan: Hayvan, hayvanlar: Hayvan[], cinsiyet: string = hayvan.cinsiyet
): { grup: Hayvan[]; aciklama: string } => {
  const ircCins = hayvanlar.filter(h => h.irk === hayvan.irk && h.cinsiyet === cinsiyet);
  if (ircCins.length >= MIN_GRUP_BOYUTU) return { grup: ircCins, aciklama: `${hayvan.irk} ${cinsiyet}` };
  const cins = hayvanlar.filter(h => h.cinsiyet === cinsiyet);
  if (cins.length >= MIN_GRUP_BOYUTU) return { grup: cins, aciklama: `Tüm ${cinsiyet}` };
  return { grup: hayvanlar, aciklama: 'Tüm sürü' };
};

interface GrupStat { ort: number; sd: number }

/**
 * Bir sürü verisi için TDİ değerlendiricisi üretir. Grup istatistikleri önbelleğe alınır.
 * Süt/fertilite: aynı ırkın dişileriyle (boğalar için de, kızları dişidir) karşılaştırılır.
 * Büyüme/sağlık: aynı ırk + cinsiyet grubuyla karşılaştırılır.
 */
export const createTDIEvaluator = (veri: TDIVeri, agirlik: TDIAgirliklari | Isletme) => {
  const { hayvanlar, sutKayitlari, agirlikKayitlari, saglikOlaylari, uremeKayitlari } = veri;
  const cache = new Map<string, GrupStat>();
  const dogumIdx = dogumIndeksiOlustur(hayvanlar, veri.buzagiKayitlari ?? []);

  const memo = (key: string, fn: () => GrupStat): GrupStat => {
    let v = cache.get(key);
    if (!v) { v = fn(); cache.set(key, v); }
    return v;
  };

  const idSet = (g: Hayvan[]) => new Set(g.map(h => h.id));

  return (hayvan: Hayvan): TDISonuc => {
    const disiGrup = getKarsilastirmaGrubu(hayvan, hayvanlar, 'Dişi');
    const kendiGrup = getKarsilastirmaGrubu(hayvan, hayvanlar);
    const dKey = `D|${disiGrup.aciklama}`;
    const kKey = `K|${kendiGrup.aciklama}`;

    const sut = memo(`sut|${dKey}`, () => {
      const ids = idSet(disiGrup.grup);
      const rec = sutKayitlari.filter(r => ids.has(r.hayvanId));
      const ure = uremeKayitlari.filter(r => ids.has(r.hayvanId));
      const ort = calcHerdMilkAvg(rec, ure);
      return { ort, sd: calcHerdMilkStdDev(rec, ort, ure) };
    });
    const ureme = memo(`ureme|${dKey}`, () => {
      const ids = idSet(disiGrup.grup);
      const rec = uremeKayitlari.filter(r => ids.has(r.hayvanId));
      const ort = calcHerdFertilityAvg(rec);
      return { ort, sd: calcHerdFertilityStdDev(rec, disiGrup.grup, ort) };
    });
    const dogumStat = memo(`dogum|${dKey}`, () => dogumKolayligiGrupStat(disiGrup.grup.map(h => h.kupeNo), dogumIdx));
    const adg = memo(`adg|${kKey}`, () => {
      const ids = idSet(kendiGrup.grup);
      const rec = agirlikKayitlari.filter(r => ids.has(r.hayvanId));
      const ort = calcHerdADGAvg(rec, kendiGrup.grup);
      return { ort, sd: calcHerdADGStdDev(rec, kendiGrup.grup, ort) };
    });
    const saglik = memo(`saglik|${kKey}`, () => {
      const ids = idSet(kendiGrup.grup);
      const rec = saglikOlaylari.filter(r => ids.has(r.hayvanId));
      const ort = calcHerdHealthAvg(rec, kendiGrup.grup);
      return { ort, sd: calcHerdHealthStdDev(rec, kendiGrup.grup, ort) };
    });
    // Kayıt disiplini: grupta yeterli sayıda sağlık kaydı olan hayvan yoksa sağlık skoru devre dışı
    const saglikKayitliSayisi = memo(`saglikN|${kKey}`, () => {
      const ids = new Set(saglikOlaylari.map(r => r.hayvanId));
      return { ort: kendiGrup.grup.filter(h => ids.has(h.id)).length, sd: 0 };
    }).ort;

    const sutSkoru = calculateMilkTDI(hayvan, sutKayitlari, sut.ort, sut.sd, hayvanlar, uremeKayitlari);
    const buyumeSkoru = calculateGrowthTDI(hayvan, agirlikKayitlari, adg.ort, adg.sd);
    const saglikSkoru = saglikKayitliSayisi >= MIN_SAGLIK_KAYITLI_HAYVAN
      ? calculateHealthTDI(hayvan, saglikOlaylari, saglik.ort, saglik.sd)
      : bosSkor(H2.SAGLIK);
    const uremeSkoru = calculateFertilityTDI(hayvan, uremeKayitlari, ureme.ort, ureme.sd, hayvanlar);

    const dogumSkoru = calculateCalvingTDI(hayvan, dogumIdx, dogumStat.ort, dogumStat.sd);

    const overall = calculateOverallTDI(sutSkoru, buyumeSkoru, saglikSkoru, uremeSkoru, agirlik, dogumSkoru);
    const guvenilirlik = calculateOverallReliability(sutSkoru, buyumeSkoru, saglikSkoru, uremeSkoru, agirlik, dogumSkoru);
    const dokum = skorDokumu({ sut: sutSkoru, buyume: buyumeSkoru, saglik: saglikSkoru, ureme: uremeSkoru, dogum: dogumSkoru }, agirlik);

    return {
      sutSkoru, buyumeSkoru, saglikSkoru, uremeSkoru, dogumSkoru, dokum, overall, guvenilirlik,
      yeterliVeri: guvenilirlik >= DUSUK_GUVENILIRLIK_ESIK,
      grupAciklama: kendiGrup.aciklama,
    };
  };
};
