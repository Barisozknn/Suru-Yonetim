import { useStore } from '../store/useStore';
import { cozAgirlik, SABLONLAR } from '../utils/tdiWeights';
import type { TDIAgirliklari, TDIAyar } from '../utils/tdiWeights';

/** Aktif çiftlik için TDİ ağırlıkları (kullanıcı ayarı yoksa işletme tipi şablonu) */
export const useTDIAgirliklari = () => {
  const isletmeTipi = useStore(s => s.isletmeTipi);
  const activeCiftlikId = useStore(s => s.activeCiftlikId);
  const tdiAyarlari = useStore(s => s.tdiAyarlari);
  const setTdiAyar = useStore(s => s.setTdiAyar);

  const key = activeCiftlikId || 'default';
  const ayar: TDIAyar | undefined = tdiAyarlari?.[key];
  const agirlik: TDIAgirliklari = cozAgirlik(ayar, isletmeTipi);

  const varsayilanOzel = SABLONLAR[isletmeTipi];
  return {
    agirlik,
    ayar: ayar ?? ({ sablon: isletmeTipi, ozel: varsayilanOzel } as TDIAyar),
    setAyar: (a: TDIAyar) => setTdiAyar(key, a),
  };
};
