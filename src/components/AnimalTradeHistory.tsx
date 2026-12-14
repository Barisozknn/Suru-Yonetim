import React, { useMemo, useState } from 'react';
import { useLiveFarmQuery } from '../hooks/useLiveFarmQuery';
import { db } from '../lib/db';
import {
  ArrowLeftRight,
  Search,
  ShoppingCart,
  Tag,
  Calendar,
  TrendingUp,
  TrendingDown,
  Wallet,
  X,
  Clock
} from 'lucide-react';
import type { Hayvan } from '../types';

type PeriodFilter = 'this_month' | 'last_6_months' | 'last_1_year' | 'custom';
type TradeTypeFilter = 'all' | 'alis' | 'satis';

interface TradeRecord {
  id: string;
  hayvanId: string;
  kupeNo: string;
  tur: Hayvan['tur'];
  irk: string;
  durum: Hayvan['durum'];
  tip: 'Alış' | 'Satış';
  tarih: string;
  tutar: number;
}

const formatMoney = (val: number) =>
  new Intl.NumberFormat('tr-TR', {
    style: 'currency',
    currency: 'TRY',
    maximumFractionDigits: 0
  }).format(val);

const formatDate = (dateStr?: string) => {
  if (!dateStr) return '-';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('tr-TR');
};

const getTodayStr = () => new Date().toISOString().split('T')[0];

const getMonthStartStr = () => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1).toISOString().split('T')[0];
};

const AnimalTradeHistory: React.FC = () => {
  const hayvanlar = useLiveFarmQuery(() => db.hayvanlar.toArray()) || [];

  // Küpe No arama & seçili hayvan durumu
  const [kupeSearch, setKupeSearch] = useState('');
  const [selectedAnimalId, setSelectedAnimalId] = useState<string>('');
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);

  // Dönem & işlem tipi filtreleri
  const [periodFilter, setPeriodFilter] = useState<PeriodFilter>('this_month');
  const [typeFilter, setTypeFilter] = useState<TradeTypeFilter>('all');
  const [customStartDate, setCustomStartDate] = useState<string>(getMonthStartStr());
  const [customEndDate, setCustomEndDate] = useState<string>(getTodayStr());

  // Arama sonuçları
  const matchingAnimals = useMemo(() => {
    const q = kupeSearch.trim().toLocaleLowerCase('tr-TR');
    if (!q) return hayvanlar.slice(0, 30);
    return hayvanlar.filter(
      (h) =>
        h.kupeNo.toLocaleLowerCase('tr-TR').includes(q) ||
        h.irk.toLocaleLowerCase('tr-TR').includes(q) ||
        h.tur.toLocaleLowerCase('tr-TR').includes(q)
    );
  }, [hayvanlar, kupeSearch]);

  // Seçili hayvan (explicit seçim veya tam küpe no eşleşmesi)
  const selectedAnimal = useMemo(() => {
    if (selectedAnimalId) {
      return hayvanlar.find((h) => h.id === selectedAnimalId) || null;
    }
    const q = kupeSearch.trim().toLocaleLowerCase('tr-TR');
    if (!q) return null;
    return hayvanlar.find((h) => h.kupeNo.toLocaleLowerCase('tr-TR') === q) || null;
  }, [hayvanlar, selectedAnimalId, kupeSearch]);

  // Tüm alış ve satış kayıtlarını tek listede birleştir
  const allTrades = useMemo<TradeRecord[]>(() => {
    const list: TradeRecord[] = [];
    hayvanlar.forEach((h) => {
      const alisTarihi = h.alisTarihi || h.ciftligeGelisTarihi;
      if (h.satinAlindiMi && alisTarihi) {
        list.push({
          id: `${h.id}-alis`,
          hayvanId: h.id,
          kupeNo: h.kupeNo,
          tur: h.tur,
          irk: h.irk,
          durum: h.durum,
          tip: 'Alış',
          tarih: alisTarihi,
          tutar: h.alisFiyati || 0
        });
      }
      if (h.durum === 'Satıldı' && h.satisTarihi) {
        list.push({
          id: `${h.id}-satis`,
          hayvanId: h.id,
          kupeNo: h.kupeNo,
          tur: h.tur,
          irk: h.irk,
          durum: h.durum,
          tip: 'Satış',
          tarih: h.satisTarihi,
          tutar: h.satisFiyati || 0
        });
      }
    });
    return list.sort((a, b) => new Date(b.tarih).getTime() - new Date(a.tarih).getTime());
  }, [hayvanlar]);

  // Seçili dönem aralığı hesaplama
  const dateRange = useMemo(() => {
    const now = new Date();
    const end = new Date(now);
    end.setHours(23, 59, 59, 999);

    if (periodFilter === 'this_month') {
      const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
      return { start, end };
    }
    if (periodFilter === 'last_6_months') {
      const start = new Date(now);
      start.setMonth(start.getMonth() - 6);
      start.setHours(0, 0, 0, 0);
      return { start, end };
    }
    if (periodFilter === 'last_1_year') {
      const start = new Date(now);
      start.setFullYear(start.getFullYear() - 1);
      start.setHours(0, 0, 0, 0);
      return { start, end };
    }

    // custom
    const start = customStartDate ? new Date(`${customStartDate}T00:00:00`) : new Date(0);
    const customEnd = customEndDate ? new Date(`${customEndDate}T23:59:59.999`) : end;
    return { start, end: customEnd };
  }, [periodFilter, customStartDate, customEndDate]);

  // Dönem ve tipe göre filtrelenmiş kayıtlar
  const periodTrades = useMemo(() => {
    return allTrades.filter((t) => {
      const d = new Date(t.tarih);
      if (isNaN(d.getTime())) return false;
      return d >= dateRange.start && d <= dateRange.end;
    });
  }, [allTrades, dateRange]);

  const displayedTrades = useMemo(() => {
    if (typeFilter === 'alis') return periodTrades.filter((t) => t.tip === 'Alış');
    if (typeFilter === 'satis') return periodTrades.filter((t) => t.tip === 'Satış');
    return periodTrades;
  }, [periodTrades, typeFilter]);

  // Dönem özet KPI'ları
  const summary = useMemo(() => {
    const alislar = periodTrades.filter((t) => t.tip === 'Alış');
    const satislar = periodTrades.filter((t) => t.tip === 'Satış');
    const toplamAlisTutar = alislar.reduce((acc, t) => acc + t.tutar, 0);
    const toplamSatisTutar = satislar.reduce((acc, t) => acc + t.tutar, 0);
    return {
      alisAdet: alislar.length,
      satisAdet: satislar.length,
      toplamAlisTutar,
      toplamSatisTutar,
      netDenge: toplamSatisTutar - toplamAlisTutar
    };
  }, [periodTrades]);

  // Seçili hayvan için alış-satış özet hesapları
  const selectedAnimalSummary = useMemo(() => {
    if (!selectedAnimal) return null;
    const hasPurchase = !!selectedAnimal.satinAlindiMi;
    const purchasePrice = hasPurchase ? (selectedAnimal.alisFiyati || 0) : null;
    const purchaseDate = hasPurchase ? (selectedAnimal.alisTarihi || selectedAnimal.ciftligeGelisTarihi) : undefined;

    const hasSale = selectedAnimal.durum === 'Satıldı';
    const salePrice = hasSale ? (selectedAnimal.satisFiyati || 0) : null;
    const saleDate = hasSale ? selectedAnimal.satisTarihi : undefined;

    let netDiff: number | null = null;
    if (hasPurchase && hasSale && purchasePrice !== null && salePrice !== null) {
      netDiff = salePrice - purchasePrice;
    }

    let stayDays: number | null = null;
    const startRef = purchaseDate || selectedAnimal.ciftligeGelisTarihi || selectedAnimal.dogumTarihi;
    if (startRef) {
      const startD = new Date(startRef);
      const endD = hasSale && saleDate ? new Date(saleDate) : (selectedAnimal.olumTarihi ? new Date(selectedAnimal.olumTarihi) : new Date());
      if (!isNaN(startD.getTime()) && !isNaN(endD.getTime())) {
        stayDays = Math.max(0, Math.round((endD.getTime() - startD.getTime()) / (1000 * 60 * 60 * 24)));
      }
    }

    return { hasPurchase, purchasePrice, purchaseDate, hasSale, salePrice, saleDate, netDiff, stayDays };
  }, [selectedAnimal]);

  const handleSelectAnimal = (h: Hayvan) => {
    setSelectedAnimalId(h.id);
    setKupeSearch(h.kupeNo);
    setIsDropdownOpen(false);
  };

  const handleClearSearch = () => {
    setSelectedAnimalId('');
    setKupeSearch('');
    setIsDropdownOpen(false);
  };

  return (
    <div className="space-y-6 mt-4">
      {/* BÖLÜM 1: Küpe No ile Hayvan Alış-Satış Geçmiş Özeti */}
      <div className="bg-white dark:bg-gray-800 p-6 rounded-2xl shadow-sm border border-earth-200 dark:border-gray-700 space-y-5">
        <div className="flex items-center space-x-3">
          <div className="p-2.5 bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400 rounded-xl">
            <Search className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-earth-900 dark:text-gray-100">Küpe No ile Hayvan Alış-Satış Özeti</h2>
            <p className="text-xs text-earth-500 dark:text-gray-400">
              Küpe numarasını girerek ilgili hayvanın alış ve satış geçmişini tek bakışta inceleyin
            </p>
          </div>
        </div>

        <div className="relative">
          <div className="flex items-center border border-earth-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-700 focus-within:ring-2 focus-within:ring-nature-500 overflow-hidden">
            <Search className="w-4 h-4 text-earth-400 ml-3 flex-shrink-0" />
            <input
              type="text"
              value={kupeSearch}
              onFocus={() => setIsDropdownOpen(true)}
              onBlur={() => setTimeout(() => setIsDropdownOpen(false), 180)}
              onChange={(e) => {
                setKupeSearch(e.target.value);
                setSelectedAnimalId('');
                setIsDropdownOpen(true);
              }}
              placeholder="Küpe numarası girin veya seçin (örn: TR-...)"
              className="w-full p-3 text-sm bg-transparent dark:text-white outline-none font-medium"
            />
            {kupeSearch && (
              <button
                type="button"
                onClick={handleClearSearch}
                className="p-2 mr-1 text-earth-400 hover:text-red-500 transition"
                title="Temizle"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {isDropdownOpen && (
            <div className="absolute z-20 mt-1 w-full bg-white dark:bg-gray-800 border border-earth-200 dark:border-gray-700 rounded-xl shadow-lg max-h-60 overflow-y-auto">
              {matchingAnimals.length === 0 ? (
                <div className="p-3 text-sm text-earth-500 dark:text-gray-400 text-center">
                  Eşleşen hayvan bulunamadı.
                </div>
              ) : (
                matchingAnimals.map((h) => (
                  <div
                    key={h.id}
                    onMouseDown={() => handleSelectAnimal(h)}
                    className={`p-3 hover:bg-earth-50 dark:hover:bg-gray-700 cursor-pointer text-sm border-b last:border-b-0 border-earth-100 dark:border-gray-700 flex items-center justify-between ${
                      selectedAnimal?.id === h.id ? 'bg-nature-50 dark:bg-nature-900/30' : ''
                    }`}
                  >
                    <div className="flex items-center space-x-2">
                      <span className="font-bold text-earth-900 dark:text-gray-100">{h.kupeNo}</span>
                      <span className="text-xs text-earth-500 dark:text-gray-400">
                        {h.tur} • {h.irk}
                      </span>
                    </div>
                    <div className="flex items-center space-x-1.5">
                      {h.satinAlindiMi && (
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300">
                          Satın Alındı
                        </span>
                      )}
                      <span
                        className={`text-[11px] font-bold px-2 py-0.5 rounded ${
                          h.durum === 'Aktif'
                            ? 'bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300'
                            : h.durum === 'Satıldı'
                            ? 'bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300'
                            : 'bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300'
                        }`}
                      >
                        {h.durum}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        {/* Seçili Hayvan Özet Kartı */}
        {selectedAnimal && selectedAnimalSummary ? (
          <div className="bg-earth-50/70 dark:bg-gray-900/50 rounded-2xl p-5 border border-earth-200 dark:border-gray-700 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-earth-200 dark:border-gray-700">
              <div>
                <div className="flex items-center space-x-2">
                  <span className="text-xl font-black text-earth-900 dark:text-white">{selectedAnimal.kupeNo}</span>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
                      selectedAnimal.durum === 'Aktif'
                        ? 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300'
                        : selectedAnimal.durum === 'Satıldı'
                        ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300'
                        : 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
                    }`}
                  >
                    {selectedAnimal.durum}
                  </span>
                </div>
                <p className="text-sm text-earth-500 dark:text-gray-400 mt-0.5">
                  {selectedAnimal.tur} • {selectedAnimal.irk} • {selectedAnimal.cinsiyet}
                </p>
              </div>
              {selectedAnimalSummary.stayDays !== null && (
                <div className="flex items-center space-x-1.5 text-xs font-semibold text-earth-600 dark:text-gray-300 bg-white dark:bg-gray-800 px-3 py-1.5 rounded-lg border border-earth-200 dark:border-gray-700">
                  <Clock className="w-3.5 h-3.5 text-nature-600" />
                  <span>İşletmede Kalma: {selectedAnimalSummary.stayDays} gün</span>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {/* Alış Kartı */}
              <div className="bg-white dark:bg-gray-800 p-4 rounded-xl border border-amber-200 dark:border-amber-800/40">
                <div className="flex items-center space-x-2 text-amber-700 dark:text-amber-400 text-xs font-bold uppercase mb-1">
                  <ShoppingCart className="w-4 h-4" />
                  <span>Alış Bilgisi</span>
                </div>
                {selectedAnimalSummary.hasPurchase ? (
                  <>
                    <p className="text-2xl font-black text-red-600 dark:text-red-400">
                      -{formatMoney(selectedAnimalSummary.purchasePrice || 0)}
                    </p>
                    <p className="text-xs text-earth-500 dark:text-gray-400 mt-1">
                      Tarih: {formatDate(selectedAnimalSummary.purchaseDate)}
                    </p>
                  </>
                ) : (
                  <p className="text-sm font-semibold text-earth-500 dark:text-gray-400 mt-2">
                    İşletmede doğdu / alış kaydı yok
                  </p>
                )}
              </div>

              {/* Satış Kartı */}
              <div className="bg-white dark:bg-gray-800 p-4 rounded-xl border border-blue-200 dark:border-blue-800/40">
                <div className="flex items-center space-x-2 text-blue-700 dark:text-blue-400 text-xs font-bold uppercase mb-1">
                  <Tag className="w-4 h-4" />
                  <span>Satış Bilgisi</span>
                </div>
                {selectedAnimalSummary.hasSale ? (
                  <>
                    <p className="text-2xl font-black text-green-600 dark:text-green-400">
                      +{formatMoney(selectedAnimalSummary.salePrice || 0)}
                    </p>
                    <p className="text-xs text-earth-500 dark:text-gray-400 mt-1">
                      Tarih: {formatDate(selectedAnimalSummary.saleDate)}
                    </p>
                  </>
                ) : (
                  <p className="text-sm font-semibold text-earth-500 dark:text-gray-400 mt-2">
                    Henüz satılmadı ({selectedAnimal.durum})
                  </p>
                )}
              </div>

              {/* Net Alım-Satım Farkı */}
              <div className="bg-white dark:bg-gray-800 p-4 rounded-xl border border-earth-200 dark:border-gray-700">
                <div className="flex items-center space-x-2 text-earth-600 dark:text-gray-300 text-xs font-bold uppercase mb-1">
                  <ArrowLeftRight className="w-4 h-4" />
                  <span>Alım-Satım Farkı</span>
                </div>
                {selectedAnimalSummary.netDiff !== null ? (
                  <>
                    <p
                      className={`text-2xl font-black ${
                        selectedAnimalSummary.netDiff >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {selectedAnimalSummary.netDiff >= 0 ? '+' : ''}
                      {formatMoney(selectedAnimalSummary.netDiff)}
                    </p>
                    <p className="text-xs text-earth-500 dark:text-gray-400 mt-1">
                      Brüt satış − alış farkı
                    </p>
                  </>
                ) : (
                  <p className="text-sm font-semibold text-earth-500 dark:text-gray-400 mt-2">
                    {selectedAnimalSummary.hasPurchase
                      ? 'Satış yapıldığında fark hesaplanır'
                      : selectedAnimalSummary.hasSale
                      ? 'İşletmede doğan hayvan satışı'
                      : 'Alış veya satış kaydı yok'}
                  </p>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="text-center py-4 px-3 rounded-xl bg-earth-50 dark:bg-gray-900/40 border border-dashed border-earth-200 dark:border-gray-700 text-sm text-earth-500 dark:text-gray-400">
            Alış-satış özetini görmek için yukarıdan bir küpe numarası girin veya aşağıdaki listeden bir hayvana tıklayın.
          </div>
        )}
      </div>

      {/* BÖLÜM 2: Dönemsel Hayvan Alış-Satış Geçmişi */}
      <div className="bg-white dark:bg-gray-800 p-6 rounded-2xl shadow-sm border border-earth-200 dark:border-gray-700 space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center space-x-3">
            <div className="p-2.5 bg-nature-100 dark:bg-nature-900/30 text-nature-700 dark:text-nature-400 rounded-xl">
              <Calendar className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-earth-900 dark:text-gray-100">Dönemsel Hayvan Alış-Satış Geçmişi</h2>
              <p className="text-xs text-earth-500 dark:text-gray-400">
                Bu ay, son 6 ay, son 1 yıl veya özel tarih aralığına göre tüm alış-satış hareketleri
              </p>
            </div>
          </div>

          {/* Dönem Butonları */}
          <div className="flex flex-wrap gap-1.5 bg-earth-100 dark:bg-gray-900 p-1 rounded-xl">
            {(
              [
                { id: 'this_month', label: 'Bu Ay' },
                { id: 'last_6_months', label: '6 Aylık' },
                { id: 'last_1_year', label: 'Yıllık' },
                { id: 'custom', label: 'Tarih Aralığı' }
              ] as const
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => setPeriodFilter(btn.id)}
                className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-bold transition ${
                  periodFilter === btn.id
                    ? 'bg-white dark:bg-gray-700 text-earth-900 dark:text-white shadow-sm'
                    : 'text-earth-600 dark:text-gray-400 hover:bg-white/60 dark:hover:bg-gray-800'
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>
        </div>

        {/* Özel Tarih Aralığı Seçicileri */}
        {periodFilter === 'custom' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 rounded-xl bg-earth-50 dark:bg-gray-900/50 border border-earth-200 dark:border-gray-700">
            <div className="space-y-1">
              <label className="text-xs font-bold text-earth-600 dark:text-gray-400 uppercase">Başlangıç Tarihi</label>
              <input
                type="date"
                value={customStartDate}
                onChange={(e) => setCustomStartDate(e.target.value)}
                className="w-full p-2.5 border border-earth-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 dark:text-white text-sm font-medium focus:ring-2 focus:ring-nature-500"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-bold text-earth-600 dark:text-gray-400 uppercase">Bitiş Tarihi</label>
              <input
                type="date"
                value={customEndDate}
                onChange={(e) => setCustomEndDate(e.target.value)}
                className="w-full p-2.5 border border-earth-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 dark:text-white text-sm font-medium focus:ring-2 focus:ring-nature-500"
              />
            </div>
          </div>
        )}

        {/* Dönem Özet KPI Kartları */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-4 rounded-2xl bg-red-50/70 dark:bg-red-900/20 border border-red-100 dark:border-red-800/40">
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-bold uppercase text-red-700 dark:text-red-400">Toplam Hayvan Alışı</span>
              <TrendingDown className="w-4 h-4 text-red-500" />
            </div>
            <p className="text-2xl font-black text-red-600 dark:text-red-400">
              {formatMoney(summary.toplamAlisTutar)}
            </p>
            <p className="text-xs text-earth-500 dark:text-gray-400 mt-1">{summary.alisAdet} hayvan satın alındı</p>
          </div>

          <div className="p-4 rounded-2xl bg-green-50/70 dark:bg-green-900/20 border border-green-100 dark:border-green-800/40">
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-bold uppercase text-green-700 dark:text-green-400">Toplam Hayvan Satışı</span>
              <TrendingUp className="w-4 h-4 text-green-600" />
            </div>
            <p className="text-2xl font-black text-green-600 dark:text-green-400">
              {formatMoney(summary.toplamSatisTutar)}
            </p>
            <p className="text-xs text-earth-500 dark:text-gray-400 mt-1">{summary.satisAdet} hayvan satıldı</p>
          </div>

          <div
            className={`p-4 rounded-2xl border ${
              summary.netDenge >= 0
                ? 'bg-nature-600 border-nature-700 text-white'
                : 'bg-red-600 border-red-700 text-white'
            }`}
          >
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-bold uppercase opacity-90">Net Alış-Satış Dengesi</span>
              <Wallet className="w-4 h-4 opacity-90" />
            </div>
            <p className="text-2xl font-black">
              {summary.netDenge >= 0 ? '+' : ''}
              {formatMoney(summary.netDenge)}
            </p>
            <p className="text-xs opacity-85 mt-1">Toplam {summary.alisAdet + summary.satisAdet} işlem</p>
          </div>
        </div>

        {/* İşlem Tipi Filtresi */}
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex space-x-2">
            {(
              [
                { id: 'all', label: `Tümü (${periodTrades.length})` },
                { id: 'alis', label: `Alışlar (${summary.alisAdet})` },
                { id: 'satis', label: `Satışlar (${summary.satisAdet})` }
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setTypeFilter(f.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                  typeFilter === f.id
                    ? 'bg-earth-900 dark:bg-white text-white dark:text-gray-900 border-earth-900 dark:border-white'
                    : 'bg-white dark:bg-gray-800 text-earth-600 dark:text-gray-300 border-earth-200 dark:border-gray-700 hover:bg-earth-50 dark:hover:bg-gray-700'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          <span className="text-xs text-earth-500 dark:text-gray-400">
            {formatDate(dateRange.start.toISOString())} – {formatDate(dateRange.end.toISOString())}
          </span>
        </div>

        {/* İşlem Tablosu */}
        {displayedTrades.length === 0 ? (
          <div className="text-center py-10 px-4 bg-earth-50 dark:bg-gray-900/40 rounded-xl border border-earth-200 dark:border-gray-700">
            <ArrowLeftRight className="w-8 h-8 text-earth-300 dark:text-gray-600 mx-auto mb-2" />
            <p className="font-bold text-earth-700 dark:text-gray-300">Seçili dönemde alış veya satış kaydı bulunamadı.</p>
            <p className="text-xs text-earth-500 dark:text-gray-400 mt-1">
              Farklı bir dönem seçebilir veya hayvan ekleme/düzenleme formundan alış-satış bilgisi girebilirsiniz.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto border border-earth-200 dark:border-gray-700 rounded-xl">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-earth-50 dark:bg-gray-900 text-xs font-bold uppercase text-earth-500 dark:text-gray-400 border-b border-earth-200 dark:border-gray-700">
                  <th className="py-3 px-4">Tarih</th>
                  <th className="py-3 px-4">İşlem</th>
                  <th className="py-3 px-4">Küpe No</th>
                  <th className="py-3 px-4">Tür / Irk</th>
                  <th className="py-3 px-4">Durum</th>
                  <th className="py-3 px-4 text-right">Tutar</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-earth-100 dark:divide-gray-700 text-sm">
                {displayedTrades.map((item) => (
                  <tr
                    key={item.id}
                    onClick={() => {
                      const animal = hayvanlar.find((h) => h.id === item.hayvanId);
                      if (animal) handleSelectAnimal(animal);
                    }}
                    className={`cursor-pointer hover:bg-earth-50 dark:hover:bg-gray-700/50 transition ${
                      selectedAnimal?.id === item.hayvanId ? 'bg-nature-50/70 dark:bg-nature-900/20' : ''
                    }`}
                  >
                    <td className="py-3 px-4 font-medium text-earth-600 dark:text-gray-300 whitespace-nowrap">
                      {formatDate(item.tarih)}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-xs font-bold ${
                          item.tip === 'Alış'
                            ? 'bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300'
                            : 'bg-green-100 dark:bg-green-900/40 text-green-800 dark:text-green-300'
                        }`}
                      >
                        {item.tip === 'Alış' ? (
                          <ShoppingCart className="w-3 h-3" />
                        ) : (
                          <Tag className="w-3 h-3" />
                        )}
                        <span>{item.tip}</span>
                      </span>
                    </td>
                    <td className="py-3 px-4 font-bold text-earth-900 dark:text-white whitespace-nowrap">
                      {item.kupeNo}
                    </td>
                    <td className="py-3 px-4 text-earth-600 dark:text-gray-300 whitespace-nowrap">
                      {item.tur} • {item.irk}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`text-xs font-bold px-2 py-0.5 rounded ${
                          item.durum === 'Aktif'
                            ? 'bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300'
                            : item.durum === 'Satıldı'
                            ? 'bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300'
                            : 'bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300'
                        }`}
                      >
                        {item.durum}
                      </span>
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-black whitespace-nowrap ${
                        item.tip === 'Satış'
                          ? 'text-green-600 dark:text-green-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {item.tip === 'Satış' ? '+' : '-'}
                      {formatMoney(item.tutar)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export default AnimalTradeHistory;
