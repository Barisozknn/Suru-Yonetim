import React from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { useTDIAgirliklari } from '../../hooks/useTDIAgirliklari';
import { SABLONLAR, SABLON_ADLARI, normalizeAgirlik } from '../../utils/tdiWeights';
import type { SablonAdi, TDIAgirliklari } from '../../utils/tdiWeights';
import { OZELLIK_ETIKETLERI } from '../../utils/geneticScoring';
import type { TDIOzellik } from '../../utils/geneticScoring';

const ANAHTARLAR: TDIOzellik[] = ['sut', 'buyume', 'saglik', 'ureme', 'dogum'];

const TDIAyarPaneli: React.FC = () => {
  const { agirlik, ayar, setAyar } = useTDIAgirliklari();

  const sablonSec = (sablon: SablonAdi) => {
    if (sablon === 'Özel') {
      // Özel'e geçerken mevcut etkin ağırlıkları başlangıç yap
      setAyar({ sablon, ozel: ayar.sablon === 'Özel' ? ayar.ozel : { ...agirlik } });
    } else {
      setAyar({ sablon, ozel: ayar.ozel });
    }
  };

  const ozelDegistir = (k: TDIOzellik, yuzde: number) => {
    const v = Math.max(0, Math.min(100, Number.isFinite(yuzde) ? yuzde : 0)) / 100;
    setAyar({ sablon: 'Özel', ozel: { ...ayar.ozel, [k]: v } as TDIAgirliklari });
  };

  const ozelMi = ayar.sablon === 'Özel';
  const gosterilen: TDIAgirliklari = ozelMi ? ayar.ozel : (normalizeAgirlik(SABLONLAR[ayar.sablon as Exclude<SablonAdi, 'Özel'>]) ?? agirlik);
  const toplam = ANAHTARLAR.reduce((s, k) => s + (gosterilen[k] || 0), 0);

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2 text-nature-800 dark:text-nature-200">
        <SlidersHorizontal className="w-5 h-5" />
        <h2 className="text-lg font-black">Seçim Hedefi ve Ağırlıklar</h2>
      </div>

      <p className="text-sm text-earth-600 dark:text-gray-300">
        Genel TDİ puanı, aşağıdaki ağırlıklarla özellik puanlarının birleştirilmesiyle oluşur. Ağırlıklar
        ekonomik değerden türetilmemiş yönetsel tercihlerdir; hedefinize göre şablon seçebilir veya kendi
        ağırlıklarınızı girebilirsiniz. Toplam otomatik olarak %100'e normalize edilir. Verisi olmayan
        özellikler hesaba katılmaz.
      </p>

      <div className="max-w-sm">
        <label className="text-sm font-bold text-earth-700 dark:text-gray-300">Seçim hedefi şablonu</label>
        <select
          value={ayar.sablon}
          onChange={(e) => sablonSec(e.target.value as SablonAdi)}
          className="w-full mt-1 p-2 border border-nature-300 dark:border-nature-700 rounded-lg bg-white dark:bg-gray-700 text-sm font-bold"
        >
          {SABLON_ADLARI.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
      </div>

      <div className="space-y-3">
        {ANAHTARLAR.map(k => {
          const yuzde = Math.round((gosterilen[k] || 0) * 1000) / 10;
          const efektif = toplam > 0 ? Math.round(((gosterilen[k] || 0) / toplam) * 1000) / 10 : 0;
          return (
            <div key={k} className="flex items-center gap-3">
              <span className="w-44 text-sm font-bold text-earth-800 dark:text-gray-200">{OZELLIK_ETIKETLERI[k]}</span>
              <input
                type="range" min={0} max={100} step={1}
                value={Math.round((gosterilen[k] || 0) * 100)}
                disabled={!ozelMi}
                onChange={(e) => ozelDegistir(k, Number(e.target.value))}
                className="flex-1"
              />
              <span className="w-24 text-right text-sm text-earth-700 dark:text-gray-300">
                %{ozelMi ? efektif : yuzde}
              </span>
            </div>
          );
        })}
      </div>

      {ozelMi && toplam <= 0 && (
        <p className="text-sm font-bold text-red-600">Tüm ağırlıklar 0: varsayılan şablon kullanılır.</p>
      )}
      {!ozelMi && (
        <p className="text-xs text-earth-500 dark:text-gray-400">
          Ağırlıkları değiştirmek için "Özel" şablonunu seçin.
        </p>
      )}
    </div>
  );
};

export default TDIAyarPaneli;
