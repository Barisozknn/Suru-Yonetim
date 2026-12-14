/**
 * TDİ özellik ağırlıkları ve seçim hedefi şablonları.
 * Ağırlıklar tahmini/yönetsel tercihlerdir (ekonomik değerden türetilmemiştir);
 * kullanıcı ayarlayabilir. Kullanımda toplamı 1'e normalize edilir.
 */

export type Isletme = 'Süt' | 'Besi' | 'Karma';

export interface TDIAgirliklari {
  sut: number;
  buyume: number;
  saglik: number;
  ureme: number;
  dogum: number;
}

export type SablonAdi = Isletme | 'Fertilite odaklı' | 'Dayanıklılık odaklı' | 'Özel';

export interface TDIAyar {
  sablon: SablonAdi;
  ozel: TDIAgirliklari;
}

export const SABLONLAR: Record<Exclude<SablonAdi, 'Özel'>, TDIAgirliklari> = {
  'Süt':                 { sut: 0.45, buyume: 0.15, saglik: 0.15, ureme: 0.20, dogum: 0.05 },
  'Besi':                { sut: 0.00, buyume: 0.70, saglik: 0.20, ureme: 0.05, dogum: 0.05 },
  'Karma':               { sut: 0.28, buyume: 0.28, saglik: 0.19, ureme: 0.20, dogum: 0.05 },
  'Fertilite odaklı':    { sut: 0.30, buyume: 0.10, saglik: 0.15, ureme: 0.40, dogum: 0.05 },
  'Dayanıklılık odaklı': { sut: 0.25, buyume: 0.10, saglik: 0.35, ureme: 0.25, dogum: 0.05 },
};

export const SABLON_ADLARI: SablonAdi[] = [
  'Süt', 'Besi', 'Karma', 'Fertilite odaklı', 'Dayanıklılık odaklı', 'Özel',
];

const ANAHTARLAR: (keyof TDIAgirliklari)[] = ['sut', 'buyume', 'saglik', 'ureme', 'dogum'];

/** Negatif/NaN değerleri temizler ve toplamı 1 yapar; hepsi sıfırsa null döner */
export const normalizeAgirlik = (a: TDIAgirliklari): TDIAgirliklari | null => {
  const temiz = {} as TDIAgirliklari;
  let toplam = 0;
  ANAHTARLAR.forEach(k => {
    const v = Number.isFinite(a[k]) ? Math.max(0, a[k]) : 0;
    temiz[k] = v;
    toplam += v;
  });
  if (toplam <= 0) return null;
  ANAHTARLAR.forEach(k => { temiz[k] = temiz[k] / toplam; });
  return temiz;
};

/** Kullanıcı ayarı (yoksa işletme tipine göre varsayılan) → normalize edilmiş ağırlıklar */
export const cozAgirlik = (ayar: TDIAyar | undefined, isletme: Isletme): TDIAgirliklari => {
  const varsayilan = normalizeAgirlik(SABLONLAR[isletme])!;
  if (!ayar) return varsayilan;
  if (ayar.sablon === 'Özel') return normalizeAgirlik(ayar.ozel) ?? varsayilan;
  return normalizeAgirlik(SABLONLAR[ayar.sablon]) ?? varsayilan;
};
