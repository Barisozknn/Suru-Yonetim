import { describe, it, expect } from 'vitest';
import { calculateAnimalProfitability } from '../utils/profitability';
import type { Hayvan, SutKaydi, SaglikOlayi, UremeKaydi, HayvanGunlukYemMaliyeti } from '../types';

describe('calculateAnimalProfitability', () => {
  it('should calculate revenue and costs correctly for an active cow', () => {
    const hayvan: Hayvan = {
      id: 'animal1',
      ciftlikId: 'ciftlik1',
      kupeNo: 'TR123',
      tur: 'İnek',
      irk: 'Holstein',
      dogumTarihi: '2020-01-01',
      cinsiyet: 'Dişi',
      durum: 'Aktif',
      guncelAgirlikKg: 600,
      grupId: null
    };

    const sutKayitlari: SutKaydi[] = [
      { id: '1', hayvanId: 'animal1', ciftlikId: 'ciftlik1', tarih: new Date().toISOString(), ogun: 'Sabah', litre: 15 },
      { id: '2', hayvanId: 'animal1', ciftlikId: 'ciftlik1', tarih: new Date().toISOString(), ogun: 'Akşam', litre: 15 }
    ];

    const saglikOlaylari: SaglikOlayi[] = [
      { id: '1', hayvanId: 'animal1', ciftlikId: 'ciftlik1', tarih: new Date().toISOString(), tur: 'İlaç', maliyet: 500, aciklama: 'Tedavi', arinmaSuresiGun: 0 }
    ];

    const uremeKayitlari: UremeKaydi[] = [
      { id: '1', hayvanId: 'animal1', ciftlikId: 'ciftlik1', tarih: new Date().toISOString(), tur: 'Doğum', maliyet: 200 }
    ];

    const hayvanGunlukYemMaliyetleri: HayvanGunlukYemMaliyeti[] = [
      { id: '1', ciftlikId: 'ciftlik1', hayvanId: 'animal1', tarih: new Date().toISOString(), maliyet: 100 }
    ];

    const result = calculateAnimalProfitability(
      hayvan,
      sutKayitlari,
      saglikOlaylari,
      uremeKayitlari,
      [],
      [],
      20, // Süt fiyatı
      10000, // Buzağı fiyatı
      { 'İnek': 200 }, // Canlı kilo fiyatları
      hayvanGunlukYemMaliyetleri
    );

    // Revenue: (30L * 20) = 600 Milk, 1 * 10000 = 10000 Calf, 600 * 200 = 120000 Meat -> Total 130600
    expect(result.details.milkRevenue).toBe(600);
    expect(result.details.calfRevenue).toBe(10000);
    expect(result.details.meatRevenue).toBe(120000);
    expect(result.totalRevenue).toBe(130600);

    // Costs: 123000 (Feed: 1 record + 1229 missing days * 100) + 500 (Health) + 200 (Repro) -> Total 123700
    expect(result.details.feedCost).toBe(123000);
    expect(result.details.healthCost).toBe(500);
    expect(result.details.reproCost).toBe(200);
    expect(result.totalCost).toBe(123700);

    // Net Profit: 130600 - 123700 = 6900
    expect(result.netProfit).toBe(6900);
    
    // ROI: (6900 / 123700) * 100 = 5.578%
    expect(result.roi).toBeCloseTo(5.578, 2);
  });

  it('should include purchaseCost in totalCost and use actual sale price when sold', () => {
    const purchasedAnimal: Hayvan = {
      id: 'animal2',
      ciftlikId: 'ciftlik1',
      kupeNo: 'TR999',
      tur: 'Dana',
      irk: 'Simmental',
      dogumTarihi: '2025-01-01',
      ciftligeGelisTarihi: '2025-06-01',
      cinsiyet: 'Erkek',
      durum: 'Satıldı',
      guncelAgirlikKg: 400,
      grupId: null,
      satinAlindiMi: true,
      alisFiyati: 50000,
      alisTarihi: '2025-06-01',
      satisFiyati: 110000,
      satisTarihi: '2026-01-01'
    };

    const saglikOlaylari: SaglikOlayi[] = [
      { id: 's1', hayvanId: 'animal2', ciftlikId: 'ciftlik1', tarih: '2025-07-01', tur: 'Aşı', maliyet: 1000, aciklama: 'Aşı', arinmaSuresiGun: 0 }
    ];

    const hayvanGunlukYemMaliyetleri: HayvanGunlukYemMaliyeti[] = [
      { id: 'f1', ciftlikId: 'ciftlik1', hayvanId: 'animal2', tarih: '2025-06-02', maliyet: 9000 }
    ];

    const result = calculateAnimalProfitability(
      purchasedAnimal,
      [],
      saglikOlaylari,
      [],
      [],
      [],
      20,
      10000,
      { 'Dana': 250 },
      hayvanGunlukYemMaliyetleri
    );

    // Revenue uses actual sale price (110000) instead of 400 * 250 = 100000
    expect(result.details.meatRevenue).toBe(110000);
    expect(result.totalRevenue).toBe(110000);

    // Costs: 50000 (Purchase) + 9000 (Feed) + 1000 (Health) = 60000
    expect(result.details.purchaseCost).toBe(50000);
    expect(result.totalCost).toBe(60000);
    expect(result.netProfit).toBe(50000);
    expect(result.roi).toBeCloseTo((50000 / 60000) * 100, 2);
  });
});
