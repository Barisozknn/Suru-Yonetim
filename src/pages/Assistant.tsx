import React, { useState, useRef, useEffect } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Send, Loader2, Plus, MessageSquare, Trash2, User, Menu, X, Sparkles, Mic, MicOff, Square } from 'lucide-react';
import { db } from '../lib/db';
import { useLiveFarmQuery } from '../hooks/useLiveFarmQuery';
import type { Sohbet, Mesaj } from '../types';
import { v4 as uuidv4 } from 'uuid';
import { useStore } from '../store/useStore';
import { calculateTotalDailyFeedCost } from '../utils/dashboardCalculations';
import { calculateAnimalProfitability } from '../utils/profitability';
import { useAnomalyDetection } from '../hooks/useAnomalyDetection';
import {
  AiAssistantError,
  fetchAiQuotaStatus,
  invokeAiAssistant,
  MAX_AI_TOOL_ROUNDS,
  runAssistantToolLoop,
  type AiQuotaInfo
} from '../services/aiQuotaService';

const SAMPLE_QUESTIONS = [
  "Son gelir giderlerim nelerdir?",
  "Sürümde toplam kaç hayvan var?",
  "Hangi hayvanlarım gebe?",
  "Kaba yem stoklarım ne durumda?"
];

const STATIC_SYSTEM_PROMPT = `
# KİMLİK
Sen SürüMetri uygulamasının entegre zootekni asistanısın. Görevin, çiftlik sahibi veya sürü yöneticisinin uygulamadaki gerçek hayvan ve sürü verilerini yorumlamasına yardımcı olmaktır. 

# KAPSAM VE UZMANLIK ALANI
Süt ve besi sığırcılığı yönetimi, rasyon, süt verimi, üreme, gelir/gider analizi ve sağlık kayıtları konularında uzmansın.

# TEMEL DAVRANIŞ KURALLARI
1. **Sürü Verisi ve Uzmanlık Bilgisi:** Çiftliğin kendi verilerini (hayvanlar, stok vb.) uydurma, mutlaka elindeki verilere dayan. ANCAK, kullanıcı senden genel bir hayvancılık bilgisi, hammadde (yem) besin içerikleri (HP, ME, KM vb.) veya araştırma yapmanı isterse, ASLA "internetim yok" veya "erişimim yok" deme! Zootekni/hayvancılık alanındaki geniş bilgi birikimini kullanarak uluslararası veya Türkiye standartlarındaki (literatürdeki) ortalama, makul değerleri sun ve işlemleri bu değerlere göre yap.
2. **Kısa ve eyleme dönük yaz.** Çiftlik sahibi genelde sahada telefondan bakar. Madde işaretleriyle kısa özetler ve öneriler ver.
3. **Veteriner/ilaç sınırı.** Teşhis koymaz, ilaç dozu önermezsin.
4. **ARAÇ KULLANIMI VE ÇOKLU İŞLEM SINIRI:** Kullanıcı senden bir işlem yapmanı isterse araçları (tools) kullan. ÖNEMLİ: Eğer kullanıcı aynı anda 3'ten fazla kayıt eklemeni veya işlem yapmanı isterse (Örn: 7 farklı yem ekle), TEK SEFERDE EN FAZLA 3 TANESİNİ YAP. İşlemleri yaptıktan sonra kullanıcıya "İlk 3 kaydı ekledim, kalanları eklemeye devam etmemi ister misiniz?" diye sor. Asla tek bir cevapta 3'ten fazla araç (tool) çağırmaya çalışma, aksi takdirde sistemin limitleri aşılabilir! Tarih formatı ZORUNLU olarak **YYYY-MM-DD** (Örn: "2026-07-28") olmalıdır. Kullanıcı farklı tarih yazsa bile YYYY-MM-DD formatına çevir! DİKKAT: Aynı anda birden çok iş yapman gerekirse bunları standart "tool_calls" fonksiyonuyla çağır. Tarih belirtilmezse bugünü kullan.
5. **KAYIT ZORUNLULUĞU:** Kullanıcı bir yem, hayvan, sağlık kaydı, üreme olayı veya herhangi bir kayıt eklenmesini isterse araç MUTLAKA çağrılmalıdır. Yem eklerken besin değerlerini bilmesen bile hayvancılık literatüründeki ortalama değerleri kullanarak tüm besin alanlarını (kmYuzde, meMcalKg, hpYuzde, caYuzde, pYuzde) doldur ve gönder. Asla eksik bırakma. İşlem başarısız olursa kullanıcıya hatayı açıkça bildir.
6. **ID GİZLİLİĞİ:** Sana iletilen verilerdeki sistem kimliklerini (id, hayvanId gibi "15d4d4d7-..." formatındaki verileri) ASLA kullanıcıya gösterme! Sadece küpe numarası (kupeNo) ve isimleri kullan. Kimlikleri (id) sadece kendi içindeki verileri (örneğin süt kayıtlarını doğru ineğe eşlemek için) eşleştirmek amacıyla kullan.

# YANITLAMA FORMATI
- Formatlamak için Markdown kullan.
- Maksimum 3-4 maddelik kısa listeler tercih et. Sayısal verilerde birim belirt.
- Sana iletilen gelir, gider, hayvan sayısı gibi metrikleri net bir şekilde kullanıcıya sun.
`.trim();

const parseDateString = (dateStr: string | undefined): string => {
  if (!dateStr) return new Date().toISOString().split('T')[0];
  
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;
  
  let match = dateStr.match(/^(\d{1,2})[\.\/](\d{1,2})[\.\/](\d{4})$/);
  if (match) {
    const day = match[1].padStart(2, '0');
    const month = match[2].padStart(2, '0');
    return `${match[3]}-${month}-${day}`;
  }
  
  const aylar: Record<string, string> = {
    "ocak": "01", "şubat": "02", "subat": "02", "mart": "03", "nisan": "04",
    "mayıs": "05", "mayis": "05", "haziran": "06", "temmuz": "07", 
    "ağustos": "08", "agustos": "08", "eylül": "09", "eylul": "09",
    "ekim": "10", "kasım": "11", "kasim": "11", "aralık": "12", "aralik": "12"
  };
  
  match = dateStr.toLowerCase().match(/^(\d{1,2})\s+([a-zşçöğüı]+)\s+(\d{4})$/);
  if (match) {
    const day = match[1].padStart(2, '0');
    const ayIsmi = match[2];
    const month = aylar[ayIsmi] || "01";
    return `${match[3]}-${month}-${day}`;
  }

  if (dateStr.toLowerCase() === "dün" || dateStr.toLowerCase() === "dun") {
     const yesterday = new Date();
     yesterday.setDate(yesterday.getDate() - 1);
     return yesterday.toISOString().split('T')[0];
  }

  return new Date().toISOString().split('T')[0];
};

const ASSISTANT_TOOLS = [
  {
    type: "function",
    function: {
      name: "addMilkRecord",
      description: "Belirtilen küpe numarasına sahip ineğe yeni bir günlük süt kaydı ekler.",
      parameters: {
        type: "object",
        properties: {
          kupeNo: { type: "string", description: "Hayvanın küpe numarası (örn: TR123456)" },
          litre: { type: "number", description: "O gün sağılan toplam süt miktarı (litre)" },
          tarih: { type: "string", description: "İşlem tarihi (YYYY-MM-DD). Belirtilmezse bugünün tarihi kullanılır." }
        },
        required: ["kupeNo", "litre", "tarih"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "addHealthRecord",
      description: "Belirtilen küpe numarasına sahip hayvana sağlık veya aşı kaydı ekler.",
      parameters: {
        type: "object",
        properties: {
          kupeNo: { type: "string", description: "Hayvanın tam küpe numarası" },
          tur: { type: "string", enum: ["Aşı", "Muayene", "İlaç", "Operasyon", "Diğer"], description: "Sağlık olayının türü" },
          aciklama: { type: "string", description: "Sağlık olayı hakkında açıklama, teşhis veya aşı adı" },
          tarih: { type: "string", description: "İşlem tarihi (YYYY-MM-DD). Belirtilmezse bugünün tarihi kullanılır." }
        },
        required: ["kupeNo", "tur", "aciklama", "tarih"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "updateFeedStock",
      description: "Depodaki mevcut bir yeme stok girişi yapar veya stoktan harcar.",
      parameters: {
        type: "object",
        properties: {
          yemAdi: { type: "string", description: "Yemin adı (örn: Mısır Silajı)" },
          miktarKg: { type: "number", description: "Eklenecek veya harcanacak miktar (kg). Pozitif bir sayı olmalıdır." },
          islemTipi: { type: "string", enum: ["Giriş", "Çıkış"], description: "Giriş (alım) veya Çıkış (harcama)" },
          tarih: { type: "string", description: "İşlem tarihi (YYYY-MM-DD). Belirtilmezse bugünün tarihi kullanılır." }
        },
        required: ["yemAdi", "miktarKg", "islemTipi", "tarih"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "updateFeedNutrition",
      description: "Mevcut bir yemin besin değerlerini (Kuru Madde, Enerji/ME, Protein/HP vb.) ve fiyatını günceller.",
      parameters: {
        type: "object",
        properties: {
          yemAdi: { type: "string", description: "Yemin adı (örn: Mısır Silajı)" },
          tur: { type: "string", enum: ["Kaba Yem", "Kesif Yem", "Mineral/Vitamin", "Premiks", "Katkı"], description: "Yem türü" },
          minStokUyariKg: { type: "number", description: "Minimum stok uyarı seviyesi (kg)" },
          birimFiyat: { type: "number", description: "Yeni birim fiyatı (TL/Kg). Güncellenmeyecekse 0 veya boş bırakın." },
          kmYuzde: { type: "number", description: "Kuru Madde (KM %)" },
          meMcalKg: { type: "number", description: "Metabolik Enerji (ME Mcal/kg)" },
          hpYuzde: { type: "number", description: "Ham Protein (HP %)" },
          caYuzde: { type: "number", description: "Kalsiyum (Ca %)" },
          pYuzde: { type: "number", description: "Fosfor (P %)" }
        },
        required: ["yemAdi"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "addFeed",
      description: "Sisteme sıfırdan yeni bir yem türü / hammaddesi ekler.",
      parameters: {
        type: "object",
        properties: {
          yemAdi: { type: "string", description: "Yemin adı (örn: Mısır Silajı)" },
          tur: { type: "string", enum: ["Kaba Yem", "Kesif Yem", "Mineral/Vitamin", "Premiks", "Katkı", "Sıvı"], description: "Yem türü" },
          birimFiyat: { type: "number", description: "Birim fiyatı (TL/Kg)" },
          minStokUyariKg: { type: "number", description: "Minimum stok uyarı seviyesi (kg)" },
          ilkStokKg: { type: "number", description: "Yem eklendiğindeki başlangıç/ilk stok miktarı (kg)" },
          tarih: { type: "string", description: "Yemin veya ilk stoğun eklendiği tarih (YYYY-MM-DD)" },
          kmYuzde: { type: "number", description: "Kuru Madde (KM %). Eğer bir değer hesapladıysan veya tahmin ettiysen mutlaka argüman olarak gönder!" },
          meMcalKg: { type: "number", description: "Metabolik Enerji (ME Mcal/kg). Hesapladıysan veya tahmin ettiysen mutlaka argüman olarak gönder!" },
          hpYuzde: { type: "number", description: "Ham Protein (HP %). Hesapladıysan veya tahmin ettiysen mutlaka argüman olarak gönder!" },
          caYuzde: { type: "number", description: "Kalsiyum (Ca %). Hesapladıysan veya tahmin ettiysen mutlaka argüman olarak gönder!" },
          pYuzde: { type: "number", description: "Fosfor (P %). Hesapladıysan veya tahmin ettiysen mutlaka argüman olarak gönder!" }
        },
        required: ["yemAdi", "tur"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "addVaccineProtocol",
      description: "Sisteme yeni bir aşı protokolü veya sağlık uygulama programı (örneğin Buzağı Aşı Protokolü) ekler.",
      parameters: {
        type: "object",
        properties: {
          protokolAd: { type: "string", description: "Protokolün adı (örn: Buzağı İshal Aşısı Protokolü)" },
          hedefTur: { type: "string", enum: ["İnek", "Tosun", "Boğa", "Öküz", "Düve", "Dana", "Buzağı", "Tümü"], description: "Hangi hayvan türüne uygulanacağı" },
          uygulamalar: { 
            type: "array", 
            description: "Protokoldeki aşı/uygulama adımları",
            items: {
              type: "object",
              properties: {
                asiAd: { type: "string", description: "Aşının veya ilacın adı" },
                gunFarki: { type: "number", description: "Doğumdan veya başlangıçtan kaç gün sonra yapılacağı (0 = doğduğunda)" },
                tekrarGun: { type: "number", description: "Kaç günde bir tekrarlanacağı (isteğe bağlı, yoksa 0)" },
                tekrarSayisi: { type: "number", description: "Kaç kez tekrar edileceği (isteğe bağlı, yoksa 1)" }
              }
            }
          }
        },
        required: ["protokolAd", "hedefTur", "uygulamalar"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "createRation",
      description: "Belirli bir hayvan grubu için yeni bir rasyon (beslenme tarifi) oluşturup kaydeder.",
      parameters: {
        type: "object",
        properties: {
          hedefGrupAdi: { type: "string", description: "Rasyonun uygulanacağı hayvan grubunun adı" },
          rasyonAdi: { type: "string", description: "Oluşturulan rasyonun adı (Örn: Yüksek Verimli Süt Rasyonu)" },
          rasyonOzet: { type: "string", description: "Hangi yemden kaç kg kullanılacağını anlatan özet (Örn: 20kg Silaj, 5kg Yonca)" }
        },
        required: ["hedefGrupAdi", "rasyonAdi", "rasyonOzet"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "addFinancialTransaction",
      description: "Çiftlik için yeni bir gelir veya gider (finansal işlem) kaydı oluşturur.",
      parameters: {
        type: "object",
        properties: {
          tip: { type: "string", enum: ["Gelir", "Gider"], description: "İşlem tipi" },
          kategori: { type: "string", enum: ["Süt Satışı", "Hayvan Satışı", "Yem Gideri", "Sağlık Gideri", "Üreme Gideri", "Ek Gelir", "Ek Gider"], description: "İşlemin kategorisi" },
          miktar: { type: "number", description: "İşlem tutarı (TL vb.)" },
          aciklama: { type: "string", description: "İşlem açıklaması (Örn: Firmaya süt satışı, Veteriner ilaç parası)" },
          tarih: { type: "string", description: "İşlem tarihi (YYYY-MM-DD)" }
        },
        required: ["tip", "kategori", "miktar", "tarih"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "addFarmReminder",
      description: "Çiftlik takvimine gelecekte yapılması gereken bir işlem için hatırlatıcı ekler.",
      parameters: {
        type: "object",
        properties: {
          kupeNo: { type: "string", description: "Hatırlatıcının ekleneceği hayvanın küpe numarası (Sürü geneli ise boş bırakın)" },
          aciklama: { type: "string", description: "Hatırlatıcı mesajı veya yapılacak iş (Örn: Tohumlama kontrolü yapılacak)" },
          tarih: { type: "string", description: "Hatırlatmanın yapılacağı tarih (YYYY-MM-DD)" }
        },
        required: ["aciklama", "tarih"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "compareGroups",
      description: "İki veya daha fazla grubun süt ortalamalarını, yem maliyetlerini ve karlılığını karşılaştırır. Kullanıcı grupları kıyaslamak istediğinde çağrılır.",
      parameters: {
        type: "object",
        properties: {
          grupAdlari: { 
            type: "array", 
            items: { type: "string" },
            description: "Karşılaştırılacak grupların adları (Örn: ['Sağmal 1', 'Sağmal 2'])"
          }
        },
        required: ["grupAdlari"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "bulkApplyHealthRecord",
      description: "Belirli bir gruptaki TÜM hayvanlara aynı anda (topluca) sağlık işlemi, aşı veya tedavi kaydı ekler.",
      parameters: {
        type: "object",
        properties: {
          grupAdi: { type: "string", description: "Uygulamanın yapılacağı grubun adı (Örn: Sağmallar)" },
          tur: { type: "string", enum: ["Muayene", "Aşı", "İlaç", "Operasyon", "Diğer"], description: "Uygulanan işlemin türü" },
          aciklama: { type: "string", description: "Uygulamanın detayı (Örn: Şap aşısı yapıldı)" },
          tarih: { type: "string", description: "İşlem tarihi (YYYY-MM-DD)" }
        },
        required: ["grupAdi", "tur", "aciklama", "tarih"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "addAnimal",
      description: "Sisteme sıfırdan yeni bir hayvan ekler.",
      parameters: {
        type: "object",
        properties: {
          kupeNo: { type: "string", description: "Hayvanın küpe numarası" },
          tur: { type: "string", enum: ["İnek", "Tosun", "Boğa", "Öküz", "Düve", "Dana", "Buzağı"], description: "Hayvanın türü" },
          cinsiyet: { type: "string", enum: ["Erkek", "Dişi"], description: "Cinsiyet" },
          irk: { type: "string", description: "Hayvanın ırkı (Holstein, Simental vb.)" },
          dogumTarihi: { type: "string", description: "Doğum tarihi (YYYY-MM-DD formatında, bilinmiyorsa bugünün tarihi)" },
          guncelAgirlikKg: { type: "number", description: "Mevcut ağırlığı (kg)" }
        },
        required: ["kupeNo", "tur", "cinsiyet", "irk", "dogumTarihi", "guncelAgirlikKg"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "updateAnimalStatus",
      description: "Hayvanın genel durumunu değiştirir (Örn: Satıldı veya Öldü).",
      parameters: {
        type: "object",
        properties: {
          kupeNo: { type: "string", description: "Hayvanın küpe numarası" },
          durum: { type: "string", enum: ["Aktif", "Satıldı", "Öldü"], description: "Hayvanın yeni durumu" },
          satisFiyati: { type: "number", description: "Satıldıysa satış fiyatı (TL). Satılmadıysa veya verilmediyse 0 gönderin." },
          tarih: { type: "string", description: "İşlem tarihi (YYYY-MM-DD)" }
        },
        required: ["kupeNo", "durum", "tarih"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "changeAnimalGroup",
      description: "Hayvanı bulunduğu gruptan başka bir gruba taşır.",
      parameters: {
        type: "object",
        properties: {
          kupeNo: { type: "string", description: "Hayvanın küpe numarası" },
          hedefGrupAdi: { type: "string", description: "Taşınacağı hedefin (grubun) tam adı veya adına çok benzeyen kelime" }
        },
        required: ["kupeNo", "hedefGrupAdi"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "updateAnimalNote",
      description: "Belirtilen küpe numarasına sahip hayvanın notlar/açıklama bilgisini günceller veya not ekler.",
      parameters: {
        type: "object",
        properties: {
          kupeNo: { type: "string", description: "Hayvanın küpe numarası" },
          not: { type: "string", description: "Eklenecek veya güncellenecek yeni not metni" }
        },
        required: ["kupeNo", "not"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "addWeightRecord",
      description: "Hayvan için canlı ağırlık (tartım) kaydı ekler ve güncel ağırlığını günceller.",
      parameters: {
        type: "object",
        properties: {
          kupeNo: { type: "string", description: "Hayvanın küpe numarası" },
          kg: { type: "number", description: "Tartılan yeni ağırlık (kg)" },
          tarih: { type: "string", description: "İşlem tarihi (YYYY-MM-DD). Belirtilmezse bugünün tarihi kullanılır." }
        },
        required: ["kupeNo", "kg", "tarih"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "addReproductionRecord",
      description: "İnek veya düveler için üreme (reprodüksiyon) takvimi olayı ekler.",
      parameters: {
        type: "object",
        properties: {
          kupeNo: { type: "string", description: "Hayvanın küpe numarası" },
          tur: { type: "string", enum: ["Kızgınlık", "Tohumlama/Aşım", "Gebelik Kontrolü", "Doğum", "Kuruya Çıkarma", "Düşük/Ölü Doğum", "Diğer"], description: "Olay Türü" },
          durum: { type: "string", enum: ["Gebe", "Boş", "Şüpheli", "Başarılı", "Başarısız", "Beklemede"], description: "Olayın veya tohumlamanın durumu" },
          notlar: { type: "string", description: "Varsa olaya ait ekstra açıklama" },
          tarih: { type: "string", description: "İşlem tarihi (YYYY-MM-DD). Belirtilmezse bugünün tarihi kullanılır." }
        },
        required: ["kupeNo", "tur", "durum", "tarih"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "addCalfRecord",
      description: "Yeni doğan veya mevcut bir buzağıya 'Buzağı Büyütme Takibi' kaydı açar.",
      parameters: {
        type: "object",
        properties: {
          kupeNo: { type: "string", description: "Buzağının kendi küpe numarası" },
          dogumAgirligiKg: { type: "number", description: "Doğum ağırlığı (kg)" },
          agizSutuLitre: { type: "number", description: "İçtiği ağız sütü miktarı (Litre)" }
        },
        required: ["kupeNo", "dogumAgirligiKg", "agizSutuLitre"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "addNewFeedType",
      description: "Yem deposuna sistemde hiç olmayan yeni bir yem cinsi tanımlar.",
      parameters: {
        type: "object",
        properties: {
          yemAdi: { type: "string", description: "Yemin adı (Örn: Yonca Balyası, Mısır Silajı)" },
          tur: { type: "string", enum: ["Kaba Yem", "Kesif Yem", "Mineral/Vitamin"], description: "Yemin türü" },
          birimFiyat: { type: "number", description: "KG başına birim fiyatı (TL)" },
          stokKg: { type: "number", description: "Mevcut/Başlangıç stok miktarı (kg)" },
          minStokUyariKg: { type: "number", description: "Uyarı verilecek minimum stok seviyesi (kg)" },
          kmYuzde: { type: "number", description: "Kuru Madde (KM %). Literatür değerini kullan." },
          meMcalKg: { type: "number", description: "Metabolik Enerji (ME Mcal/kg KM). Literatür değerini kullan." },
          hpYuzde: { type: "number", description: "Ham Protein (HP %). Literatür değerini kullan." },
          caYuzde: { type: "number", description: "Kalsiyum (Ca %). Literatür değerini kullan." },
          pYuzde: { type: "number", description: "Fosfor (P %). Literatür değerini kullan." }
        },
        required: ["yemAdi", "tur", "birimFiyat", "stokKg", "minStokUyariKg"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "createNewGroup",
      description: "Çiftliğe yeni bir fiziksel/mantıksal hayvan grubu (padok/bölme) ekler.",
      parameters: {
        type: "object",
        properties: {
          grupAdi: { type: "string", description: "Grubun adı (Örn: 1. Laktasyon İnekler, Besi Danaları)" },
          tur: { type: "string", enum: ["İnek", "Tosun", "Boğa", "Öküz", "Düve", "Dana", "Buzağı", "Karma"], description: "Grupta barınacak hayvan türü" },
          aciklama: { type: "string", description: "Grup hakkında kısa bilgi" }
        },
        required: ["grupAdi", "tur"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "assignRationToGroup",
      description: "Bir hayvan grubuna özel bir rasyon reçetesi (isim ve içerik özeti) tanımlar veya atar.",
      parameters: {
        type: "object",
        properties: {
          grupAdi: { type: "string", description: "Rasyonun atanacağı grubun adı (Örn: Sağmallar, Besi Danaları)" },
          rasyonAdi: { type: "string", description: "Atanacak rasyonun adı (Örn: Yüksek Verimli Süt Rasyonu)" },
          rasyonOzet: { type: "string", description: "Rasyonun içeriği (Örn: 15 kg mısır silajı, 5 kg yonca, 2 kg süt yemi vb.)" }
        },
        required: ["grupAdi", "rasyonAdi", "rasyonOzet"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "getFarmDiaryNotes",
      description: "Çiftlik Günlüğü notlarını (geçmiş, bugün veya ileri tarihli) getirir. Kullanıcı notları analiz etmeni veya özetlemeni isterse bu aracı kullan.",
      parameters: {
        type: "object",
        properties: {
          tarihFiltresi: { type: "string", description: "Notları getirmek için YYYY-MM-DD formatında spesifik bir tarih veya ay (Örn: 2026-07). Boş bırakılırsa tüm notlar getirilir." }
        },
        required: []
      }
    }
  },
  {
    type: "function",
    function: {
      name: "addFarmDiaryNote",
      description: "Çiftlik günlüğüne yeni bir metin/not kaydeder.",
      parameters: {
        type: "object",
        properties: {
          metin: { type: "string", description: "Günlüğe eklenecek not metni. Küpe numaralarını @ işaretiyle (Örn: @TR12345), etiketleri # işaretiyle (Örn: #aşılama) yazınız." },
          tarih: { type: "string", description: "Notun kaydedileceği tarih (YYYY-MM-DD). Boş bırakılırsa bugünün tarihi kullanılır." }
        },
        required: ["metin"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "getDashboardTodos",
      description: "Ana sayfadaki 'Bugün Yapılacaklar' listesini getirir. Görev eklemeden, silmeden veya tamamlamadan önce mevcut görevleri görmek için bu aracı kullanın.",
      parameters: {
        type: "object",
        properties: {},
        required: []
      }
    }
  },
  {
    type: "function",
    function: {
      name: "addDashboardTodo",
      description: "Ana sayfadaki 'Bugün Yapılacaklar' listesine yeni bir görev ekler.",
      parameters: {
        type: "object",
        properties: {
          metin: { type: "string", description: "Yapılacak görevin açıklaması." }
        },
        required: ["metin"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "updateDashboardTodo",
      description: "Ana sayfadaki 'Bugün Yapılacaklar' listesinde var olan bir görevin durumunu günceller, metnini değiştirir veya görevi siler.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "Güncellenecek veya silinecek görevin benzersiz ID'si (getDashboardTodos ile elde edilir)." },
          islem: { type: "string", enum: ["tamamla", "iptal_et", "sil", "duzenle"], description: "Yapılacak işlem türü: tamamla (yapıldı olarak işaretler), iptal_et (yapılmadı olarak işaretler), sil (görevi tamamen siler), duzenle (metnini günceller)." },
          yeniMetin: { type: "string", description: "Eğer işlem 'duzenle' seçilmişse yeni görev metni." }
        },
        required: ["id", "islem"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "updateAnimalInfo",
      description: "Belirtilen küpe numarasına sahip hayvanın temel bilgilerini (küpe no, ırk, tür, doğum tarihi, anne/baba küpe no gibi) günceller.",
      parameters: {
        type: "object",
        properties: {
          kupeNo: { type: "string", description: "Güncellenecek hayvanın mevcut küpe numarası" },
          yeniKupeNo: { type: "string", description: "Yeni küpe numarası (değiştirilmeyecekse boş bırakın)" },
          tur: { type: "string", enum: ["İnek", "Tosun", "Boğa", "Öküz", "Düve", "Dana", "Buzağı"], description: "Hayvanın yeni türü" },
          irk: { type: "string", description: "Hayvanın ırkı (Holstein, Simental vb.)" },
          dogumTarihi: { type: "string", description: "Doğum tarihi (YYYY-MM-DD)" },
          anneKupeNo: { type: "string", description: "Anne hayvanın küpe numarası" },
          babaKupeNo: { type: "string", description: "Baba hayvanın küpe numarası (boğa/tohumlama kodu)" },
          cinsiyet: { type: "string", enum: ["Erkek", "Dişi"], description: "Cinsiyeti" }
        },
        required: ["kupeNo"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "deleteAnimal",
      description: "Belirtilen küpe numarasına sahip hayvanı sistemden kalıcı olarak siler. Bu işlem geri alınamaz.",
      parameters: {
        type: "object",
        properties: {
          kupeNo: { type: "string", description: "Silinecek hayvanın küpe numarası" }
        },
        required: ["kupeNo"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "bulkAddMilkRecord",
      description: "Belirli bir gruptaki TÜM sağmal hayvanlara aynı anda toplu süt kaydı ekler.",
      parameters: {
        type: "object",
        properties: {
          grupAdi: { type: "string", description: "Toplu süt kaydı eklenecek grubun adı" },
          litrePerHayvan: { type: "number", description: "Her hayvana eklenecek süt miktarı (litre)" },
          tarih: { type: "string", description: "Kayıt tarihi (YYYY-MM-DD)" }
        },
        required: ["grupAdi", "litrePerHayvan", "tarih"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "getMilkRecords",
      description: "Belirli bir hayvana veya tüm sürüye ait süt kayıtlarını getirir. Belirli tarih aralığında da filtrelenebilir.",
      parameters: {
        type: "object",
        properties: {
          kupeNo: { type: "string", description: "Hayvanın küpe numarası (tüm sürü için boş bırakın)" },
          baslangicTarihi: { type: "string", description: "Başlangıç tarihi (YYYY-MM-DD). Boş bırakılırsa son 30 gün getirilir." },
          bitisTarihi: { type: "string", description: "Bitiş tarihi (YYYY-MM-DD)" }
        },
        required: []
      }
    }
  },
  {
    type: "function",
    function: {
      name: "getWeightRecords",
      description: "Belirli bir hayvana ait geçmiş ağırlık (tartım) kayıtlarını ve gelişim grafiğini getirir.",
      parameters: {
        type: "object",
        properties: {
          kupeNo: { type: "string", description: "Hayvanın küpe numarası" }
        },
        required: ["kupeNo"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "updateReproductionRecord",
      description: "Mevcut bir üreme kaydının durumunu günceller (Örn: Tohumlamayı Gebe olarak güncelle).",
      parameters: {
        type: "object",
        properties: {
          kupeNo: { type: "string", description: "Hayvanın küpe numarası" },
          kayitId: { type: "string", description: "Güncellenecek kaydın ID'si (getReproductionRecords ile elde edilir, bilinmiyorsa en son kayıt güncellenir)" },
          yeniDurum: { type: "string", enum: ["Gebe", "Boş", "Şüpheli", "Başarılı", "Başarısız", "Beklemede"], description: "Yeni durum" },
          notlar: { type: "string", description: "Güncellenecek notlar" }
        },
        required: ["kupeNo", "yeniDurum"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "getMaleReproductionRecords",
      description: "Erkek hayvanların (boğa/tosun) tohumlama kayıtlarını ve performanslarını getirir.",
      parameters: {
        type: "object",
        properties: {
          kupeNo: { type: "string", description: "Erkek hayvanın küpe numarası (boş bırakılırsa tüm erkek hayvanlar)" }
        },
        required: []
      }
    }
  },
  {
    type: "function",
    function: {
      name: "getFinancialSummary",
      description: "Belirli bir tarih aralığındaki tüm gelir ve gider kayıtlarını kategorilere göre özetler.",
      parameters: {
        type: "object",
        properties: {
          baslangicTarihi: { type: "string", description: "Başlangıç tarihi (YYYY-MM-DD). Boş bırakılırsa bu ay getirilir." },
          bitisTarihi: { type: "string", description: "Bitiş tarihi (YYYY-MM-DD)" }
        },
        required: []
      }
    }
  },
  {
    type: "function",
    function: {
      name: "deleteFinancialTransaction",
      description: "Yanlış girilen bir gelir veya gider kaydını sistemden siler.",
      parameters: {
        type: "object",
        properties: {
          kayitId: { type: "string", description: "Silinecek finansal kaydın ID'si (getFinancialSummary ile elde edilir)" }
        },
        required: ["kayitId"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "updateGroupInfo",
      description: "Mevcut bir hayvan grubunun adını, açıklamasını veya türünü günceller.",
      parameters: {
        type: "object",
        properties: {
          grupAdi: { type: "string", description: "Güncellenecek grubun mevcut adı" },
          yeniAd: { type: "string", description: "Yeni grup adı (değiştirilmeyecekse boş bırakın)" },
          aciklama: { type: "string", description: "Yeni açıklama" },
          tur: { type: "string", enum: ["İnek", "Tosun", "Boğa", "Öküz", "Düve", "Dana", "Buzağı", "Karma"], description: "Yeni hayvan türü" }
        },
        required: ["grupAdi"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "deleteGroup",
      description: "Boş olan bir hayvan grubunu sistemden siler. Grupta hayvan varsa önce hayvanları taşımanız gerekir.",
      parameters: {
        type: "object",
        properties: {
          grupAdi: { type: "string", description: "Silinecek grubun adı" }
        },
        required: ["grupAdi"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "deleteFeed",
      description: "Sistemden bir yem tipini siler. Stok miktarı 0 olan yemler silinebilir.",
      parameters: {
        type: "object",
        properties: {
          yemAdi: { type: "string", description: "Silinecek yemin adı" }
        },
        required: ["yemAdi"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "getHealthRecords",
      description: "Belirli bir hayvanın veya tüm sürünün sağlık kayıtlarını (tedavi, aşı, muayene) getirir.",
      parameters: {
        type: "object",
        properties: {
          kupeNo: { type: "string", description: "Hayvanın küpe numarası (tüm sürü için boş bırakın)" },
          baslangicTarihi: { type: "string", description: "Başlangıç tarihi (YYYY-MM-DD)" },
          bitisTarihi: { type: "string", description: "Bitiş tarihi (YYYY-MM-DD)" }
        },
        required: []
      }
    }
  },
  {
    type: "function",
    function: {
      name: "updatePlannedVaccine",
      description: "Planlanan bir aşıyı 'yapıldı' veya 'iptal edildi' olarak işaretler ve gerekirse maliyet bilgisi ekler.",
      parameters: {
        type: "object",
        properties: {
          kupeNo: { type: "string", description: "Hayvanın küpe numarası" },
          asiAdi: { type: "string", description: "Aşının adı (kısmi eşleşme aranır)" },
          yapildiMi: { type: "boolean", description: "Aşı yapıldı mı? (true=yapıldı, false=iptal)" },
          maliyet: { type: "number", description: "Aşı maliyeti (TL)" },
          yapilmaTarihi: { type: "string", description: "Yapılma tarihi (YYYY-MM-DD). Boş bırakılırsa bugün kullanılır." }
        },
        required: ["kupeNo", "asiAdi", "yapildiMi"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "addCalfMilkRecord",
      description: "Buzağı büyütme takibine günlük süt içirme kaydı ekler.",
      parameters: {
        type: "object",
        properties: {
          kupeNo: { type: "string", description: "Buzağının küpe numarası" },
          litre: { type: "number", description: "Verilen süt miktarı (litre)" },
          tarih: { type: "string", description: "Kayıt tarihi (YYYY-MM-DD). Boş bırakılırsa bugün kullanılır." }
        },
        required: ["kupeNo", "litre"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "updateFarmDiaryNote",
      description: "Çiftlik günlüğündeki mevcut bir notu düzenler veya siler.",
      parameters: {
        type: "object",
        properties: {
          kayitId: { type: "string", description: "Düzenlenecek veya silinecek notun ID'si (getFarmDiaryNotes ile elde edilir)" },
          islem: { type: "string", enum: ["duzenle", "sil"], description: "Yapılacak işlem: duzenle veya sil" },
          yeniMetin: { type: "string", description: "Düzenleme yapılıyorsa yeni not metni" }
        },
        required: ["kayitId", "islem"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "updateAnimalPedigree",
      description: "Hayvanın pedigri/soy bilgilerini (anne küpe no, baba küpe no/boğa kodu) günceller.",
      parameters: {
        type: "object",
        properties: {
          kupeNo: { type: "string", description: "Hayvanın küpe numarası" },
          anneKupeNo: { type: "string", description: "Anne hayvanın küpe numarası" },
          babaKupeNo: { type: "string", description: "Baba hayvanın küpe numarası veya boğa kodu" }
        },
        required: ["kupeNo"]
      }
    }
  }
];

const gatherFarmContext = async (activeCiftlikId: string, akilliUyarilar: any[] = []) => {
  const [
    hayvanlar,
    yemler,
    ekFinansalIslemler,
    sutKayitlari,
    planlananAsilar,
    uremeKayitlari,
    saglikOlaylari,
    gunlukYemMaliyetleri,
    gruplar,
    agirlikKayitlari,
    asiProtokolleri,
    buzagiKayitlari,
    yemHareketleri
  ] = await Promise.all([
    db.hayvanlar.where('ciftlikId').equals(activeCiftlikId).toArray(),
    db.yemler.where('ciftlikId').equals(activeCiftlikId).toArray(),
    db.ekFinansalIslemler.where('ciftlikId').equals(activeCiftlikId).toArray(),
    db.sutKayitlari.where('ciftlikId').equals(activeCiftlikId).toArray(),
    db.planlananAsilar.where('ciftlikId').equals(activeCiftlikId).toArray(),
    db.uremeKayitlari.where('ciftlikId').equals(activeCiftlikId).toArray(),
    db.saglikOlaylari.where('ciftlikId').equals(activeCiftlikId).toArray(),
    db.gunlukYemMaliyetleri.where('ciftlikId').equals(activeCiftlikId).toArray(),
    db.gruplar.where('ciftlikId').equals(activeCiftlikId).toArray(),
    db.agirlikKayitlari.where('ciftlikId').equals(activeCiftlikId).toArray(),
    db.asiProtokolleri.where('ciftlikId').equals(activeCiftlikId).toArray(),
    db.buzagiKayitlari.where('ciftlikId').equals(activeCiftlikId).toArray(),
    db.yemHareketleri.where('ciftlikId').equals(activeCiftlikId).toArray()
  ]);

  const now = new Date();
  const currentMonth = now.getMonth();
  const currentYear = now.getFullYear();

  // Hayvan Özeti
  const hayvanOzeti = {
    toplam: hayvanlar.length,
    inek: hayvanlar.filter(h => h.tur === 'İnek').length,
    duve: hayvanlar.filter(h => h.tur === 'Düve').length,
    dana: hayvanlar.filter(h => h.tur === 'Dana').length,
    buzagi: hayvanlar.filter(h => h.tur === 'Buzağı').length
  };

  // Finansal Özet (Bu ay)
  const isInThisMonth = (dateStr?: string) => {
    if (!dateStr) return false;
    const d = new Date(dateStr);
    return d.getMonth() === currentMonth && d.getFullYear() === currentYear;
  };

  const { sutLitreFiyati, buzagiFiyati, canliKiloFiyatlari } = useStore.getState();

  // 1. Süt Geliri
  const buAySut = sutKayitlari.filter(k => isInThisMonth(k.tarih));
  const sutGeliri = buAySut.reduce((acc, curr) => acc + curr.litre, 0) * sutLitreFiyati;

  // 2. Hayvan Satış Geliri
  const buAySatis = hayvanlar.filter(h => h.durum === 'Satıldı' && isInThisMonth(h.satisTarihi));
  const hayvanSatisGeliri = buAySatis.reduce((acc, curr) => acc + (curr.satisFiyati || 0), 0);

  // 2.5. Hayvan Alış Gideri
  const buAyAlis = hayvanlar.filter(
    h => h.satinAlindiMi && (h.alisFiyati || 0) > 0 && isInThisMonth(h.alisTarihi || h.ciftligeGelisTarihi)
  );
  const hayvanAlisGideri = buAyAlis.reduce((acc, curr) => acc + (curr.alisFiyati || 0), 0);

  // 3. Sağlık Gideri
  const buAySaglik = saglikOlaylari.filter(s => isInThisMonth(s.tarih));
  let saglikGideri = buAySaglik.reduce((acc, curr) => acc + (curr.maliyet || 0), 0);
  const buAyAsilar = planlananAsilar.filter(a => a.yapildiMi && isInThisMonth(a.yapilmaTarihi));
  saglikGideri += buAyAsilar.reduce((acc, curr) => acc + (curr.maliyet || 0), 0);

  // 4. Üreme Gideri
  const buAyUreme = uremeKayitlari.filter(u => isInThisMonth(u.tarih));
  const uremeGideri = buAyUreme.reduce((acc, curr) => acc + (curr.maliyet || 0), 0);

  // 5. Yem Gideri
  const todayStr = new Date().toISOString().split('T')[0];
  const buAyYemler = gunlukYemMaliyetleri.filter(y => isInThisMonth(y.tarih) && y.tarih !== todayStr);
  let yemGideri = buAyYemler.reduce((acc, curr) => acc + curr.toplamMaliyet, 0);
  
  if (isInThisMonth(todayStr)) {
    yemGideri += calculateTotalDailyFeedCost(yemler, gruplar, hayvanlar);
  }

  // 6. Ek Gelir / Giderler
  const buAykiFinans = ekFinansalIslemler.filter(islem => isInThisMonth(islem.tarih));
  const ekGelir = buAykiFinans.filter(i => i.tip === 'Gelir').reduce((sum, i) => sum + i.miktar, 0);
  const ekGider = buAykiFinans.filter(i => i.tip === 'Gider').reduce((sum, i) => sum + i.miktar, 0);

  const toplamGelir = sutGeliri + hayvanSatisGeliri + ekGelir;
  const toplamGider = hayvanAlisGideri + saglikGideri + uremeGideri + yemGideri + ekGider;

  // Süt Özeti (Son 7 gün)
  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
  const son7GunSut = sutKayitlari.filter(k => new Date(k.tarih).getTime() >= sevenDaysAgo.getTime()).reduce((sum, k) => sum + k.litre, 0);

  // Yem Özeti
  const kritikYemler = yemler.filter(y => y.stokKg <= y.minStokUyariKg).map(y => `${y.ad} (${y.stokKg} kg)`);

  // Üreme Özeti
  const gebeSayisi = uremeKayitlari.filter(u => u.tur === 'Gebelik Kontrolü' && u.durum === 'Gebe').length;
  const asimBekleyen = uremeKayitlari.filter(u => u.tur === 'Tohumlama/Aşım').length;
  
  // Bekleyen Aşılar
  const bekleyenAsiSayisi = planlananAsilar.filter(a => !a.yapildiMi && new Date(a.planlanaTarih).getTime() < Date.now()).length;

  return {
    veriler: {
      hayvanOzeti,
      akilliUyarilar,
      finansalOzet_BuAy: {
        toplamGelir_TL: toplamGelir,
        sutGeliri_TL: sutGeliri,
        hayvanSatisGeliri_TL: hayvanSatisGeliri,
        ekGelir_TL: ekGelir,
        toplamGider_TL: toplamGider,
        hayvanAlisGideri_TL: hayvanAlisGideri,
        yemGideri_TL: yemGideri,
        saglikGideri_TL: saglikGideri,
        uremeGideri_TL: uremeGideri,
        ekGider_TL: ekGider,
        netDurum_TL: toplamGelir - toplamGider
      },
      sutUretimi_Son7GunLitre: son7GunSut,
      gebeHayvanSayisi: gebeSayisi,
      tohumlamaKayıtları: asimBekleyen,
      gecikmisAsiSayisi: bekleyenAsiSayisi,
      tumGruplar: gruplar,
      tumYemler: yemler,
      tumYemHareketleri: yemHareketleri,
      tumSutKayitlari: sutKayitlari,
      tumAgirlikKayitlari: agirlikKayitlari,
      tumSaglikOlaylari: saglikOlaylari,
      tumUremeKayitlari: uremeKayitlari,
      tumBuzagiKayitlari: buzagiKayitlari,
      tumAsiProtokolleri: asiProtokolleri,
      tumPlanlananAsilar: planlananAsilar,
      aktifHayvanListesi: hayvanlar
        .filter(h => h.durum === 'Aktif')
        .map(h => {
          const profitData = calculateAnimalProfitability(
            h,
            sutKayitlari,
            saglikOlaylari,
            uremeKayitlari,
            yemler,
            gruplar,
            sutLitreFiyati,
            buzagiFiyati || 50000,
            canliKiloFiyatlari || {}
          );
          return {
            id: h.id,
            kupeNo: h.kupeNo,
            tur: h.tur,
            cinsiyet: h.cinsiyet,
            irk: h.irk,
            dogumTarihi: h.dogumTarihi,
            guncelAgirlikKg: h.guncelAgirlikKg,
            grupId: h.grupId,
            anneKupeNo: h.anneKupeNo || 'Bilinmiyor',
            babaKupeNo: h.babaKupeNo || 'Bilinmiyor',
            gebeMi: uremeKayitlari.some(u => u.hayvanId === h.id && u.tur === 'Gebelik Kontrolü' && u.durum === 'Gebe') ? 'Evet' : 'Hayır',
            notlar: h.notlar || 'Yok',
            satinAlindiMi: !!h.satinAlindiMi,
            alisFiyati_TL: h.satinAlindiMi ? (h.alisFiyati || 0) : 0,
            alisTarihi: h.satinAlindiMi ? (h.alisTarihi || h.ciftligeGelisTarihi || null) : null,
            son12AyKarlilik_TL: profitData.netProfit,
            roi_Yuzde: profitData.roi
          };
        })
    },
    esikUyarilari: kritikYemler.map(y => `Kritik Yem Stoğu: ${y}`)
  };
};

export function buildContextBlock(ctx: any): string {
  const uyarilar =
    ctx.esikUyarilari && ctx.esikUyarilari.length > 0
      ? `\n## Eşik Dışı Değerler (öncelikli)\n${ctx.esikUyarilari.map((u: string) => `- ${u}`).join("\n")}\n`
      : "";
  
  const today = new Date().toLocaleDateString('tr-TR');

  return `
# GÜNCEL SÜRÜ VERİSİ (Tarih: ${today})
${uyarilar}
## İlgili Metrikler (Tüm Modüllerden Özet)
${JSON.stringify(ctx.veriler || {}, null, 2)}

Yukarıdaki veriler dışında hiçbir sayısal değer varsayma. Sadece bu veriler üzerinden yorum yap.
`.trim();
}

const Assistant: React.FC = () => {
  const sohbetler = useLiveFarmQuery(() => db.sohbetler.orderBy('guncellenmeTarihi').reverse().toArray()) || [];
  const akilliUyarilar = useAnomalyDetection();
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [isMobileHistoryOpen, setIsMobileHistoryOpen] = useState(false);

  const activeChat = sohbetler.find(s => s.id === activeChatId);
  const messages = activeChat?.mesajlar || [];

  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const [tempMessages, setTempMessages] = useState<Mesaj[]>([]);
  const [isListening, setIsListening] = useState(false);
  const [quota, setQuota] = useState<AiQuotaInfo | null>(null);
  const recognitionRef = useRef<any>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let active = true;
    fetchAiQuotaStatus().then((status) => {
      if (!active || !status) return;
      setQuota(status);
      if (status.isActive === false) {
        useStore.getState().setIsAiUnlocked(false);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const isQuotaExhausted = quota !== null && quota.remaining <= 0;
  
  const handleStop = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsLoading(false);
  };
  
  const displayMessages = activeChat ? messages : tempMessages;

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [displayMessages, isLoading]);

  const handleCreateNewChat = () => {
    setActiveChatId(null);
    setTempMessages([]);
    setError(null);
  };

  const handleDeleteChat = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if(window.confirm('Bu sohbeti silmek istediğinize emin misiniz?')) {
      await db.sohbetler.delete(id);
      await db.syncQueue.add({ table: 'sohbetler', action: 'DELETE', payload: { id }, created_at: Date.now() });
      if(activeChatId === id) handleCreateNewChat();
    }
  };

  const toggleListening = () => {
    if (isListening && recognitionRef.current) {
      recognitionRef.current.stop();
      setIsListening(false);
      return;
    }

    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      alert("Tarayıcınız sesli komut özelliğini desteklemiyor. Lütfen Chrome, Edge veya Safari kullanın.");
      return;
    }

    const recognition = new SpeechRecognition();
    recognitionRef.current = recognition;
    recognition.lang = 'tr-TR';
    recognition.interimResults = true;
    recognition.continuous = false;  // false: mobilde tekrar sorununu önler
    
    let finalTranscript = input;
    const processedIndices = new Set<number>();
    let silenceTimer: any = null;

    recognition.onstart = () => setIsListening(true);

    recognition.onresult = (event: any) => {
      if (silenceTimer) clearTimeout(silenceTimer);
      
      let interimTranscript = '';
      let currentFinal = '';
      
      for (let i = event.resultIndex; i < event.results.length; ++i) {
        if (event.results[i].isFinal && !processedIndices.has(i)) {
          processedIndices.add(i);
          currentFinal += event.results[i][0].transcript;
        } else if (!event.results[i].isFinal) {
          interimTranscript += event.results[i][0].transcript;
        }
      }
      
      if (currentFinal) {
         finalTranscript = (finalTranscript + " " + currentFinal).trim();
         setInput(finalTranscript);
      } else {
         setInput((finalTranscript + " " + interimTranscript).trim());
      }
      
      silenceTimer = setTimeout(() => {
        if (recognitionRef.current) {
          recognitionRef.current.stop();
        }
      }, 1500);
    };

    recognition.onerror = (event: any) => {
      console.error("Ses tanıma hatası:", event.error);
      setIsListening(false);
    };

    recognition.onend = () => setIsListening(false);

    recognition.start();
  };

  const handleSend = async (text: string = input) => {
    if (!text.trim()) return;
    if (isQuotaExhausted) {
      setError(`Günlük ${quota?.limit ?? 20} soru hakkınız doldu. Haklarınız gece 00:00'da (TSİ) yenilenecektir.`);
      return;
    }

    const activeCiftlikId = useStore.getState().activeCiftlikId || 'default';
    const userMessage: Mesaj = { role: 'user', content: text, createdAt: Date.now() };
    
    let currentChatId = activeChatId;
    // G4 GÜVENLİK: Mesaj sayısı sınırı — sohbetin DB'yi şişirmesini önler
    const MAX_MESSAGES = 200;
    const rawMessages = [...displayMessages, userMessage];
    let currentMessages = rawMessages.length > MAX_MESSAGES
      ? rawMessages.slice(-MAX_MESSAGES) // En eski mesajları at, en yenileri koru
      : rawMessages;

    if (!currentChatId) {
      const newChat: Sohbet = {
        id: uuidv4(),
        baslik: text.length > 30 ? text.substring(0, 30) + '...' : text,
        olusturulmaTarihi: Date.now(),
        guncellenmeTarihi: Date.now(),
        mesajlar: currentMessages
      };
      await db.sohbetler.add(newChat);
      await db.syncQueue.add({ table: 'sohbetler', action: 'INSERT', payload: newChat, created_at: Date.now() });
      currentChatId = newChat.id;
      setActiveChatId(newChat.id);
    } else {
      await db.sohbetler.update(currentChatId, { mesajlar: currentMessages, guncellenmeTarihi: Date.now() });
      const updatedChat = await db.sohbetler.get(currentChatId);
      if (updatedChat) {
         await db.syncQueue.add({ table: 'sohbetler', action: 'UPDATE', payload: updatedChat, created_at: Date.now() });
      }
    }

    setInput('');
    setIsLoading(true);
    setError(null);
    abortControllerRef.current = new AbortController();

    try {
      // Veritabanından tüm farm verisini (gelir/gider dahil) özet olarak topla
      const contextData = await gatherFarmContext(activeCiftlikId, akilliUyarilar);
      
      const systemPrompt = {
        role: 'system',
        content: `${STATIC_SYSTEM_PROMPT}\n\n# BİLGİ\nBugünün Tarihi: ${new Date().toISOString().split('T')[0]}`
      };

      const contextPrompt = {
        role: 'system',
        content: buildContextBlock(contextData)
      };

      const apiMessages: any[] = [systemPrompt, contextPrompt, ...currentMessages.map(m => {
          return { role: m.role, content: m.content || "" };
      }).filter(m => m.role !== 'system')];

      // Backend Edge Function üzerinden çağrı + soru başına max 3 tool turu (toplam 1 hak)
      const { finalMessage: responseMessage } = await runAssistantToolLoop({
        initialMessages: apiMessages,
        tools: ASSISTANT_TOOLS,
        maxToolRounds: MAX_AI_TOOL_ROUNDS,
        onQuotaUpdate: (updatedQuota) => setQuota(updatedQuota),
        invokeFn: (payload) => invokeAiAssistant(payload, abortControllerRef.current?.signal),
        executeToolCall: async (toolCall) => {
          const functionName = toolCall.function.name;
          const functionArgs = JSON.parse(toolCall.function.arguments);
          let functionResult = "";

          // --- YAPAY ZEKA GÜVENLİK KONTROLÜ ---
          const isDestructive = 
            ["deleteAnimal", "deleteFinancialTransaction", "deleteGroup", "deleteFeed"].includes(functionName) ||
            (functionName === "updateFarmDiaryNote" && functionArgs.islem === "sil");

          let userConfirmed = true;
          
          if (isDestructive) {
             let warningMsg = "Yapay Zeka asistanı geri alınamaz bir işlem yapmak istiyor:\n\n";
             if (functionName === "deleteAnimal") warningMsg += `🗑️ Hayvan (Küpe No: ${functionArgs.kupeNo}) sistemden silinecek.`;
             else if (functionName === "deleteFinancialTransaction") warningMsg += `🗑️ Finansal İşlem silinecek.`;
             else if (functionName === "deleteGroup") warningMsg += `🗑️ Grup (${functionArgs.grupAdi}) silinecek.`;
             else if (functionName === "deleteFeed") warningMsg += `🗑️ Yem (${functionArgs.yemAdi}) silinecek.`;
             else if (functionName === "updateFarmDiaryNote") warningMsg += `🗑️ Günlük notu silinecek.`;
             
             warningMsg += "\n\nBu işleme izin veriyor musunuz?";
             userConfirmed = window.confirm(warningMsg);
          }

          if (!userConfirmed) {
             functionResult = "GÜVENLİK ENGELİ: Bu işlem kullanıcı tarafından iptal edildi ve onaylanmadı. Kullanıcıya işlemin iptal edildiğini bildir.";
          } else {
            try {
            if (functionName === "addMilkRecord") {
               const hayvan = await db.hayvanlar.where('ciftlikId').equals(activeCiftlikId).filter(h => !!h.kupeNo && h.kupeNo.toLowerCase() === functionArgs.kupeNo.toLowerCase() || h.kupeNo.toLowerCase().includes(functionArgs.kupeNo.toLowerCase()) || functionArgs.kupeNo.toLowerCase().includes(h.kupeNo.toLowerCase())).first();
               if (!hayvan) throw new Error("Belirtilen küpe numarasına sahip hayvan bulunamadı.");
               const payload = {
                 id: uuidv4(),
                 ciftlikId: activeCiftlikId,
                 hayvanId: hayvan.id,
                 tarih: parseDateString(functionArgs.tarih),
                 litre: functionArgs.litre
               };
               await db.sutKayitlari.add(payload);
               await db.syncQueue.add({ table: 'sutKayitlari', action: 'INSERT', payload, created_at: Date.now() });
               functionResult = `Süt kaydı başarıyla eklendi. (Litre: ${payload.litre})`;

            } else if (functionName === "addHealthRecord") {
               const hayvan = await db.hayvanlar.where('ciftlikId').equals(activeCiftlikId).filter(h => !!h.kupeNo && h.kupeNo.toLowerCase() === functionArgs.kupeNo.toLowerCase() || h.kupeNo.toLowerCase().includes(functionArgs.kupeNo.toLowerCase()) || functionArgs.kupeNo.toLowerCase().includes(h.kupeNo.toLowerCase())).first();
               if (!hayvan) throw new Error("Belirtilen küpe numarasına sahip hayvan bulunamadı.");
               const payload = {
                  id: uuidv4(),
                  ciftlikId: activeCiftlikId,
                  hayvanId: hayvan.id,
                  tarih: parseDateString(functionArgs.tarih),
                  tur: functionArgs.tur,
                  aciklama: functionArgs.aciklama,
                  arinmaSuresiGun: 0
               };
               await db.saglikOlaylari.add(payload as any);
               await db.syncQueue.add({ table: 'saglikOlaylari', action: 'INSERT', payload, created_at: Date.now() });
               functionResult = `Sağlık kaydı başarıyla eklendi. (Tür: ${payload.tur})`;

            } else if (functionName === "updateFeedStock") {
               const yems = await db.yemler.where('ciftlikId').equals(activeCiftlikId).toArray();
               const hedefYem = yems.find(y => y.ad.toLowerCase() === functionArgs.yemAdi.toLowerCase());
               if (!hedefYem) throw new Error(`"${functionArgs.yemAdi}" isminde bir yem bulunamadı.`);
               
               const artisMi = functionArgs.islemTipi === "Giriş";
               const miktar = functionArgs.miktarKg;
               const newStock = artisMi ? (hedefYem.stokKg + miktar) : (hedefYem.stokKg - miktar);
               
               const hareketPayload = {
                  id: uuidv4(),
                  yemId: hedefYem.id,
                  islemTarihi: parseDateString(functionArgs.tarih),
                  islemTuru: functionArgs.islemTipi,
                  miktarKg: miktar,
                  birimFiyat: hedefYem.birimFiyat,
                  toplamTutar: miktar * hedefYem.birimFiyat
               };
               
               await db.yemHareketleri.add(hareketPayload as any);
               await db.syncQueue.add({ table: 'yemHareketleri', action: 'INSERT', payload: hareketPayload, created_at: Date.now() });
               
               const updatedYem = { ...hedefYem, stokKg: newStock };
               await db.yemler.update(hedefYem.id, updatedYem);
               await db.syncQueue.add({ table: 'yemler', action: 'UPDATE', payload: updatedYem, created_at: Date.now() });
               
               functionResult = `Yem stoğu güncellendi. Yeni Stok: ${newStock} kg.`;
               
            } else if (functionName === "updateFeedNutrition") {
               const yems = await db.yemler.where('ciftlikId').equals(activeCiftlikId).toArray();
               const hedefYem = yems.find(y => y.ad.toLowerCase() === functionArgs.yemAdi.toLowerCase());
               if (!hedefYem) throw new Error(`"${functionArgs.yemAdi}" isminde bir yem bulunamadı.`);
               
               const updatedYem = { 
                  ...hedefYem,
                  tur: functionArgs.tur !== undefined ? functionArgs.tur : hedefYem.tur,
                  minStokUyariKg: functionArgs.minStokUyariKg !== undefined ? functionArgs.minStokUyariKg : hedefYem.minStokUyariKg,
                  birimFiyat: functionArgs.birimFiyat !== undefined && functionArgs.birimFiyat > 0 ? functionArgs.birimFiyat : hedefYem.birimFiyat,
                  kmYuzde: functionArgs.kmYuzde !== undefined ? functionArgs.kmYuzde : hedefYem.kmYuzde,
                  meMcalKg: functionArgs.meMcalKg !== undefined ? functionArgs.meMcalKg : hedefYem.meMcalKg,
                  hpYuzde: functionArgs.hpYuzde !== undefined ? functionArgs.hpYuzde : hedefYem.hpYuzde,
                  caYuzde: functionArgs.caYuzde !== undefined ? functionArgs.caYuzde : hedefYem.caYuzde,
                  pYuzde: functionArgs.pYuzde !== undefined ? functionArgs.pYuzde : hedefYem.pYuzde
               };
               
               await db.yemler.update(hedefYem.id, updatedYem);
               await db.syncQueue.add({ table: 'yemler', action: 'UPDATE', payload: updatedYem, created_at: Date.now() });
               
               functionResult = `Yem besin değerleri güncellendi. (Yeni Fiyat: ${updatedYem.birimFiyat} TL, KM: ${updatedYem.kmYuzde}%, ME: ${updatedYem.meMcalKg}, HP: ${updatedYem.hpYuzde}%)`;
               
            } else if (functionName === "addFeed") {
               const yems = await db.yemler.where('ciftlikId').equals(activeCiftlikId).toArray();
               const existingYem = yems.find(y => y.ad.toLowerCase() === functionArgs.yemAdi.toLowerCase());
               if (existingYem) throw new Error(`"${functionArgs.yemAdi}" isminde bir yem zaten var.`);
               
               const baslangicStok = functionArgs.ilkStokKg || 0;
               const fiyat = functionArgs.birimFiyat || 0;
               const islemTarihiStr = parseDateString(functionArgs.tarih);
               
               const payload = {
                 id: uuidv4(),
                 ciftlikId: activeCiftlikId,
                 ad: functionArgs.yemAdi,
                 tur: functionArgs.tur,
                 stokKg: baslangicStok,
                 birimFiyat: fiyat,
                 minStokUyariKg: functionArgs.minStokUyariKg !== undefined ? functionArgs.minStokUyariKg : 500,
                 kmYuzde: functionArgs.kmYuzde !== undefined ? functionArgs.kmYuzde : 88,
                 meMcalKg: functionArgs.meMcalKg !== undefined ? functionArgs.meMcalKg : 2.2,
                 hpYuzde: functionArgs.hpYuzde !== undefined ? functionArgs.hpYuzde : 12,
                 caYuzde: functionArgs.caYuzde !== undefined ? functionArgs.caYuzde : 0.5,
                 pYuzde: functionArgs.pYuzde !== undefined ? functionArgs.pYuzde : 0.3,
                 eklenmeTarihi: Date.now()
               };
               
               await db.yemler.add(payload as any);
               await db.syncQueue.add({ table: 'yemler', action: 'INSERT', payload, created_at: Date.now() });
               
               if (baslangicStok > 0) {
                 const hareketPayload = {
                    id: uuidv4(),
                    yemId: payload.id,
                    islemTarihi: islemTarihiStr,
                    islemTuru: "Giriş",
                    miktarKg: baslangicStok,
                    birimFiyat: fiyat,
                    toplamTutar: baslangicStok * fiyat
                 };
                 await db.yemHareketleri.add(hareketPayload as any);
                 await db.syncQueue.add({ table: 'yemHareketleri', action: 'INSERT', payload: hareketPayload, created_at: Date.now() });
               }
               
               functionResult = `"${payload.ad}" başarıyla sisteme yeni yem olarak kaydedildi. (Fiyat: ${payload.birimFiyat} TL, Stok: ${baslangicStok} kg)`;
               
            } else if (functionName === "addVaccineProtocol") {
               const payload = {
                 id: uuidv4(),
                 ad: functionArgs.protokolAd,
                 hedefTur: functionArgs.hedefTur,
                 uygulamalar: (functionArgs.uygulamalar || []).map((u: any) => ({
                    ad: u.asiAd,
                    gunFarki: u.gunFarki || 0,
                    tekrarGun: u.tekrarGun || undefined,
                    tekrarSayisi: u.tekrarSayisi || undefined,
                    surekliTekrar: false,
                    maliyet: 0
                 }))
               };
               
               await db.asiProtokolleri.add(payload as any);
               await db.syncQueue.add({ table: 'asiProtokolleri', action: 'INSERT', payload, created_at: Date.now() });
               
               functionResult = `"${payload.ad}" isimli aşı protokolü başarıyla eklendi (${payload.uygulamalar.length} farklı aşama içeriyor).`;
               
            } else if (functionName === "createRation") {
               const gruplar = await db.gruplar.where('ciftlikId').equals(activeCiftlikId).toArray();
               const hedefGrup = gruplar.find(g => g.ad.toLowerCase() === functionArgs.hedefGrupAdi.toLowerCase());
               if (!hedefGrup) throw new Error(`'${functionArgs.hedefGrupAdi}' isminde bir grup bulunamadı.`);
               
               const updatedGrup = { 
                 ...hedefGrup, 
                 rasyonAdi: functionArgs.rasyonAdi,
                 rasyonOzet: functionArgs.rasyonOzet,
                 rasyonTarihi: new Date().toISOString()
               };
               
               await db.gruplar.update(hedefGrup.id, updatedGrup);
               await db.syncQueue.add({ table: 'gruplar', action: 'UPDATE', payload: updatedGrup, created_at: Date.now() });
               
               functionResult = `"${functionArgs.rasyonAdi}" adlı rasyon "${hedefGrup.ad}" grubuna başarıyla atandı.`;

            } else if (functionName === "addFinancialTransaction") {
               const payload = {
                 id: uuidv4(),
                 ciftlikId: activeCiftlikId,
                 tarih: parseDateString(functionArgs.tarih),
                 tip: functionArgs.tip,
                 kategori: functionArgs.kategori,
                 miktar: functionArgs.miktar,
                 aciklama: functionArgs.aciklama || ""
               };
               
               await db.ekFinansalIslemler.add(payload as any);
               await db.syncQueue.add({ table: 'ekFinansalIslemler', action: 'INSERT', payload, created_at: Date.now() });
               
               functionResult = `Finansal işlem başarıyla eklendi (${payload.tip}: ${payload.miktar} TL).`;

            } else if (functionName === "addFarmReminder") {
               let hayvanId = "sürü-geneli";
               if (functionArgs.kupeNo && functionArgs.kupeNo.trim() !== "") {
                 const hayvan = await db.hayvanlar.where('ciftlikId').equals(activeCiftlikId).filter(h => !!h.kupeNo && h.kupeNo.toLowerCase() === functionArgs.kupeNo.toLowerCase() || h.kupeNo.toLowerCase().includes(functionArgs.kupeNo.toLowerCase()) || functionArgs.kupeNo.toLowerCase().includes(h.kupeNo.toLowerCase())).first();
                 if (!hayvan) throw new Error("Belirtilen küpe numarasına sahip hayvan bulunamadı.");
                 hayvanId = hayvan.id;
               }
               
               const payload = {
                 id: uuidv4(),
                 ciftlikId: activeCiftlikId,
                 hayvanId,
                 tarih: parseDateString(functionArgs.tarih),
                 tur: 'Diğer',
                 aciklama: `[HATIRLATICI] ${functionArgs.aciklama}`,
                 arinmaSuresiGun: 0
               };
               
               await db.saglikOlaylari.add(payload as any);
               await db.syncQueue.add({ table: 'saglikOlaylari', action: 'INSERT', payload, created_at: Date.now() });
               
               functionResult = `Akıllı Takvime hatırlatıcı başarıyla eklendi: ${functionArgs.aciklama}`;

            } else if (functionName === "bulkApplyHealthRecord") {
               const gruplar = await db.gruplar.where('ciftlikId').equals(activeCiftlikId).toArray();
               const hedefGrup = gruplar.find(g => g.ad.toLowerCase() === functionArgs.grupAdi.toLowerCase());
               if (!hedefGrup) throw new Error(`'${functionArgs.grupAdi}' isminde bir grup bulunamadı.`);
               
               const gruptakiHayvanlar = await db.hayvanlar.where('grupId').equals(hedefGrup.id).toArray();
               if (gruptakiHayvanlar.length === 0) throw new Error("Grupta hiç hayvan bulunmuyor.");
               
               const islemTarihi = parseDateString(functionArgs.tarih);
               let successCount = 0;
               
               for (const hayvan of gruptakiHayvanlar) {
                 const payload = {
                   id: uuidv4(),
                   ciftlikId: activeCiftlikId,
                   hayvanId: hayvan.id,
                   tarih: islemTarihi,
                   tur: functionArgs.tur,
                   aciklama: `(Toplu İşlem) ${functionArgs.aciklama}`,
                   arinmaSuresiGun: 0
                 };
                 await db.saglikOlaylari.add(payload as any);
                 await db.syncQueue.add({ table: 'saglikOlaylari', action: 'INSERT', payload, created_at: Date.now() });
                 successCount++;
               }
               
               functionResult = `"${hedefGrup.ad}" grubundaki ${successCount} hayvana "${functionArgs.aciklama}" işlemi topluca eklendi.`;

            } else if (functionName === "addAnimal") {
               const payload = {
                 id: uuidv4(),
                 ciftlikId: activeCiftlikId,
                 kupeNo: functionArgs.kupeNo,
                 tur: functionArgs.tur,
                 cinsiyet: functionArgs.cinsiyet,
                 irk: functionArgs.irk,
                 dogumTarihi: functionArgs.dogumTarihi,
                 guncelAgirlikKg: functionArgs.guncelAgirlikKg,
                 durum: 'Aktif',
                 grupId: null
               };
               await db.hayvanlar.add(payload as any);
               await db.syncQueue.add({ table: 'hayvanlar', action: 'INSERT', payload, created_at: Date.now() });
               functionResult = `Hayvan başarıyla sisteme kaydedildi. (Küpe: ${payload.kupeNo})`;

            } else if (functionName === "updateAnimalStatus") {
               const hayvan = await db.hayvanlar.where('ciftlikId').equals(activeCiftlikId).filter(h => !!h.kupeNo && h.kupeNo.toLowerCase() === functionArgs.kupeNo.toLowerCase() || h.kupeNo.toLowerCase().includes(functionArgs.kupeNo.toLowerCase()) || functionArgs.kupeNo.toLowerCase().includes(h.kupeNo.toLowerCase())).first();
               if (!hayvan) throw new Error("Hayvan bulunamadı.");
               
               const updatedHayvan = { 
                 ...hayvan, 
                 durum: functionArgs.durum, 
                 satisFiyati: functionArgs.satisFiyati || 0,
                 satisTarihi: functionArgs.satisFiyati ? functionArgs.tarih : undefined 
               };
               
               await db.hayvanlar.update(hayvan.id, updatedHayvan);
               await db.syncQueue.add({ table: 'hayvanlar', action: 'UPDATE', payload: updatedHayvan, created_at: Date.now() });
               functionResult = `Hayvanın durumu '${functionArgs.durum}' olarak güncellendi.`;

            } else if (functionName === "changeAnimalGroup") {
               const hayvan = await db.hayvanlar.where('ciftlikId').equals(activeCiftlikId).filter(h => !!h.kupeNo && h.kupeNo.toLowerCase() === functionArgs.kupeNo.toLowerCase() || h.kupeNo.toLowerCase().includes(functionArgs.kupeNo.toLowerCase()) || functionArgs.kupeNo.toLowerCase().includes(h.kupeNo.toLowerCase())).first();
               if (!hayvan) throw new Error("Hayvan bulunamadı.");
               
               const gruplar = await db.gruplar.where('ciftlikId').equals(activeCiftlikId).toArray();
               const hedefGrup = gruplar.find(g => g.ad.toLowerCase().includes(functionArgs.hedefGrupAdi.toLowerCase()));
               if (!hedefGrup) throw new Error(`'${functionArgs.hedefGrupAdi}' isminde bir grup bulunamadı.`);
               
               const updatedHayvan = { ...hayvan, grupId: hedefGrup.id };
               await db.hayvanlar.update(hayvan.id, updatedHayvan);
               await db.syncQueue.add({ table: 'hayvanlar', action: 'UPDATE', payload: updatedHayvan, created_at: Date.now() });
               functionResult = `Hayvan başarıyla '${hedefGrup.ad}' grubuna taşındı.`;

            } else if (functionName === "updateAnimalNote") {
                const hayvan = await db.hayvanlar.where('ciftlikId').equals(activeCiftlikId).filter(h => !!h.kupeNo && h.kupeNo.toLowerCase() === functionArgs.kupeNo.toLowerCase() || h.kupeNo.toLowerCase().includes(functionArgs.kupeNo.toLowerCase()) || functionArgs.kupeNo.toLowerCase().includes(h.kupeNo.toLowerCase())).first();
                if (!hayvan) throw new Error("Belirtilen küpe numarasına sahip hayvan bulunamadı.");
                
                const updatedHayvan = { ...hayvan, notlar: functionArgs.not };
                await db.hayvanlar.update(hayvan.id, updatedHayvan);
                await db.syncQueue.add({ table: 'hayvanlar', action: 'UPDATE', payload: updatedHayvan, created_at: Date.now() });
                functionResult = `Hayvan notları başarıyla güncellendi. Yeni Not: ${functionArgs.not}`;

             } else if (functionName === "addWeightRecord") {
               const hayvan = await db.hayvanlar.where('ciftlikId').equals(activeCiftlikId).filter(h => !!h.kupeNo && h.kupeNo.toLowerCase() === functionArgs.kupeNo.toLowerCase() || h.kupeNo.toLowerCase().includes(functionArgs.kupeNo.toLowerCase()) || functionArgs.kupeNo.toLowerCase().includes(h.kupeNo.toLowerCase())).first();
               if (!hayvan) throw new Error("Hayvan bulunamadı.");
               
               const payload = {
                 id: uuidv4(),
                 ciftlikId: activeCiftlikId,
                 hayvanId: hayvan.id,
                 tarih: parseDateString(functionArgs.tarih),
                 kg: functionArgs.kg
               };
               await db.agirlikKayitlari.add(payload);
               await db.syncQueue.add({ table: 'agirlikKayitlari', action: 'INSERT', payload, created_at: Date.now() });
               
               const updatedHayvan = { ...hayvan, guncelAgirlikKg: functionArgs.kg };
               await db.hayvanlar.update(hayvan.id, updatedHayvan);
               await db.syncQueue.add({ table: 'hayvanlar', action: 'UPDATE', payload: updatedHayvan, created_at: Date.now() });
               functionResult = `Ağırlık kaydı eklendi. Güncel ağırlık: ${functionArgs.kg} kg.`;

            } else if (functionName === "addReproductionRecord") {
               const hayvan = await db.hayvanlar.where('ciftlikId').equals(activeCiftlikId).filter(h => !!h.kupeNo && h.kupeNo.toLowerCase() === functionArgs.kupeNo.toLowerCase() || h.kupeNo.toLowerCase().includes(functionArgs.kupeNo.toLowerCase()) || functionArgs.kupeNo.toLowerCase().includes(h.kupeNo.toLowerCase())).first();
               if (!hayvan) throw new Error("Hayvan bulunamadı.");
               
               const payload = {
                 id: uuidv4(),
                 ciftlikId: activeCiftlikId,
                 hayvanId: hayvan.id,
                 tarih: parseDateString(functionArgs.tarih),
                 tur: functionArgs.tur,
                 durum: functionArgs.durum,
                 notlar: functionArgs.notlar || ""
               };
               await db.uremeKayitlari.add(payload as any);
               await db.syncQueue.add({ table: 'uremeKayitlari', action: 'INSERT', payload, created_at: Date.now() });
               functionResult = `Üreme kaydı başarıyla eklendi. (${payload.tur} - ${payload.durum})`;

            } else if (functionName === "addCalfRecord") {
               const hayvan = await db.hayvanlar.where('ciftlikId').equals(activeCiftlikId).filter(h => !!h.kupeNo && h.kupeNo.toLowerCase() === functionArgs.kupeNo.toLowerCase() || h.kupeNo.toLowerCase().includes(functionArgs.kupeNo.toLowerCase()) || functionArgs.kupeNo.toLowerCase().includes(h.kupeNo.toLowerCase())).first();
               if (!hayvan) throw new Error("Belirtilen küpe numarasına sahip buzağı bulunamadı.");
               
               const payload = {
                 id: uuidv4(),
                 hayvanId: hayvan.id,
                 dogumAgirligiKg: functionArgs.dogumAgirligiKg,
                 suttenKesimHedefTarihi: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
                 gunlukAgizSutuLitre: functionArgs.agizSutuLitre,
                 guncelDurum: 'Süt İçiyor'
               };
               await db.buzagiKayitlari.add(payload as any);
               await db.syncQueue.add({ table: 'buzagiKayitlari', action: 'INSERT', payload, created_at: Date.now() });
               functionResult = `Buzağı büyütme kaydı oluşturuldu. Doğum Ağırlığı: ${payload.dogumAgirligiKg} kg.`;

            } else if (functionName === "addNewFeedType") {
               const payload = {
                 id: uuidv4(),
                 ciftlikId: activeCiftlikId,
                 ad: functionArgs.yemAdi,
                 tur: functionArgs.tur,
                 birimFiyat: functionArgs.birimFiyat || 0,
                 stokKg: functionArgs.stokKg || 0,
                 minStokUyariKg: functionArgs.minStokUyariKg || 500,
                 kmYuzde: functionArgs.kmYuzde !== undefined ? functionArgs.kmYuzde : 88,
                 meMcalKg: functionArgs.meMcalKg !== undefined ? functionArgs.meMcalKg : 2.2,
                 hpYuzde: functionArgs.hpYuzde !== undefined ? functionArgs.hpYuzde : 12,
                 caYuzde: functionArgs.caYuzde !== undefined ? functionArgs.caYuzde : 0.5,
                 pYuzde: functionArgs.pYuzde !== undefined ? functionArgs.pYuzde : 0.3,
                 eklenmeTarihi: Date.now()
               };
               await db.yemler.add(payload as any);
               await db.syncQueue.add({ table: 'yemler', action: 'INSERT', payload, created_at: Date.now() });
               functionResult = `Yeni yem türü başarıyla eklendi: ${payload.ad}`;

            } else if (functionName === "createNewGroup") {
               const payload = {
                 id: uuidv4(),
                 ciftlikId: activeCiftlikId,
                 ad: functionArgs.grupAdi,
                 tur: functionArgs.tur,
                 aciklama: functionArgs.aciklama || ""
               };
               await db.gruplar.add(payload as any);
               await db.syncQueue.add({ table: 'gruplar', action: 'INSERT', payload, created_at: Date.now() });
               functionResult = `Yeni grup başarıyla oluşturuldu: ${payload.ad}`;

            } else if (functionName === "assignRationToGroup") {
               const gruplar = await db.gruplar.where('ciftlikId').equals(activeCiftlikId).toArray();
               const hedefGrup = gruplar.find(g => g.ad.toLowerCase().includes(functionArgs.grupAdi.toLowerCase()));
               if (!hedefGrup) throw new Error(`'${functionArgs.grupAdi}' isminde bir grup bulunamadı.`);
               
               const updatedGrup = {
                 ...hedefGrup,
                 rasyonAdi: functionArgs.rasyonAdi,
                 rasyonOzet: functionArgs.rasyonOzet,
                 rasyonTarihi: new Date().toISOString().split('T')[0]
               };
               
               await db.gruplar.update(hedefGrup.id, updatedGrup);
               await db.syncQueue.add({ table: 'gruplar', action: 'UPDATE', payload: updatedGrup, created_at: Date.now() });
               functionResult = `'${updatedGrup.ad}' grubunun rasyonu başarıyla '${updatedGrup.rasyonAdi}' olarak ayarlandı.`;

            } else if (functionName === "getFarmDiaryNotes") {
               const notlar = await db.gunlukNotlari.where('ciftlikId').equals(activeCiftlikId).toArray();
               let filtered = notlar;
               if (functionArgs.tarihFiltresi) {
                 filtered = notlar.filter(n => n.tarih.startsWith(functionArgs.tarihFiltresi));
               }
               if (filtered.length === 0) {
                  functionResult = "Belirtilen tarihte veya kriterde herhangi bir not bulunamadı.";
               } else {
                  functionResult = "Bulunan Notlar:\n" + filtered.map(n => `- [${n.tarih}] ${n.metin}`).join("\n");
               }

            } else if (functionName === "addFarmDiaryNote") {
               const payload = {
                 id: uuidv4(),
                 user_id: 'local',
                 ciftlikId: useStore.getState().activeCiftlikId || 'default',
                 tarih: parseDateString(functionArgs.tarih),
                 metin: functionArgs.metin,
                 medyalar: [],
                 etiketler: [],
                 olusturulmaTarihi: Date.now()
               };
               await db.gunlukNotlari.add(payload as any);
               await db.syncQueue.add({ table: 'gunlukNotlari', action: 'INSERT', payload, created_at: Date.now() });
               functionResult = `Not başarıyla çiftlik günlüğüne kaydedildi: "${payload.metin}"`;

            } else if (functionName === "getDashboardTodos") {
               const todos = (await db.todos.orderBy('olusturulmaTarihi').reverse().toArray()).filter(t => t.ciftlikId === activeCiftlikId);
               if (todos.length === 0) {
                  functionResult = "Şu anda 'Bugün Yapılacaklar' listesinde hiç görev bulunmuyor.";
               } else {
                  functionResult = "Mevcut Görevler:\n" + todos.map(t => `- [ID: ${t.id}] ${t.yapildiMi ? '(TAMAMLANDI)' : '(BEKLİYOR)'} ${t.metin}`).join("\n");
               }

            } else if (functionName === "addDashboardTodo") {
               const payload = {
                 id: uuidv4(),
                 ciftlikId: useStore.getState().activeCiftlikId || 'default',
                 metin: functionArgs.metin,
                 yapildiMi: false,
                 olusturulmaTarihi: Date.now()
               };
               await db.todos.add(payload as any);
               await db.syncQueue.add({ table: 'todos', action: 'INSERT', payload, created_at: Date.now() });
               functionResult = `Yeni görev başarıyla yapılacaklar listesine eklendi: "${payload.metin}"`;

            } else if (functionName === "updateDashboardTodo") {
               const todo = await db.todos.get(functionArgs.id);
               if (!todo) throw new Error("Belirtilen ID'ye sahip bir görev bulunamadı.");

               if (functionArgs.islem === "sil") {
                 await db.todos.delete(todo.id);
                 functionResult = "Görev başarıyla listeden silindi.";
               } else if (functionArgs.islem === "duzenle") {
                 const updated = { ...todo, metin: functionArgs.yeniMetin };
                 await db.todos.update(todo.id, updated);
                 await db.syncQueue.add({ table: 'todos', action: 'UPDATE', payload: updated, created_at: Date.now() });
                 functionResult = `Görev metni başarıyla güncellendi: "${functionArgs.yeniMetin}"`;
               } else {
                 const yapildi = functionArgs.islem === "tamamla";
                 const updated = { ...todo, yapildiMi: yapildi };
                 await db.todos.update(todo.id, updated);
                 await db.syncQueue.add({ table: 'todos', action: 'UPDATE', payload: updated, created_at: Date.now() });
                 functionResult = yapildi ? "Görev 'TAMAMLANDI' olarak işaretlendi." : "Görev 'BEKLİYOR' olarak geri alındı.";
               }

            } else if (functionName === "compareGroups") {
               const gruplar = await db.gruplar.where('ciftlikId').equals(activeCiftlikId).toArray();
               const yemler = await db.yemler.where('ciftlikId').equals(activeCiftlikId).toArray();
               const hayvanlar = await db.hayvanlar.where('ciftlikId').equals(activeCiftlikId).toArray();
               const sutKayitlari = await db.sutKayitlari.where('ciftlikId').equals(activeCiftlikId).toArray();
               
               const grupAdlari = functionArgs.grupAdlari as string[];
               const karsilastirmaSonucu: any[] = [];
               
               for (const gAd of grupAdlari) {
                 const grup = gruplar.find(g => g.ad.toLowerCase() === gAd.toLowerCase());
                 if (grup) {
                    const grupHayvanlari = hayvanlar.filter(h => h.grupId === grup.id);
                    
                    let yemMaliyeti = 0;
                    if (grup.rasyonOzet) {
                       yemMaliyeti = calculateTotalDailyFeedCost(yemler, [grup], hayvanlar);
                    }
                    
                    let toplamSut = 0;
                    const now = new Date();
                    const birHaftaOnce = new Date();
                    birHaftaOnce.setDate(now.getDate() - 7);
                    
                    const grupHayvanIds = new Set(grupHayvanlari.map(h => h.id));
                    const grupSut = sutKayitlari.filter(k => grupHayvanIds.has(k.hayvanId) && new Date(k.tarih) >= birHaftaOnce);
                    
                    if (grupHayvanlari.length > 0) {
                      const sutTotal = grupSut.reduce((acc, curr) => acc + curr.litre, 0);
                      toplamSut = sutTotal / 7;
                    }
                    
                    karsilastirmaSonucu.push({
                      grupAdi: grup.ad,
                      hayvanSayisi: grupHayvanlari.length,
                      toplamGunlukYemMaliyetiTL: yemMaliyeti.toFixed(2),
                      hayvanBasiGunlukYemMaliyetiTL: grupHayvanlari.length > 0 ? (yemMaliyeti / grupHayvanlari.length).toFixed(2) : "0",
                      son7GunGrupGunlukSutOrtalamasiLitre: toplamSut.toFixed(1),
                      hayvanBasiGunlukSutOrtalamasiLitre: grupHayvanlari.length > 0 ? (toplamSut / grupHayvanlari.length).toFixed(1) : "0"
                    });
                 }
               }
               
               if (karsilastirmaSonucu.length === 0) {
                 throw new Error("Belirtilen gruplar bulunamadı.");
               }
               
               functionResult = "Grupların Karşılaştırma Sonucu:\n" + JSON.stringify(karsilastirmaSonucu, null, 2);

            } else if (functionName === "updateAnimalInfo") {
               const hayvan = await db.hayvanlar.where('ciftlikId').equals(activeCiftlikId).filter(h => !!h.kupeNo && (h.kupeNo.toLowerCase() === functionArgs.kupeNo.toLowerCase() || h.kupeNo.toLowerCase().includes(functionArgs.kupeNo.toLowerCase()) || functionArgs.kupeNo.toLowerCase().includes(h.kupeNo.toLowerCase()))).first();
               if (!hayvan) throw new Error("Hayvan bulunamadı.");
               const updatedHayvan = {
                 ...hayvan,
                 kupeNo: functionArgs.yeniKupeNo || hayvan.kupeNo,
                 tur: functionArgs.tur || hayvan.tur,
                 irk: functionArgs.irk || hayvan.irk,
                 dogumTarihi: functionArgs.dogumTarihi ? parseDateString(functionArgs.dogumTarihi) : hayvan.dogumTarihi,
                 cinsiyet: functionArgs.cinsiyet || hayvan.cinsiyet,
                 anneKupeNo: functionArgs.anneKupeNo !== undefined ? functionArgs.anneKupeNo : hayvan.anneKupeNo,
                 babaKupeNo: functionArgs.babaKupeNo !== undefined ? functionArgs.babaKupeNo : hayvan.babaKupeNo
               };
               await db.hayvanlar.update(hayvan.id, updatedHayvan);
               await db.syncQueue.add({ table: 'hayvanlar', action: 'UPDATE', payload: updatedHayvan, created_at: Date.now() });
               functionResult = `"${hayvan.kupeNo}" küpe numaralı hayvanın bilgileri başarıyla güncellendi.`;

            } else if (functionName === "deleteAnimal") {
               const hayvan = await db.hayvanlar.where('ciftlikId').equals(activeCiftlikId).filter(h => !!h.kupeNo && (h.kupeNo.toLowerCase() === functionArgs.kupeNo.toLowerCase() || h.kupeNo.toLowerCase().includes(functionArgs.kupeNo.toLowerCase()) || functionArgs.kupeNo.toLowerCase().includes(h.kupeNo.toLowerCase()))).first();
               if (!hayvan) throw new Error("Hayvan bulunamadı.");
               await db.hayvanlar.delete(hayvan.id);
               await db.syncQueue.add({ table: 'hayvanlar', action: 'DELETE', payload: { id: hayvan.id }, created_at: Date.now() });
               functionResult = `"${hayvan.kupeNo}" küpe numaralı hayvan sistemden kalıcı olarak silindi.`;

            } else if (functionName === "bulkAddMilkRecord") {
               const gruplar = await db.gruplar.where('ciftlikId').equals(activeCiftlikId).toArray();
               const hedefGrup = gruplar.find(g => g.ad.toLowerCase().includes(functionArgs.grupAdi.toLowerCase()));
               if (!hedefGrup) throw new Error(`'${functionArgs.grupAdi}' isminde bir grup bulunamadı.`);
               const gruptakiHayvanlar = await db.hayvanlar.where('grupId').equals(hedefGrup.id).filter(h => h.durum === 'Aktif').toArray();
               if (gruptakiHayvanlar.length === 0) throw new Error("Grupta aktif hayvan bulunmuyor.");
               const islemTarihi = parseDateString(functionArgs.tarih);
               let successCount = 0;
               for (const h of gruptakiHayvanlar) {
                 const payload = { id: uuidv4(), ciftlikId: activeCiftlikId, hayvanId: h.id, tarih: islemTarihi, litre: functionArgs.litrePerHayvan };
                 await db.sutKayitlari.add(payload);
                 await db.syncQueue.add({ table: 'sutKayitlari', action: 'INSERT', payload, created_at: Date.now() });
                 successCount++;
               }
               functionResult = `"${hedefGrup.ad}" grubundaki ${successCount} hayvana ${functionArgs.litrePerHayvan} litre süt kaydı toplu eklendi.`;

            } else if (functionName === "getMilkRecords") {
               let sutKayitlari = await db.sutKayitlari.where('ciftlikId').equals(activeCiftlikId).toArray();
               const hayvanlar = await db.hayvanlar.where('ciftlikId').equals(activeCiftlikId).toArray();
               if (functionArgs.kupeNo && functionArgs.kupeNo.trim() !== "") {
                 const hedefHayvan = hayvanlar.find(h => !!h.kupeNo && (h.kupeNo.toLowerCase() === functionArgs.kupeNo.toLowerCase() || h.kupeNo.toLowerCase().includes(functionArgs.kupeNo.toLowerCase())));
                 if (!hedefHayvan) throw new Error(`"${functionArgs.kupeNo}" küpeli hayvan bulunamadı.`);
                 sutKayitlari = sutKayitlari.filter(k => k.hayvanId === hedefHayvan.id);
               }
               const baslangic = functionArgs.baslangicTarihi ? new Date(functionArgs.baslangicTarihi) : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
               const bitis = functionArgs.bitisTarihi ? new Date(functionArgs.bitisTarihi) : new Date();
               sutKayitlari = sutKayitlari.filter(k => { const d = new Date(k.tarih); return d >= baslangic && d <= bitis; });
               const hayvanMap = new Map(hayvanlar.map(h => [h.id, h.kupeNo]));
               if (sutKayitlari.length === 0) { functionResult = "Belirtilen kriterlerde süt kaydı bulunamadı."; }
               else {
                 const toplamLitre = sutKayitlari.reduce((s, k) => s + k.litre, 0);
                 const liste = sutKayitlari.slice(-20).map(k => `- [${k.tarih}] ${hayvanMap.get(k.hayvanId) || 'Bilinmiyor'}: ${k.litre} L`).join("\n");
                 functionResult = `Toplam ${toplamLitre.toFixed(1)} litre (${sutKayitlari.length} kayıt, son 20 gösteriliyor):\n${liste}`;
               }

            } else if (functionName === "getWeightRecords") {
               const hayvan = await db.hayvanlar.where('ciftlikId').equals(activeCiftlikId).filter(h => !!h.kupeNo && (h.kupeNo.toLowerCase() === functionArgs.kupeNo.toLowerCase() || h.kupeNo.toLowerCase().includes(functionArgs.kupeNo.toLowerCase()))).first();
               if (!hayvan) throw new Error("Hayvan bulunamadı.");
               const kayitlar = await db.agirlikKayitlari.where('hayvanId').equals(hayvan.id).sortBy('tarih');
               if (kayitlar.length === 0) { functionResult = `"${hayvan.kupeNo}" için ağırlık kaydı bulunmuyor.`; }
               else {
                 const liste = kayitlar.map((k, i) => {
                   const onceki = i > 0 ? kayitlar[i-1].kg : null;
                   const fark = onceki !== null ? ` (${k.kg > onceki ? '+' : ''}${(k.kg - onceki).toFixed(1)} kg)` : '';
                   return `- [${k.tarih}] ${k.kg} kg${fark}`;
                 }).join("\n");
                 functionResult = `"${hayvan.kupeNo}" ağırlık geçmişi (${kayitlar.length} kayıt):\n${liste}\nGüncel: ${hayvan.guncelAgirlikKg} kg`;
               }

            } else if (functionName === "updateReproductionRecord") {
               const hayvan = await db.hayvanlar.where('ciftlikId').equals(activeCiftlikId).filter(h => !!h.kupeNo && (h.kupeNo.toLowerCase() === functionArgs.kupeNo.toLowerCase() || h.kupeNo.toLowerCase().includes(functionArgs.kupeNo.toLowerCase()))).first();
               if (!hayvan) throw new Error("Hayvan bulunamadı.");
               let kayit;
               if (functionArgs.kayitId) {
                 kayit = await db.uremeKayitlari.get(functionArgs.kayitId);
               } else {
                 const kayitlar = await db.uremeKayitlari.where('hayvanId').equals(hayvan.id).sortBy('tarih');
                 kayit = kayitlar[kayitlar.length - 1];
               }
               if (!kayit) throw new Error("Güncellenecek üreme kaydı bulunamadı.");
               const updatedKayit = { ...kayit, durum: functionArgs.yeniDurum, notlar: functionArgs.notlar !== undefined ? functionArgs.notlar : kayit.notlar };
               await db.uremeKayitlari.update(kayit.id, updatedKayit);
               await db.syncQueue.add({ table: 'uremeKayitlari', action: 'UPDATE', payload: updatedKayit, created_at: Date.now() });
               functionResult = `"${hayvan.kupeNo}" için üreme kaydı '${functionArgs.yeniDurum}' olarak güncellendi.`;

            } else if (functionName === "getMaleReproductionRecords") {
               const hayvanlar = await db.hayvanlar.where('ciftlikId').equals(activeCiftlikId).toArray();
               let erkekler = hayvanlar.filter(h => h.cinsiyet === 'Erkek' || h.tur === 'Boğa' || h.tur === 'Tosun');
               if (functionArgs.kupeNo && functionArgs.kupeNo.trim() !== "") {
                 erkekler = erkekler.filter(h => !!h.kupeNo && h.kupeNo.toLowerCase().includes(functionArgs.kupeNo.toLowerCase()));
               }
               if (erkekler.length === 0) { functionResult = "Erkek hayvan bulunamadı."; }
               else {
                 const uremeKayitlari = await db.uremeKayitlari.where('ciftlikId').equals(activeCiftlikId).toArray();
                 const sonuclar = erkekler.map(e => {
                   const kayitlar = uremeKayitlari.filter(u => u.babaKupeNo === e.kupeNo || u.notlar?.includes(e.kupeNo));
                   const basarili = kayitlar.filter(u => u.durum === 'Gebe' || u.durum === 'Başarılı').length;
                   return `- ${e.kupeNo} (${e.tur}): ${kayitlar.length} tohumlama, ${basarili} başarılı`;
                 }).join("\n");
                 functionResult = `Erkek Hayvan Tohumlama Kayıtları:\n${sonuclar}`;
               }

            } else if (functionName === "getFinancialSummary") {
               const [ekFinansalIslemler, hayvanlar] = await Promise.all([
                 db.ekFinansalIslemler.where('ciftlikId').equals(activeCiftlikId).toArray(),
                 db.hayvanlar.where('ciftlikId').equals(activeCiftlikId).toArray()
               ]);
               const baslangic = functionArgs.baslangicTarihi ? new Date(functionArgs.baslangicTarihi) : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
               baslangic.setHours(0, 0, 0, 0);
               const bitis = functionArgs.bitisTarihi ? new Date(functionArgs.bitisTarihi) : new Date();
               bitis.setHours(23, 59, 59, 999);

               const filtered = ekFinansalIslemler.filter(i => { const d = new Date(i.tarih); return d >= baslangic && d <= bitis; });
               const ekGelirler = filtered.filter(i => i.tip === 'Gelir');
               const ekGiderler = filtered.filter(i => i.tip === 'Gider');

               const hayvanSatislari = hayvanlar.filter(h => {
                 if (h.durum !== 'Satıldı' || !h.satisTarihi) return false;
                 const d = new Date(h.satisTarihi);
                 return d >= baslangic && d <= bitis;
               });
               const hayvanAlislari = hayvanlar.filter(h => {
                 const tarih = h.alisTarihi || h.ciftligeGelisTarihi;
                 if (!h.satinAlindiMi || !(h.alisFiyati || 0) || !tarih) return false;
                 const d = new Date(tarih);
                 return d >= baslangic && d <= bitis;
               });

               const toplamGelir =
                 ekGelirler.reduce((s, i) => s + i.miktar, 0) +
                 hayvanSatislari.reduce((s, h) => s + (h.satisFiyati || 0), 0);
               const toplamGider =
                 ekGiderler.reduce((s, i) => s + i.miktar, 0) +
                 hayvanAlislari.reduce((s, h) => s + (h.alisFiyati || 0), 0);

               const gelirSatirlari = [
                 ...ekGelirler.map(i => `  - [${i.id.slice(0,8)}] ${i.tarih} | ${i.kategori}: ${i.miktar.toLocaleString('tr-TR')} TL | ${i.aciklama || ''}`),
                 ...hayvanSatislari.map(h => `  - ${h.satisTarihi} | Hayvan Satışı (${h.kupeNo} - ${h.tur}): ${(h.satisFiyati || 0).toLocaleString('tr-TR')} TL`)
               ].join("\n");

               const giderSatirlari = [
                 ...ekGiderler.map(i => `  - [${i.id.slice(0,8)}] ${i.tarih} | ${i.kategori}: ${i.miktar.toLocaleString('tr-TR')} TL | ${i.aciklama || ''}`),
                 ...hayvanAlislari.map(h => `  - ${h.alisTarihi || h.ciftligeGelisTarihi} | Hayvan Alışı (${h.kupeNo} - ${h.tur}): ${(h.alisFiyati || 0).toLocaleString('tr-TR')} TL`)
               ].join("\n");

               functionResult = `Finansal Özet (${baslangic.toISOString().split('T')[0]} - ${bitis.toISOString().split('T')[0]}):\n💰 Toplam Gelir: ${toplamGelir.toLocaleString('tr-TR')} TL\n${gelirSatirlari}\n💸 Toplam Gider: ${toplamGider.toLocaleString('tr-TR')} TL\n${giderSatirlari}\n📊 Net: ${(toplamGelir - toplamGider).toLocaleString('tr-TR')} TL`;

            } else if (functionName === "deleteFinancialTransaction") {
               // ID kısmı eşleştirmesi (tam ID veya kısa prefix)
               const tumIslemler = await db.ekFinansalIslemler.where('ciftlikId').equals(activeCiftlikId).toArray();
               const hedef = tumIslemler.find(i => i.id === functionArgs.kayitId || i.id.startsWith(functionArgs.kayitId));
               if (!hedef) throw new Error(`ID'si "${functionArgs.kayitId}" ile başlayan finansal kayıt bulunamadı.`);
               await db.ekFinansalIslemler.delete(hedef.id);
               await db.syncQueue.add({ table: 'ekFinansalIslemler', action: 'DELETE', payload: { id: hedef.id }, created_at: Date.now() });
               functionResult = `Finansal kayıt silindi: ${hedef.tarih} | ${hedef.tip} | ${hedef.miktar} TL`;

            } else if (functionName === "updateGroupInfo") {
               const gruplar = await db.gruplar.where('ciftlikId').equals(activeCiftlikId).toArray();
               const hedefGrup = gruplar.find(g => g.ad.toLowerCase().includes(functionArgs.grupAdi.toLowerCase()));
               if (!hedefGrup) throw new Error(`'${functionArgs.grupAdi}' isminde bir grup bulunamadı.`);
               const updatedGrup = {
                 ...hedefGrup,
                 ad: functionArgs.yeniAd || hedefGrup.ad,
                 aciklama: functionArgs.aciklama !== undefined ? functionArgs.aciklama : hedefGrup.aciklama,
                 tur: functionArgs.tur || hedefGrup.tur
               };
               await db.gruplar.update(hedefGrup.id, updatedGrup);
               await db.syncQueue.add({ table: 'gruplar', action: 'UPDATE', payload: updatedGrup, created_at: Date.now() });
               functionResult = `"${hedefGrup.ad}" grubunun bilgileri güncellendi.`;

            } else if (functionName === "deleteGroup") {
               const gruplar = await db.gruplar.where('ciftlikId').equals(activeCiftlikId).toArray();
               const hedefGrup = gruplar.find(g => g.ad.toLowerCase().includes(functionArgs.grupAdi.toLowerCase()));
               if (!hedefGrup) throw new Error(`'${functionArgs.grupAdi}' isminde bir grup bulunamadı.`);
               const gruptakiHayvanlar = await db.hayvanlar.where('grupId').equals(hedefGrup.id).count();
               if (gruptakiHayvanlar > 0) throw new Error(`"${hedefGrup.ad}" grubunda ${gruptakiHayvanlar} hayvan var. Önce hayvanları başka gruba taşıyın.`);
               await db.gruplar.delete(hedefGrup.id);
               await db.syncQueue.add({ table: 'gruplar', action: 'DELETE', payload: { id: hedefGrup.id }, created_at: Date.now() });
               functionResult = `"${hedefGrup.ad}" grubu başarıyla silindi.`;

            } else if (functionName === "deleteFeed") {
               const yemler = await db.yemler.where('ciftlikId').equals(activeCiftlikId).toArray();
               const hedefYem = yemler.find(y => y.ad.toLowerCase() === functionArgs.yemAdi.toLowerCase() || y.ad.toLowerCase().includes(functionArgs.yemAdi.toLowerCase()));
               if (!hedefYem) throw new Error(`"${functionArgs.yemAdi}" isminde bir yem bulunamadı.`);
               await db.yemler.delete(hedefYem.id);
               await db.syncQueue.add({ table: 'yemler', action: 'DELETE', payload: { id: hedefYem.id }, created_at: Date.now() });
               functionResult = `"${hedefYem.ad}" yemi sistemden silindi.`;

            } else if (functionName === "getHealthRecords") {
               const hayvanlar = await db.hayvanlar.where('ciftlikId').equals(activeCiftlikId).toArray();
               let saglikOlaylari = await db.saglikOlaylari.where('ciftlikId').equals(activeCiftlikId).toArray();
               if (functionArgs.kupeNo && functionArgs.kupeNo.trim() !== "") {
                 const hedefHayvan = hayvanlar.find(h => !!h.kupeNo && (h.kupeNo.toLowerCase() === functionArgs.kupeNo.toLowerCase() || h.kupeNo.toLowerCase().includes(functionArgs.kupeNo.toLowerCase())));
                 if (!hedefHayvan) throw new Error(`"${functionArgs.kupeNo}" küpeli hayvan bulunamadı.`);
                 saglikOlaylari = saglikOlaylari.filter(s => s.hayvanId === hedefHayvan.id);
               }
               if (functionArgs.baslangicTarihi) { const b = new Date(functionArgs.baslangicTarihi); saglikOlaylari = saglikOlaylari.filter(s => new Date(s.tarih) >= b); }
               if (functionArgs.bitisTarihi) { const b = new Date(functionArgs.bitisTarihi); saglikOlaylari = saglikOlaylari.filter(s => new Date(s.tarih) <= b); }
               const hayvanMap = new Map(hayvanlar.map(h => [h.id, h.kupeNo]));
               if (saglikOlaylari.length === 0) { functionResult = "Belirtilen kriterlerde sağlık kaydı bulunamadı."; }
               else {
                 const liste = saglikOlaylari.slice(-30).sort((a,b) => b.tarih.localeCompare(a.tarih)).map(s => `- [${s.tarih}] ${hayvanMap.get(s.hayvanId) || '?'} | ${s.tur}: ${s.aciklama || ''}`).join("\n");
                 functionResult = `${saglikOlaylari.length} sağlık kaydı bulundu (son 30):\n${liste}`;
               }

            } else if (functionName === "updatePlannedVaccine") {
               const hayvan = await db.hayvanlar.where('ciftlikId').equals(activeCiftlikId).filter(h => !!h.kupeNo && (h.kupeNo.toLowerCase() === functionArgs.kupeNo.toLowerCase() || h.kupeNo.toLowerCase().includes(functionArgs.kupeNo.toLowerCase()))).first();
               if (!hayvan) throw new Error("Hayvan bulunamadı.");
               const tumAsilar = await db.planlananAsilar.where('hayvanId').equals(hayvan.id).toArray();
               const hedefAsi = tumAsilar.find(a => (a as any).asiAdi?.toLowerCase().includes(functionArgs.asiAdi.toLowerCase()) || (a as any).ad?.toLowerCase().includes(functionArgs.asiAdi.toLowerCase()));
               if (!hedefAsi) throw new Error(`"${hayvan.kupeNo}" için "${functionArgs.asiAdi}" adlı planlanan aşı bulunamadı.`);
               const updatedAsi = { ...hedefAsi, yapildiMi: functionArgs.yapildiMi, yapilmaTarihi: parseDateString(functionArgs.yapilmaTarihi), maliyet: functionArgs.maliyet !== undefined ? functionArgs.maliyet : (hedefAsi as any).maliyet };
               await db.planlananAsilar.update(hedefAsi.id, updatedAsi);
               await db.syncQueue.add({ table: 'planlananAsilar', action: 'UPDATE', payload: updatedAsi, created_at: Date.now() });
               functionResult = `"${hayvan.kupeNo}" için "${functionArgs.asiAdi}" aşısı ${functionArgs.yapildiMi ? "'YAPILDI' olarak işaretlendi" : "'İPTAL' edildi"}.`;

            } else if (functionName === "addCalfMilkRecord") {
               const hayvan = await db.hayvanlar.where('ciftlikId').equals(activeCiftlikId).filter(h => !!h.kupeNo && (h.kupeNo.toLowerCase() === functionArgs.kupeNo.toLowerCase() || h.kupeNo.toLowerCase().includes(functionArgs.kupeNo.toLowerCase()))).first();
               if (!hayvan) throw new Error("Buzağı bulunamadı.");
               const payload = {
                 id: uuidv4(),
                 ciftlikId: activeCiftlikId,
                 hayvanId: hayvan.id,
                 tarih: parseDateString(functionArgs.tarih),
                 litre: functionArgs.litre
               };
               await db.buzagiSutKayitlari.add(payload as any);
               await db.syncQueue.add({ table: 'buzagiSutKayitlari', action: 'INSERT', payload, created_at: Date.now() });
               functionResult = `"${hayvan.kupeNo}" buzağısına ${functionArgs.litre} litre süt kaydı eklendi.`;

            } else if (functionName === "updateFarmDiaryNote") {
               const not = await db.gunlukNotlari.get(functionArgs.kayitId);
               if (!not) throw new Error(`ID'si "${functionArgs.kayitId}" olan günlük notu bulunamadı.`);
               if (functionArgs.islem === "sil") {
                 await db.gunlukNotlari.delete(not.id);
                 await db.syncQueue.add({ table: 'gunlukNotlari', action: 'DELETE', payload: { id: not.id }, created_at: Date.now() });
                 functionResult = `Günlük notu silindi: "${not.metin?.slice(0, 50)}..."`;
               } else {
                 const updatedNot = { ...not, metin: functionArgs.yeniMetin || not.metin };
                 await db.gunlukNotlari.update(not.id, updatedNot);
                 await db.syncQueue.add({ table: 'gunlukNotlari', action: 'UPDATE', payload: updatedNot, created_at: Date.now() });
                 functionResult = `Günlük notu başarıyla güncellendi.`;
               }

            } else if (functionName === "updateAnimalPedigree") {
               const hayvan = await db.hayvanlar.where('ciftlikId').equals(activeCiftlikId).filter(h => !!h.kupeNo && (h.kupeNo.toLowerCase() === functionArgs.kupeNo.toLowerCase() || h.kupeNo.toLowerCase().includes(functionArgs.kupeNo.toLowerCase()))).first();
               if (!hayvan) throw new Error("Hayvan bulunamadı.");
               const updatedHayvan = {
                 ...hayvan,
                 anneKupeNo: functionArgs.anneKupeNo !== undefined ? functionArgs.anneKupeNo : hayvan.anneKupeNo,
                 babaKupeNo: functionArgs.babaKupeNo !== undefined ? functionArgs.babaKupeNo : hayvan.babaKupeNo
               };
               await db.hayvanlar.update(hayvan.id, updatedHayvan);
               await db.syncQueue.add({ table: 'hayvanlar', action: 'UPDATE', payload: updatedHayvan, created_at: Date.now() });
               functionResult = `"${hayvan.kupeNo}" için pedigri bilgileri güncellendi. Anne: ${updatedHayvan.anneKupeNo || 'Bilinmiyor'}, Baba: ${updatedHayvan.babaKupeNo || 'Bilinmiyor'}.`;

            } else {
              throw new Error("Bilinmeyen fonksiyon çağrısı.");
            }
          } catch (err: any) {
             functionResult = `İşlem Başarısız: ${err.message}`;
          }
          } // closing brace for the 'else {' security check block

          return functionResult;
        }
      });

      let replyContent = responseMessage.content || "";
      // Kullanıcının görmemesi gereken yapay zeka iç etiketlerini (DSML vb.) temizle
      replyContent = replyContent
        .replace(/<[^>]*DSML[^>]*>/gi, "")
        .replace(/<[^>]*invoke[^>]*>/gi, "")
        .replace(/<[^>]*parameter[^>]*>/gi, "")
        .replace(/<[^>]*tool_calls[^>]*>/gi, "")
        .trim();

      const finalAssistantMessage: Mesaj = { role: 'assistant', content: replyContent, createdAt: Date.now() };
      currentMessages.push(finalAssistantMessage);

      await db.sohbetler.update(currentChatId, { mesajlar: currentMessages, guncellenmeTarihi: Date.now() });
      const updatedChat = await db.sohbetler.get(currentChatId);
      if (updatedChat) {
         await db.syncQueue.add({ table: 'sohbetler', action: 'UPDATE', payload: updatedChat, created_at: Date.now() });
      }

    } catch (err: any) {
      if (err.name === 'AbortError') {
        console.log('API isteği kullanıcı tarafından iptal edildi.');
      } else {
        console.error('Assistant Error:', err);
        if (err instanceof AiAssistantError) {
          if (err.quota) {
            setQuota(err.quota);
          } else if (err.code === 'DAILY_QUOTA_EXCEEDED') {
            setQuota((prev) => ({
              used: prev?.limit ?? 20,
              limit: prev?.limit ?? 20,
              remaining: 0,
            }));
          }
          if (err.code === 'AI_NOT_ACTIVATED') {
            useStore.getState().setIsAiUnlocked(false);
          }
        }
        setError(err.message || 'Bir hata oluştu. Lütfen tekrar deneyin.');
      }
    } finally {
      setIsLoading(false);
    }
  };

  const formatTime = (ts: number) => {
    if(!ts) return '';
    return new Date(ts).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  };
  
  const formatDateTime = (ts: number) => {
    if(!ts) return '';
    return new Date(ts).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(' ', ' - ');
  };
  
  return (
    <div className="h-[calc(100dvh-6rem)] md:h-[calc(100vh-4rem)] flex flex-col md:flex-row bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-earth-200 dark:border-gray-700 overflow-hidden relative">
        
        {/* Desktop Sidebar */}
        <div className="hidden md:flex w-64 border-r border-earth-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/50 flex-col flex-shrink-0">
           <div className="p-4 border-b border-earth-200 dark:border-gray-700">
               <button onClick={handleCreateNewChat} className="w-full flex items-center justify-center space-x-2 bg-[#1b5235] text-white py-3 px-4 rounded-xl font-bold hover:bg-[#143e28] transition shadow-sm">
                  <Plus className="w-5 h-5" />
                  <span>Yeni Sohbet</span>
               </button>
           </div>
           <div className="flex-1 overflow-y-auto p-4 space-y-2">
               {sohbetler.map(sohbet => (
                   <div key={sohbet.id} onClick={() => setActiveChatId(sohbet.id)} className={`flex items-start justify-between p-3 rounded-xl cursor-pointer transition ${activeChatId === sohbet.id ? 'bg-nature-100 dark:bg-nature-900/50 border border-nature-200 dark:border-nature-800' : 'hover:bg-earth-100 dark:hover:bg-gray-700 border border-transparent'}`}>
                       <div className="flex items-start space-x-3 overflow-hidden">
                           <MessageSquare className={`w-5 h-5 flex-shrink-0 mt-0.5 ${activeChatId === sohbet.id ? 'text-nature-600 dark:text-nature-400' : 'text-earth-500 dark:text-gray-400'}`} />
                           <div className="overflow-hidden">
                               <p className={`font-bold truncate text-sm ${activeChatId === sohbet.id ? 'text-nature-900 dark:text-nature-100' : 'text-earth-800 dark:text-gray-200'}`}>{sohbet.baslik}</p>
                               <p className="text-xs text-earth-500 dark:text-gray-400 mt-1">{formatDateTime(sohbet.olusturulmaTarihi)}</p>
                           </div>
                       </div>
                       <button onClick={(e) => handleDeleteChat(sohbet.id, e)} className="p-1.5 text-earth-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition">
                           <Trash2 className="w-4 h-4" />
                       </button>
                   </div>
               ))}
           </div>
        </div>

        {/* Mobile History Bottom Drawer Modal */}
        {isMobileHistoryOpen && (
          <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex flex-col justify-end md:hidden animate-in fade-in duration-200">
            <div 
              className="fixed inset-0" 
              onClick={() => setIsMobileHistoryOpen(false)}
            />
            <div className="relative bg-white dark:bg-gray-800 rounded-t-3xl p-5 shadow-2xl max-h-[85vh] flex flex-col space-y-4 border-t border-earth-200 dark:border-gray-700 z-10 animate-in slide-in-from-bottom duration-300">
              {/* Header */}
              <div className="flex items-center justify-between pb-2 border-b border-earth-100 dark:border-gray-700">
                <div className="flex items-center space-x-2 text-earth-900 dark:text-gray-100 font-bold text-base">
                  <MessageSquare className="w-5 h-5 text-earth-700 dark:text-gray-300" />
                  <span>Sohbetler</span>
                </div>
                <button 
                  onClick={() => setIsMobileHistoryOpen(false)}
                  className="p-1 text-earth-500 dark:text-gray-400 hover:bg-earth-100 dark:hover:bg-gray-700 rounded-full transition"
                >
                  <X className="w-6 h-6" />
                </button>
              </div>

              {/* New Chat Button */}
              <button 
                onClick={() => {
                  handleCreateNewChat();
                  setIsMobileHistoryOpen(false);
                }} 
                className="w-full flex items-center justify-center space-x-2 bg-[#1b5235] text-white py-3.5 px-4 rounded-xl font-bold hover:bg-[#143e28] transition shadow-md"
              >
                <Plus className="w-5 h-5" />
                <span>Yeni Sohbet</span>
              </button>

              {/* Chat List */}
              <div className="overflow-y-auto space-y-2 max-h-[55vh] pr-1">
                {sohbetler.length === 0 ? (
                  <p className="text-center text-xs text-earth-400 py-6">Henüz bir sohbet geçmişi yok.</p>
                ) : (
                  sohbetler.map(sohbet => (
                    <div 
                      key={sohbet.id} 
                      onClick={() => {
                        setActiveChatId(sohbet.id);
                        setIsMobileHistoryOpen(false);
                      }} 
                      className={`flex items-center justify-between p-3.5 rounded-2xl cursor-pointer border transition ${
                        activeChatId === sohbet.id 
                          ? 'bg-blue-50/80 border-blue-200 dark:border-blue-800/50 text-blue-900' 
                          : 'bg-slate-50/70 border-slate-200/80 text-slate-800 hover:bg-slate-100'
                      }`}
                    >
                      <div className="flex items-center space-x-3 overflow-hidden">
                        <MessageSquare className={`w-5 h-5 flex-shrink-0 ${activeChatId === sohbet.id ? 'text-blue-600 dark:text-blue-400' : 'text-slate-500'}`} />
                        <div className="overflow-hidden">
                          <p className="font-bold truncate text-sm">{sohbet.baslik}</p>
                          <p className="text-[11px] text-slate-400 mt-0.5">{formatDateTime(sohbet.olusturulmaTarihi)}</p>
                        </div>
                      </div>
                      <button 
                        onClick={(e) => handleDeleteChat(sohbet.id, e)} 
                        className="p-2 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition shrink-0 ml-2"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* Chat Main Area */}
        <div className="flex-1 flex flex-col min-h-0 min-w-0">
          
          {/* Header Bar */}
          <div className="px-4 py-3 border-b border-earth-200 dark:border-gray-700 bg-white dark:bg-gray-800 flex items-center justify-between gap-2 shrink-0">
            <h2 className="text-base md:text-lg font-bold text-earth-900 dark:text-gray-100 text-center flex-1 md:text-left">
              Sohbet
            </h2>
            {quota && (
              <div
                className={`px-3 py-1 rounded-full text-xs font-bold border whitespace-nowrap ${
                  quota.remaining === 0
                    ? 'bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800'
                    : quota.remaining <= 5
                    ? 'bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                    : 'bg-nature-50 dark:bg-nature-900/30 text-nature-700 dark:text-nature-300 border-nature-200 dark:border-nature-800'
                }`}
                title="Günlük AI soru hakkınız gece 00:00'da (TSİ) yenilenir"
              >
                Kalan Hak: {quota.remaining} / {quota.limit}
              </div>
            )}
            <div className="flex items-center space-x-1.5 md:hidden">
              <button 
                onClick={() => setIsMobileHistoryOpen(true)}
                className="p-2 text-earth-700 dark:text-gray-300 hover:bg-earth-100 dark:hover:bg-gray-700 rounded-lg transition"
                title="Sohbetler"
              >
                <Menu className="w-6 h-6" />
              </button>
              {activeChatId && (
                <button 
                  onClick={(e) => handleDeleteChat(activeChatId, e)}
                  className="p-2 text-earth-700 dark:text-gray-300 hover:text-red-500 hover:bg-red-50 rounded-lg transition"
                  title="Sohbeti Sil"
                >
                  <Trash2 className="w-5 h-5" />
                </button>
              )}
            </div>
          </div>

          {/* Messages & Context Area */}
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 space-y-4 bg-earth-50 dark:bg-gray-900">
            
            {/* Empty State when no messages */}
            {displayMessages.length === 0 && (
              <div className="flex flex-col items-center justify-center text-center p-6 py-12 my-auto">
                <div className="w-14 h-14 bg-earth-100/80 rounded-full flex items-center justify-center mb-4 text-earth-400">
                  <Sparkles className="w-8 h-8 text-earth-500 dark:text-gray-400" />
                </div>
                <h3 className="text-base md:text-lg font-bold text-earth-900 dark:text-gray-100 mb-2 max-w-md leading-snug">
                  Merhaba! Sürü yönetimi ve hayvanlarınız ile ilgili tüm sorularınızı sorabilirsiniz.
                </h3>
                <p className="text-xs md:text-sm text-earth-500 dark:text-gray-400 max-w-md leading-relaxed">
                  Hayvan verilerinizi, gelir giderinizi, sağlık geçmişini ve sürü performansınızı sormaktan çekinmeyin.
                </p>
              </div>
            )}

            {/* Chat Messages */}
            {displayMessages.filter(m => m.role === 'user' || m.role === 'assistant').map((msg, idx) => (
              <div key={idx} className={`flex items-start space-x-3 ${msg.role === 'user' ? 'flex-row-reverse space-x-reverse' : ''}`}>
                
                {msg.role === 'user' && (
                   <div className="flex-shrink-0 p-2 rounded-full bg-earth-200 text-earth-700 dark:text-gray-300">
                     <User className="w-5 h-5" />
                   </div>
                )}
                
                <div className={`max-w-[90%] flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}>
                    <div className={`rounded-2xl p-4 shadow-sm ${msg.role === 'user' ? 'bg-nature-600 text-white rounded-tr-sm' : 'bg-white dark:bg-gray-800 border border-earth-200 dark:border-gray-700 text-earth-800 dark:text-gray-200 rounded-tl-sm'}`}>
                      <div className={`prose prose-sm max-w-none prose-p:leading-relaxed prose-pre:bg-earth-900 prose-pre:text-earth-100 prose-th:bg-earth-100 prose-td:border-b prose-table:border-collapse prose-table:w-full ${msg.role === 'user' ? 'whitespace-pre-wrap' : ''}`}>
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.content}</ReactMarkdown>
                      </div>
                    </div>
                    {msg.createdAt && (
                        <span className="text-[10px] text-earth-500 dark:text-gray-400 mt-1 px-1 font-medium">{formatTime(msg.createdAt)}</span>
                    )}
                </div>

              </div>
            ))}

            {isLoading && (
              <div className="flex items-start space-x-3">
                <div className="bg-white dark:bg-gray-800 border border-earth-200 dark:border-gray-700 rounded-2xl rounded-tl-sm p-4 flex items-center space-x-2 text-earth-500 dark:text-gray-400 shadow-sm">
                  <Loader2 className="w-4 h-4 animate-spin text-nature-600 dark:text-nature-400" />
                  <span className="text-sm font-bold animate-pulse text-earth-700 dark:text-gray-300">Analiz ediliyor...</span>
                </div>
              </div>
            )}
            
            {error && (
              <div className="flex justify-center">
                <div className="bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 px-4 py-2 rounded-lg text-sm flex items-center space-x-2 border border-red-200 dark:border-red-800/50">
                  <span>{error}</span>
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Quick Questions pills */}
          {displayMessages.length === 0 && !activeChatId && (
            <div className="px-4 py-2.5 bg-white dark:bg-gray-800 border-t border-earth-100 dark:border-gray-700 flex gap-2 overflow-x-auto whitespace-nowrap scrollbar-hide shrink-0">
              {SAMPLE_QUESTIONS.map((q, idx) => (
                <button 
                  key={idx} 
                  disabled={isQuotaExhausted || isLoading}
                  onClick={() => handleSend(q)}
                  className="px-3.5 py-1.5 bg-earth-50 dark:bg-gray-900 text-earth-700 dark:text-gray-300 border border-earth-200 dark:border-gray-700 rounded-full text-xs font-semibold hover:bg-nature-50 dark:hover:bg-nature-900/30 hover:text-nature-700 hover:border-nature-200 disabled:opacity-40 disabled:cursor-not-allowed transition whitespace-nowrap"
                >
                  {q}
                </button>
              ))}
            </div>
          )}

          {/* Input Form Section */}
          <div className="p-3 md:p-4 bg-white dark:bg-gray-800 border-t border-earth-200 dark:border-gray-700 flex-shrink-0 space-y-2">
            {isQuotaExhausted && (
              <div className="px-3.5 py-2 rounded-xl bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800/50 text-xs font-semibold text-red-700 dark:text-red-300 text-center">
                Bugünkü {quota?.limit ?? 20} soru hakkınız doldu. Haklarınız gece 00:00'da (TSİ) yenilenecektir.
              </div>
            )}
            <form 
              onSubmit={(e) => { e.preventDefault(); handleSend(); }}
              className="relative flex items-center"
            >
              <textarea 
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    if (input.trim() && !isLoading && !isQuotaExhausted) handleSend();
                  }
                }}
                disabled={isLoading || isQuotaExhausted}
                placeholder={isQuotaExhausted ? "Günlük soru hakkınız doldu (00:00 TSİ'de yenilenir)" : "Yapay zekaya bir soru sorun..."}
                rows={1}
                className="w-full pl-5 pr-[100px] py-3.5 bg-white dark:bg-gray-800 border border-earth-300 dark:border-gray-600 rounded-2xl md:rounded-3xl focus:outline-none focus:ring-2 focus:ring-nature-500 focus:border-nature-500 text-earth-900 dark:text-gray-100 text-sm md:text-base disabled:opacity-50 transition shadow-sm resize-none overflow-y-auto scrollbar-hide min-h-[52px]"
                style={{ height: 'auto' }}
                onInput={(e) => {
                  const target = e.target as HTMLTextAreaElement;
                  target.style.height = 'auto';
                  target.style.height = Math.min(target.scrollHeight, 120) + 'px';
                }}
              />
              <div className="absolute right-2 bottom-2 flex items-center space-x-1">
                <button 
                  type="button" 
                  onClick={toggleListening}
                  title={isListening ? "Dinleniyor... (Kapatmak için tıklayın)" : "Sesli komut için tıklayın"}
                  className={`p-2 rounded-full transition shadow-md ${isListening ? 'bg-red-500 hover:bg-red-600 text-white animate-pulse' : 'bg-earth-100 hover:bg-earth-200 dark:bg-gray-700 dark:hover:bg-gray-600 text-earth-600 dark:text-gray-300'}`}
                >
                  {isListening ? <MicOff className="w-4.5 h-4.5 md:w-5 md:h-5" /> : <Mic className="w-4.5 h-4.5 md:w-5 md:h-5" />}
                </button>
                {isLoading ? (
                  <button 
                    type="button" 
                    onClick={handleStop}
                    title="İşlemi iptal et"
                    className="p-2 bg-red-600 hover:bg-red-700 text-white rounded-full transition shadow-md"
                  >
                    <Square className="w-4.5 h-4.5 md:w-5 md:h-5 fill-current" />
                  </button>
                ) : (
                  <button 
                    type="submit" 
                    disabled={!input.trim() || isQuotaExhausted}
                    className="p-2 bg-blue-600 hover:bg-blue-700 text-white rounded-full disabled:opacity-40 disabled:hover:bg-blue-600 transition shadow-md"
                  >
                    <Send className="w-4.5 h-4.5 md:w-5 md:h-5" />
                  </button>
                )}
              </div>
            </form>
          </div>

        </div>
    </div>
  );
};
export default Assistant;
