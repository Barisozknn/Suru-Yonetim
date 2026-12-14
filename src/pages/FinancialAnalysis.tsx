import React, { useState, useMemo } from 'react';
import { useLiveFarmQuery } from '../hooks/useLiveFarmQuery';
import { db } from '../lib/db';
import { useStore } from '../store/useStore';
import { Wallet, TrendingUp, TrendingDown, Plus, Filter, Info, Settings2, BarChart2, List, Calculator, ArrowLeftRight } from 'lucide-react';
import FinancialTransactionModal from '../components/FinancialTransactionModal';
import { calculateTotalDailyFeedCost } from '../utils/dashboardCalculations';
import AnimalProfitability from '../components/AnimalProfitability';
import BreakevenCalculator from '../components/BreakevenCalculator';
import AnimalTradeHistory from '../components/AnimalTradeHistory';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';

const FinancialAnalysis: React.FC = () => {
  const [isModalOpen, setIsModalOpen] = useState(false);
  
  const [activeTab, setActiveTab] = useState<'ozet' | 'hayvanBazli' | 'breakeven' | 'alisSatis'>('ozet');
  const [selectedProfitAnimalId, setSelectedProfitAnimalId] = useState<string>('');
  const [animalSearchTerm, setAnimalSearchTerm] = useState('');
  const [isAnimalDropdownOpen, setIsAnimalDropdownOpen] = useState(false);

  const { sutLitreFiyati, setSutLitreFiyati } = useStore();
  const [localSutFiyati, setLocalSutFiyati] = useState(sutLitreFiyati.toString());
  
  const [timeFilter, setTimeFilter] = useState<'today' | 'last_7_days' | 'last_30_days' | 'last_12_months'>('last_30_days');
  const [groupFilter, setGroupFilter] = useState<string>('all');

  const gruplar = useLiveFarmQuery(() => db.gruplar.toArray()) || [];
  const hayvanlar = useLiveFarmQuery(() => db.hayvanlar.toArray()) || [];
  const sutKayitlari = useLiveFarmQuery(() => db.sutKayitlari.toArray()) || [];
  const saglikOlaylari = useLiveFarmQuery(() => db.saglikOlaylari.toArray()) || [];
  const uremeKayitlari = useLiveFarmQuery(() => db.uremeKayitlari.toArray()) || [];
  const yemHareketleri = useLiveFarmQuery(() => db.yemHareketleri.toArray()) || [];
  const yemler = useLiveFarmQuery(() => db.yemler.toArray()) || [];
  const ekFinansalIslemler = useLiveFarmQuery(() => db.ekFinansalIslemler.toArray()) || [];
  const gunlukYemMaliyetleri = useLiveFarmQuery(() => db.gunlukYemMaliyetleri.toArray()) || [];
  const planlananAsilar = useLiveFarmQuery(() => db.planlananAsilar.toArray()) || [];

  const handleSutFiyatiUpdate = () => {
    const val = parseFloat(localSutFiyati);
    if (!isNaN(val) && val > 0) {
      setSutLitreFiyati(val);
    }
  };


  const calculations = useMemo(() => {
    const now = new Date();
    now.setHours(23, 59, 59, 999);
    
    let targetDate = new Date(0); // all time
    
    if (timeFilter === 'today') {
      targetDate = new Date(now);
      targetDate.setHours(0, 0, 0, 0);
    } else if (timeFilter === 'last_7_days') {
      targetDate = new Date(now);
      targetDate.setDate(targetDate.getDate() - 7);
      targetDate.setHours(0, 0, 0, 0);
    } else if (timeFilter === 'last_30_days') {
      targetDate = new Date(now);
      targetDate.setDate(targetDate.getDate() - 30);
      targetDate.setHours(0, 0, 0, 0);
    } else if (timeFilter === 'last_12_months') {
      targetDate = new Date(now);
      targetDate.setMonth(targetDate.getMonth() - 12);
      targetDate.setHours(0, 0, 0, 0);
    }

    const isInRange = (dateStr: string | undefined) => {
      if (!dateStr) return false;
      const d = new Date(dateStr);
      return d >= targetDate && d <= now;
    };

    // Grup filtrelemesi (Hayvan ID'lerini bul)
    let targetHayvanIds: Set<string> | null = null;
    if (groupFilter !== 'all') {
      const gHayvanlar = hayvanlar.filter(h => h.grupId === groupFilter).map(h => h.id);
      targetHayvanIds = new Set(gHayvanlar);
    }
    
    const isAnimalInGroup = (hayvanId: string) => {
      if (targetHayvanIds === null) return true; // all groups
      return targetHayvanIds.has(hayvanId);
    };

    const trendMap: Record<string, { gelir: number; gider: number; net: number; key: string }> = {};
    const getTrendKey = (dateStr: string) => {
      if (timeFilter === 'today' || timeFilter === 'last_7_days' || timeFilter === 'last_30_days') {
        return dateStr.slice(0, 10);
      } else {
        return dateStr.slice(0, 7);
      }
    };
    const addToTrend = (dateStr: string, type: 'gelir' | 'gider', amount: number) => {
      if (!isInRange(dateStr)) return;
      const key = getTrendKey(dateStr);
      if (!trendMap[key]) trendMap[key] = { gelir: 0, gider: 0, net: 0, key };
      trendMap[key][type] += amount;
    };

    // 1. Süt Geliri
    const filteredSut = sutKayitlari.filter(k => isInRange(k.tarih) && isAnimalInGroup(k.hayvanId));
    const toplamLitre = filteredSut.reduce((acc, curr) => acc + curr.litre, 0);
    const sutGeliri = toplamLitre * sutLitreFiyati;
    filteredSut.forEach(k => addToTrend(k.tarih, 'gelir', k.litre * sutLitreFiyati));

    // 2. Hayvan Satış Geliri
    const filteredSatis = hayvanlar.filter(h => h.durum === 'Satıldı' && isInRange(h.satisTarihi) && isAnimalInGroup(h.id));
    const hayvanSatisGeliri = filteredSatis.reduce((acc, curr) => acc + (curr.satisFiyati || 0), 0);
    filteredSatis.forEach(h => addToTrend(h.satisTarihi!, 'gelir', h.satisFiyati || 0));

    // 2.5. Hayvan Alış Gideri
    const filteredAlis = hayvanlar.filter(
      h => h.satinAlindiMi && (h.alisFiyati || 0) > 0 && isInRange(h.alisTarihi || h.ciftligeGelisTarihi) && isAnimalInGroup(h.id)
    );
    const hayvanAlisGideri = filteredAlis.reduce((acc, curr) => acc + (curr.alisFiyati || 0), 0);
    filteredAlis.forEach(h => addToTrend((h.alisTarihi || h.ciftligeGelisTarihi)!, 'gider', h.alisFiyati || 0));

    // 3. Sağlık Gideri
    const filteredSaglik = saglikOlaylari.filter(s => isInRange(s.tarih) && isAnimalInGroup(s.hayvanId));
    let saglikGideri = filteredSaglik.reduce((acc, curr) => acc + (curr.maliyet || 0), 0);
    filteredSaglik.forEach(s => addToTrend(s.tarih, 'gider', s.maliyet || 0));

    // Yapılmış aşıların maliyetlerini sağlık giderine ekle
    const filteredAsilar = planlananAsilar.filter(a => a.yapildiMi && isInRange(a.yapilmaTarihi) && isAnimalInGroup(a.hayvanId));
    saglikGideri += filteredAsilar.reduce((acc, curr) => acc + (curr.maliyet || 0), 0);
    filteredAsilar.forEach(a => addToTrend(a.yapilmaTarihi!, 'gider', a.maliyet || 0));

    // 4. Üreme Gideri
    const filteredUreme = uremeKayitlari.filter(u => isInRange(u.tarih) && isAnimalInGroup(u.hayvanId));
    const uremeGideri = filteredUreme.reduce((acc, curr) => acc + (curr.maliyet || 0), 0);
    filteredUreme.forEach(u => addToTrend(u.tarih, 'gider', u.maliyet || 0));

    // 5. Yem Gideri (Günlük Kayıtlar Üzerinden)
    let yemGideri = 0;
    const todayStr = new Date().toISOString().split('T')[0];
    
    if (groupFilter === 'all') {
      const filteredYemMaliyetleri = gunlukYemMaliyetleri.filter(y => isInRange(y.tarih) && y.tarih !== todayStr);
      const pastYemGideri = filteredYemMaliyetleri.reduce((acc, curr) => acc + curr.toplamMaliyet, 0);
      filteredYemMaliyetleri.forEach(y => addToTrend(y.tarih, 'gider', y.toplamMaliyet));
      
      let todayYemGideri = 0;
      if (isInRange(todayStr)) {
        todayYemGideri = calculateTotalDailyFeedCost(yemler, gruplar, hayvanlar);
        addToTrend(todayStr, 'gider', todayYemGideri);
      }
      yemGideri = pastYemGideri + todayYemGideri;
    } else {
      // Grup seçiliyse, geçmiş kayıtları filtrelemek zor olduğu için seçili grubun mevcut rasyon maliyeti
      // üzerinden gün sayısı kadar tahmini bir yem gideri çıkarılır.
      const seciliGrup = gruplar.find(g => g.id === groupFilter);
      if (seciliGrup) {
        const dailyCost = calculateTotalDailyFeedCost(yemler, [seciliGrup], hayvanlar);
        let days = Math.ceil((now.getTime() - targetDate.getTime()) / (1000 * 3600 * 24));
        if (days === 0) days = 1;
        yemGideri = dailyCost * days;
        if (isInRange(todayStr)) {
          addToTrend(todayStr, 'gider', yemGideri);
        }
      }
    }

    // 6. Ek Gelir / Giderler (Grup filtresi bunlara etki etmez, geneldir)
    const filteredEk = ekFinansalIslemler.filter(e => isInRange(e.tarih));
    const ekGelir = filteredEk.filter(e => e.tip === 'Gelir').reduce((acc, curr) => acc + curr.miktar, 0);
    const ekGider = filteredEk.filter(e => e.tip === 'Gider').reduce((acc, curr) => acc + curr.miktar, 0);
    filteredEk.forEach(e => addToTrend(e.tarih, e.tip === 'Gelir' ? 'gelir' : 'gider', e.miktar));

    const toplamGelir = sutGeliri + hayvanSatisGeliri + ekGelir;
    const toplamGider = hayvanAlisGideri + saglikGideri + uremeGideri + yemGideri + ekGider;
    const netKar = toplamGelir - toplamGider;

    const trendData = Object.values(trendMap)
      .map(item => ({ ...item, net: item.gelir - item.gider }))
      .sort((a, b) => a.key.localeCompare(b.key))
      .map(item => ({
        ...item,
        ay: (timeFilter === 'today' || timeFilter === 'last_7_days' || timeFilter === 'last_30_days') 
            ? new Date(item.key).toLocaleDateString('tr-TR', { day: '2-digit', month: 'short' })
            : new Date(item.key + '-01').toLocaleDateString('tr-TR', { month: 'short', year: '2-digit' })
      }));

    return {
      toplamLitre,
      sutGeliri,
      hayvanSatisGeliri,
      hayvanAlisGideri,
      ekGelir,
      saglikGideri,
      uremeGideri,
      yemGideri,
      ekGider,
      toplamGelir,
      toplamGider,
      netKar,
      ekList: filteredEk.sort((a,b) => new Date(b.tarih).getTime() - new Date(a.tarih).getTime()),
      trendData
    };
  }, [
    hayvanlar, sutKayitlari, saglikOlaylari, uremeKayitlari, 
    yemHareketleri, yemler, ekFinansalIslemler, gunlukYemMaliyetleri,
    planlananAsilar, timeFilter, groupFilter, sutLitreFiyati
  ]);

  const formatMoney = (val: number) => {
    return new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' }).format(val);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-black text-earth-900 dark:text-gray-100 flex items-center space-x-3">
            <Wallet className="w-8 h-8 text-nature-600 dark:text-nature-400" />
            <span>Gelir Gider Analizi</span>
          </h1>
          <p className="text-earth-500 dark:text-gray-400 font-medium mt-1">İşletmenizin finansal durumunu detaylı inceleyin</p>
        </div>
        {activeTab === 'ozet' && (
          <button 
            onClick={() => setIsModalOpen(true)}
            className="flex items-center space-x-2 bg-nature-600 hover:bg-nature-700 text-white px-4 py-2 rounded-xl font-bold transition shadow-sm"
          >
            <Plus className="w-5 h-5" />
            <span>Ek Gelir / Gider Ekle</span>
          </button>
        )}
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap bg-earth-100 dark:bg-gray-800 p-1 rounded-xl w-full sm:w-fit mt-4 gap-1">
        <button
          onClick={() => setActiveTab('ozet')}
          className={`flex-1 sm:flex-none flex items-center justify-center space-x-2 px-5 py-2.5 rounded-lg font-bold text-sm transition ${
            activeTab === 'ozet'
              ? 'bg-white dark:bg-gray-700 text-earth-900 dark:text-white shadow-sm'
              : 'text-earth-600 dark:text-gray-400 hover:bg-white/50 dark:hover:bg-gray-700/50'
          }`}
        >
          <List className="w-4 h-4" />
          <span>Sürü Finans Özeti</span>
        </button>
        <button
          onClick={() => setActiveTab('hayvanBazli')}
          className={`flex-1 sm:flex-none flex items-center justify-center space-x-2 px-5 py-2.5 rounded-lg font-bold text-sm transition ${
            activeTab === 'hayvanBazli'
              ? 'bg-white dark:bg-gray-700 text-earth-900 dark:text-white shadow-sm'
              : 'text-earth-600 dark:text-gray-400 hover:bg-white/50 dark:hover:bg-gray-700/50'
          }`}
        >
          <BarChart2 className="w-4 h-4" />
          <span>Hayvan Bazlı Karlılık</span>
        </button>
        <button
          onClick={() => setActiveTab('breakeven')}
          className={`flex-1 sm:flex-none flex items-center justify-center space-x-2 px-5 py-2.5 rounded-lg font-bold text-sm transition ${
            activeTab === 'breakeven'
              ? 'bg-white dark:bg-gray-700 text-earth-900 dark:text-white shadow-sm'
              : 'text-earth-600 dark:text-gray-400 hover:bg-white/50 dark:hover:bg-gray-700/50'
          }`}
        >
          <Calculator className="w-4 h-4" />
          <span>Başabaş Noktası</span>
        </button>
        <button
          onClick={() => setActiveTab('alisSatis')}
          className={`flex-1 sm:flex-none flex items-center justify-center space-x-2 px-5 py-2.5 rounded-lg font-bold text-sm transition ${
            activeTab === 'alisSatis'
              ? 'bg-white dark:bg-gray-700 text-earth-900 dark:text-white shadow-sm'
              : 'text-earth-600 dark:text-gray-400 hover:bg-white/50 dark:hover:bg-gray-700/50'
          }`}
        >
          <ArrowLeftRight className="w-4 h-4" />
          <span>Hayvan Alış-Satış</span>
        </button>
      </div>

      {activeTab === 'ozet' ? (
        <>
      {/* Filters & Settings */}
      <div className="bg-white dark:bg-gray-800 p-4 rounded-2xl shadow-sm border border-earth-200 dark:border-gray-700 grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
        <div className="space-y-1">
          <label className="text-xs font-bold text-earth-500 dark:text-gray-400 uppercase flex items-center space-x-1">
            <Filter className="w-4 h-4" />
            <span>Sürü Grubu</span>
          </label>
          <select 
            value={groupFilter}
            onChange={(e) => setGroupFilter(e.target.value)}
            className="w-full p-2 border border-earth-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-nature-500 font-medium"
          >
            <option value="all">Tüm Sürü</option>
            {gruplar.map(g => (
              <option key={g.id} value={g.id}>{g.ad}</option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label className="text-xs font-bold text-earth-500 dark:text-gray-400 uppercase flex items-center space-x-1">
            <Filter className="w-4 h-4" />
            <span>Zaman Aralığı</span>
          </label>
          <select 
            value={timeFilter}
            onChange={(e) => setTimeFilter(e.target.value as any)}
            className="w-full p-2 border border-earth-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-nature-500 font-medium"
          >
            <option value="today">Bugün</option>
            <option value="last_7_days">Son 7 Gün</option>
            <option value="last_30_days">Son 30 Gün</option>
            <option value="last_12_months">Son 1 Yıl</option>
          </select>
        </div>

        <div className="space-y-1">
          <label className="text-xs font-bold text-earth-500 dark:text-gray-400 uppercase flex items-center space-x-1">
            <Settings2 className="w-4 h-4" />
            <span>Süt Litre Fiyatı (₺)</span>
          </label>
          <div className="flex space-x-2">
            <input 
              type="number" 
              step="0.1"
              value={localSutFiyati}
              onChange={(e) => setLocalSutFiyati(e.target.value)}
              className="w-full p-2 border border-earth-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-nature-500 font-medium"
            />
            <button 
              onClick={handleSutFiyatiUpdate}
              className="px-3 bg-earth-100 dark:bg-gray-800 hover:bg-earth-200 text-earth-700 dark:text-gray-300 font-bold rounded-lg transition whitespace-nowrap"
            >
              Uygula
            </button>
          </div>
        </div>
      </div>

      {groupFilter !== 'all' && (
        <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800/50 p-3 rounded-xl flex items-start space-x-2 text-blue-800 text-sm">
          <Info className="w-5 h-5 flex-shrink-0 mt-0.5" />
          <p><strong>Not:</strong> Belirli bir grup seçildiğinde Ek Finansal işlemler sürü geneli olarak kalır. Yem maliyeti ise seçili grubun <strong>mevcut rasyon maliyeti üzerinden tahmini olarak</strong> hesaplanmıştır.</p>
        </div>
      )}

      {/* Main KPIs */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="bg-white dark:bg-gray-800 p-6 rounded-2xl shadow-sm border border-earth-200 dark:border-gray-700 flex flex-col justify-center">
          <div className="flex items-center space-x-3 mb-2">
            <div className="p-2 bg-green-100 text-green-600 rounded-lg">
              <TrendingUp className="w-6 h-6" />
            </div>
            <h3 className="text-lg font-bold text-earth-700 dark:text-gray-300">Toplam Gelir</h3>
          </div>
          <p className="text-3xl font-black text-green-600">{formatMoney(calculations.toplamGelir)}</p>
        </div>

        <div className="bg-white dark:bg-gray-800 p-6 rounded-2xl shadow-sm border border-earth-200 dark:border-gray-700 flex flex-col justify-center">
          <div className="flex items-center space-x-3 mb-2">
            <div className="p-2 bg-red-100 dark:bg-red-900/40 text-red-600 dark:text-red-400 rounded-lg">
              <TrendingDown className="w-6 h-6" />
            </div>
            <h3 className="text-lg font-bold text-earth-700 dark:text-gray-300">Toplam Gider</h3>
          </div>
          <p className="text-3xl font-black text-red-600 dark:text-red-400">{formatMoney(calculations.toplamGider)}</p>
        </div>

        <div className={`p-6 rounded-2xl shadow-sm border flex flex-col justify-center ${calculations.netKar >= 0 ? 'bg-nature-600 border-nature-700 text-white' : 'bg-red-600 border-red-700 text-white'}`}>
          <div className="flex items-center space-x-3 mb-2">
            <div className="p-2 bg-white/20 rounded-lg">
              <Wallet className="w-6 h-6" />
            </div>
            <h3 className="text-lg font-bold opacity-90">Net Kar / Zarar</h3>
          </div>
          <p className="text-4xl font-black">{formatMoney(calculations.netKar)}</p>
        </div>
      </div>

      {/* Trend Chart */}
      <div className="bg-white dark:bg-gray-800 p-6 rounded-2xl shadow-sm border border-earth-200 dark:border-gray-700 mt-6 mb-6">
        <h3 className="text-lg font-bold text-earth-800 dark:text-gray-200 mb-6 flex items-center">
           <BarChart2 className="w-5 h-5 mr-2 text-nature-600" />
           Gelir / Gider Trendi
        </h3>
        <div className="h-[300px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={calculations.trendData}
              margin={{ top: 20, right: 30, left: 20, bottom: 5 }}
            >
              <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
              <XAxis dataKey="ay" stroke="#888" fontSize={12} fontWeight="bold" />
              <YAxis stroke="#888" fontSize={12} tickFormatter={(value) => `${value / 1000}k`} />
              <Tooltip 
                formatter={(value: any) => formatMoney(Number(value) || 0)}
                contentStyle={{ borderRadius: '12px', border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }}
              />
              <Legend wrapperStyle={{ paddingTop: '20px' }} />
              <Bar dataKey="gelir" name="Gelir" fill="#10b981" radius={[4, 4, 0, 0]} />
              <Bar dataKey="gider" name="Gider" fill="#ef4444" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Breakdown Grids */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        
        {/* Gelir Kalemleri */}
        <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-earth-200 dark:border-gray-700 overflow-hidden flex flex-col">
          <div className="p-4 bg-earth-50 dark:bg-gray-900 border-b border-earth-200 dark:border-gray-700">
            <h3 className="font-bold text-earth-800 dark:text-gray-200 text-lg">Gelir Kalemleri Detayı</h3>
          </div>
          <div className="p-4 space-y-4 flex-1">
            <div className="flex justify-between items-center p-3 bg-green-50/50 dark:bg-green-900/20 rounded-xl border border-green-100 dark:border-green-800">
              <div>
                <p className="font-bold text-earth-800 dark:text-gray-200">Süt Satışı</p>
                <p className="text-xs text-earth-500 dark:text-gray-400">Toplam {calculations.toplamLitre.toFixed(1)} Lt (x {sutLitreFiyati}₺)</p>
              </div>
              <p className="font-black text-green-600">{formatMoney(calculations.sutGeliri)}</p>
            </div>
            <div className="flex justify-between items-center p-3 bg-green-50/50 dark:bg-green-900/20 rounded-xl border border-green-100 dark:border-green-800">
              <div>
                <p className="font-bold text-earth-800 dark:text-gray-200">Hayvan Satışı</p>
                <p className="text-xs text-earth-500 dark:text-gray-400">Formdan satıldı işaretlenenler</p>
              </div>
              <p className="font-black text-green-600">{formatMoney(calculations.hayvanSatisGeliri)}</p>
            </div>
            <div className="flex justify-between items-center p-3 bg-green-50/50 dark:bg-green-900/20 rounded-xl border border-green-100 dark:border-green-800">
              <div>
                <p className="font-bold text-earth-800 dark:text-gray-200">Ek Gelirler</p>
                <p className="text-xs text-earth-500 dark:text-gray-400">Manuel eklenen gelirler</p>
              </div>
              <p className="font-black text-green-600">{formatMoney(calculations.ekGelir)}</p>
            </div>
          </div>
        </div>

        {/* Gider Kalemleri */}
        <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-earth-200 dark:border-gray-700 overflow-hidden flex flex-col">
          <div className="p-4 bg-earth-50 dark:bg-gray-900 border-b border-earth-200 dark:border-gray-700">
            <h3 className="font-bold text-earth-800 dark:text-gray-200 text-lg">Gider Kalemleri Detayı</h3>
          </div>
          <div className="p-4 space-y-4 flex-1">
            <div className="flex justify-between items-center p-3 bg-red-50/50 dark:bg-red-900/20 rounded-xl border border-red-100 dark:border-red-800">
              <div>
                <h4 className="font-bold text-earth-800 dark:text-gray-200">Hayvan Alışı</h4>
                <p className="text-xs text-earth-500 dark:text-gray-400">Dışarıdan satın alınan hayvanlar</p>
              </div>
              <p className="font-black text-red-600 dark:text-red-400">-{formatMoney(calculations.hayvanAlisGideri)}</p>
            </div>
            <div className="flex justify-between items-center p-3 bg-red-50/50 dark:bg-red-900/20 rounded-xl border border-red-100 dark:border-red-800">
              <div>
                <h4 className="font-bold text-earth-800 dark:text-gray-200">Yem Maliyeti</h4>
                <p className="text-xs text-earth-400">Günlük olarak kaydedilen geçmiş maliyetler</p>
              </div>
              <p className="font-black text-red-600 dark:text-red-400">-{formatMoney(calculations.yemGideri)}</p>
            </div>
            <div className="flex justify-between items-center p-3 bg-red-50/50 dark:bg-red-900/20 rounded-xl border border-red-100 dark:border-red-800">
              <div>
                <p className="font-bold text-earth-800 dark:text-gray-200">Sağlık Giderleri</p>
                <p className="text-xs text-earth-500 dark:text-gray-400">İlaç, aşı ve müdahale masrafları</p>
              </div>
              <p className="font-black text-red-600 dark:text-red-400">-{formatMoney(calculations.saglikGideri)}</p>
            </div>
            <div className="flex justify-between items-center p-3 bg-red-50/50 dark:bg-red-900/20 rounded-xl border border-red-100 dark:border-red-800">
              <div>
                <p className="font-bold text-earth-800 dark:text-gray-200">Üreme Giderleri</p>
                <p className="text-xs text-earth-500 dark:text-gray-400">Tohumlama vb. masraflar</p>
              </div>
              <p className="font-black text-red-600 dark:text-red-400">-{formatMoney(calculations.uremeGideri)}</p>
            </div>
            <div className="flex justify-between items-center p-3 bg-red-50/50 dark:bg-red-900/20 rounded-xl border border-red-100 dark:border-red-800">
              <div>
                <p className="font-bold text-earth-800 dark:text-gray-200">Ek Giderler</p>
                <p className="text-xs text-earth-500 dark:text-gray-400">Manuel eklenen giderler</p>
              </div>
              <p className="font-black text-red-600 dark:text-red-400">-{formatMoney(calculations.ekGider)}</p>
            </div>
          </div>
        </div>

      </div>

      {/* Ek Finansal İşlemler Geçmişi */}
      {calculations.ekList.length > 0 && (
        <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-earth-200 dark:border-gray-700 overflow-hidden">
          <div className="p-4 bg-earth-50 dark:bg-gray-900 border-b border-earth-200 dark:border-gray-700">
            <h3 className="font-bold text-earth-800 dark:text-gray-200">Ek Gelir ve Gider Geçmişi</h3>
          </div>
          <div className="divide-y divide-earth-100">
            {calculations.ekList.map(islem => (
              <div key={islem.id} className="p-4 flex items-center justify-between hover:bg-earth-50 dark:hover:bg-gray-700 transition">
                <div>
                  <div className="flex items-center space-x-2">
                    <span className={`px-2 py-0.5 rounded text-xs font-bold ${islem.tip === 'Gelir' ? 'bg-green-100 text-green-700' : 'bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-400'}`}>
                      {islem.kategori}
                    </span>
                    <span className="text-sm font-medium text-earth-500 dark:text-gray-400">{new Date(islem.tarih).toLocaleDateString('tr-TR')}</span>
                  </div>
                  {islem.aciklama && <p className="text-earth-700 dark:text-gray-300 mt-1">{islem.aciklama}</p>}
                </div>
                <div className={`font-black ${islem.tip === 'Gelir' ? 'text-green-600' : 'text-red-600 dark:text-red-400'}`}>
                  {islem.tip === 'Gelir' ? '+' : '-'}{formatMoney(islem.miktar)}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      </>
      ) : activeTab === 'hayvanBazli' ? (
        <div className="space-y-6 mt-4">
          <div className="bg-white dark:bg-gray-800 p-6 rounded-2xl shadow-sm border border-earth-200 dark:border-gray-700">
            <label className="text-sm font-bold text-earth-700 dark:text-gray-300 block mb-2">Hayvan Seçin (Küpe No ile Arama)</label>
            <div className="relative">
              <div 
                className="w-full p-3 border border-earth-300 dark:border-gray-600 rounded-xl focus-within:ring-2 focus-within:ring-nature-500 bg-white dark:bg-gray-700 dark:text-white flex items-center justify-between cursor-pointer"
                onClick={() => setIsAnimalDropdownOpen(!isAnimalDropdownOpen)}
              >
                {selectedProfitAnimalId ? (
                  <span className="font-bold">
                    {hayvanlar.find(h => h.id === selectedProfitAnimalId)?.kupeNo} - {hayvanlar.find(h => h.id === selectedProfitAnimalId)?.irk} ({hayvanlar.find(h => h.id === selectedProfitAnimalId)?.tur})
                  </span>
                ) : (
                  <span className="text-earth-500 dark:text-gray-400">-- Hayvan Seçin --</span>
                )}
              </div>
              
              {isAnimalDropdownOpen && (
                <div className="absolute z-10 mt-1 w-full bg-white dark:bg-gray-800 border border-earth-200 dark:border-gray-700 rounded-xl shadow-lg max-h-60 flex flex-col overflow-hidden">
                  <div className="p-2 border-b border-earth-100 dark:border-gray-700 bg-earth-50 dark:bg-gray-900 sticky top-0">
                    <input
                      autoFocus
                      type="text"
                      placeholder="Küpe No veya Irk Ara..."
                      className="w-full p-2 border border-earth-300 dark:border-gray-600 rounded-lg text-sm bg-white dark:bg-gray-800 dark:text-white outline-none focus:border-nature-500"
                      value={animalSearchTerm}
                      onChange={(e) => setAnimalSearchTerm(e.target.value)}
                    />
                  </div>
                  <div className="overflow-y-auto flex-1 custom-scrollbar">
                    <div
                      className="p-3 hover:bg-earth-50 dark:hover:bg-gray-700 cursor-pointer text-sm"
                      onClick={() => {
                        setSelectedProfitAnimalId('');
                        setIsAnimalDropdownOpen(false);
                        setAnimalSearchTerm('');
                      }}
                    >
                      -- Seçimi Temizle --
                    </div>
                    {hayvanlar
                      .filter(h => h.tur !== 'Buzağı')
                      .filter(h => h.kupeNo.toLowerCase().includes(animalSearchTerm.toLowerCase()) || h.irk.toLowerCase().includes(animalSearchTerm.toLowerCase()))
                      .map(h => (
                        <div
                          key={h.id}
                          className={`p-3 hover:bg-earth-50 dark:hover:bg-gray-700 cursor-pointer text-sm font-medium border-t border-earth-50 dark:border-gray-750 flex items-center justify-between ${selectedProfitAnimalId === h.id ? 'bg-nature-50 text-nature-700 dark:bg-nature-900/30 dark:text-nature-300' : 'text-earth-800 dark:text-gray-200'}`}
                          onClick={() => {
                            setSelectedProfitAnimalId(h.id);
                            setIsAnimalDropdownOpen(false);
                            setAnimalSearchTerm('');
                          }}
                        >
                          <span>{h.kupeNo}</span>
                          <span className="text-xs text-earth-500 dark:text-gray-400 bg-earth-100 dark:bg-gray-700 px-2 py-0.5 rounded">{h.tur} - {h.irk}</span>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>
          </div>
          
          {selectedProfitAnimalId && hayvanlar.find(h => h.id === selectedProfitAnimalId) ? (
            <AnimalProfitability hayvan={hayvanlar.find(h => h.id === selectedProfitAnimalId)!} />
          ) : (
             <div className="text-center p-8 text-earth-500 dark:text-gray-400 bg-earth-50 dark:bg-gray-900 rounded-2xl border border-earth-200 dark:border-gray-700">
                Karlılık analizi için yukarıdan bir hayvan seçin.
             </div>
          )}
        </div>
      ) : activeTab === 'breakeven' ? (
        <BreakevenCalculator />
      ) : activeTab === 'alisSatis' ? (
        <AnimalTradeHistory />
      ) : null}

      {isModalOpen && (
        <FinancialTransactionModal onClose={() => setIsModalOpen(false)} />
      )}
    </div>
  );
};

export default FinancialAnalysis;
