/**
 * Performans Ä°ndeksi (TDÄ°) parametreleri â€” tek noktadan yÃ¶netim.
 *
 * Etiketler:
 *  - 'literatÃ¼r' : yayÄ±nlanmÄ±ÅŸ aralÄ±klarla uyumlu tipik deÄŸer
 *  - 'tahmini'   : kaynaÄŸÄ± doÄŸrulanmamÄ±ÅŸ / uygulama varsayÄ±mÄ± (ileride sÃ¼rÃ¼ verisinden kalibre edilmeli)
 */

/** KalÄ±tÄ±m dereceleri (hÂ²) â€” literatÃ¼r tipik deÄŸerleri */
export const H2 = {
  SUT_VERIMI: 0.30,  // literatÃ¼r (0.25â€“0.35)
  BUYUME_ADG: 0.40,  // literatÃ¼r (0.30â€“0.45)
  FERTILITE: 0.05,   // literatÃ¼r (0.01â€“0.05)
  SAGLIK: 0.04,      // literatÃ¼r (mastitis vb. 0.02â€“0.05)
  DOGUM_KOLAYLIGI: 0.10, // literatür (direkt etki 0.05-0.15)
} as const;

/** Irk bazlÄ± doÄŸum aÄŸÄ±rlÄ±ÄŸÄ± referansÄ± (kg) â€” tahmini */
export const DOGUM_AGIRLIGI_REF: Record<string, number> = {
  'Holstein': 42, 'Simental': 46, 'Simmental': 46,
  'Jersey': 25, 'Ayrshire': 35, 'Montofon': 44,
  'Esmer': 42, 'Brown Swiss': 42, 'Angus': 35,
};
export const DOGUM_AGIRLIGI_VARSAYILAN = 38;

/** SaÄŸlÄ±k indeksi (HSI) ceza puanlarÄ± â€” tahmini (uygulama varsayÄ±mÄ±) */
export const HSI_CEZA: Record<string, number> = {
  MUAYENE_HASTALIK: 15,
  OPERASYON: 20,
  ILAC: 5,
  MUAYENE_RUTIN: 1,
  DIGER: 2,
  ASI: 0,
};
/** YÄ±llÄ±k zaman azalmasÄ± sabiti â€” tahmini */
export const SAGLIK_DECAY_K = 0.2;

/** AylÄ±k sÃ¼t verimi mevsim katsayÄ±larÄ± (TÃ¼rkiye, sÄ±cak stres) â€” tahmini */
export const SEZON_DUZELTME: Record<number, number> = {
  1: 1.04, 2: 1.03, 3: 1.01, 4: 1.00, 5: 0.99, 6: 0.96,
  7: 0.93, 8: 0.93, 9: 0.97, 10: 1.00, 11: 1.02, 12: 1.03,
};

/** Laktasyon sÄ±rasÄ± dÃ¼zeltme katsayÄ±larÄ± (4. laktasyon = 1.00) â€” tahmini */
export const LAKTASYON_DUZELTME = { 1: 1.25, 2: 1.12, 3: 1.05, 4: 1.00, '5+': 1.03 } as const;

/** AkrabalÄ± yetiÅŸtirme (F) uyarÄ± eÅŸikleri */
export const INBREEDING_ESIKLERI = { UYARI: 0.0625, YUKSEK: 0.125 } as const;


/**
 * Tekrarlanabilirlik (t): aynı hayvanın tekrarlı ölçümleri arası korelasyon.
 * Küçülme (shrinkage) ve güvenilirlik hesabında kullanılır — literatür aralığı, tahmini.
 */
export const REPEATABILITY = {
  SUT_VERIMI: 0.60,
  BUYUME_ADG: 0.35,
  SAGLIK: 0.10,
  FERTILITE: 0.10,
  DOGUM_KOLAYLIGI: 0.10,
} as const;

/** z-skoru kırpma sınırı (uç değerlerin etkisini sınırlar) */
export const Z_MAKS = 3;
/** Bu sayının altındaki gruplarda ortalama/SS yerine medyan/MAD kullanılır */
export const KUCUK_SURU_ESIK = 10;
/** Karşılaştırma grubu için asgari hayvan sayısı (altında bir üst gruba düşülür) */
export const MIN_GRUP_BOYUTU = 5;
/** Genel güvenilirlik (%) bu değerin altındaysa "yetersiz veri" — tahmini eşik */
export const DUSUK_GUVENILIRLIK_ESIK = 20;

// ─── Faz 3: ölçüm kalitesi parametreleri (hepsi TAHMİNİ, sürü verisiyle kalibre edilmeli) ───

/** Süt: bir hayvanın skoru için asgari farklı ölçüm günü */
export const MIN_SUT_GUN = 3;
/** Süt: boğa değerlendirmesi için asgari (yeterli verili) kız sayısı */
export const MIN_KIZ_SUT = 3;
/** Fertilite: boğa değerlendirmesi için asgari (değerlendirilmiş tohumlamalı) kız sayısı */
export const MIN_KIZ_FERTILITE = 5;
/** Wood laktasyon eğrisi y = a·t^b·e^(−c·t) şekil parametreleri (Holstein tipik, tahmini) */
export const WOOD = { B: 0.20, C: 0.0030, DIM_MIN: 5, DIM_MAKS: 305, FAKTOR_MIN: 0.6, FAKTOR_MAKS: 1.3 } as const;
/** DIM bu değeri aşarsa doğum kaydı eksik/eski sayılır (laktasyon bilinmiyor) */
export const DIM_GECERLI_MAKS = 500;

/** ADG: iki tartım arası asgari gün; altında ADG güvenilmez */
export const MIN_ADG_ARALIK_GUN = 30;

/** Sağlık: olay yükü bu referans süreye (yıl) göre normalize edilir; maruz kalma [0.5, 5] yıla kırpılır */
export const SAGLIK_REFERANS_YIL = 2;
export const SAGLIK_MARUZ_MIN_YIL = 0.5;
export const SAGLIK_MARUZ_MAKS_YIL = 5;
/** Sağlık skoru için grupta asgari sağlık kaydı olan hayvan sayısı */
export const MIN_SAGLIK_KAYITLI_HAYVAN = 3;

/** Fertilite: tohumlamadan sonuca azami gün (gebelik kontrolü / doğum) */
export const SONUC_PENCERESI_GUN = { GEBELIK_KONTROL: 120, DOGUM: 320 } as const;

/** Doğum kolaylığı: boğa (direkt etki) için asgari buzağı sayısı */
export const MIN_BUZAGI_BOGA = 5;
