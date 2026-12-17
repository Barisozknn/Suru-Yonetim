import { db } from '../lib/db';
import type { GunlukNotu } from '../types';
import { calculateAgeInDays } from '../utils/calfCalculations';
import { invokeAiAssistant } from './aiQuotaService';

export const analyzeDiaryNotes = async (notes: GunlukNotu[]) => {
  if (!notes || notes.length === 0) {
    throw new Error('Analiz edilecek not bulunamadı.');
  }

  // 1. Extract all mentioned tags (@kupeNo)
  const mentionedTags = new Set<string>();
  notes.forEach(note => {
    const matches = note.metin.match(/@[a-zA-ZçğıöşüÇĞİÖŞÜ0-9]+/g);
    if (matches) {
      matches.forEach(m => mentionedTags.add(m.substring(1).trim()));
    }
  });

  // 2. Fetch context for these tags
  let contextInfo = '';
  if (mentionedTags.size > 0) {
    const tagsArray = Array.from(mentionedTags);
    const allAnimals = await db.hayvanlar.toArray();
    
    const matchedAnimals = allAnimals.filter(a => 
      tagsArray.some(tag => a.kupeNo.toLowerCase().includes(tag.toLowerCase()))
    );

    if (matchedAnimals.length > 0) {
      contextInfo = `\n[BAĞLAM: Bahsedilen Hayvanlar Hakkında Bilgiler]\n`;
      matchedAnimals.forEach(a => {
        const yasGun = calculateAgeInDays(a.dogumTarihi);
        const yasMetin = yasGun > 365 ? `${Math.floor(yasGun/365)} yaş` : `${Math.floor(yasGun/30)} aylık`;
        contextInfo += `- @${a.kupeNo}: ${a.tur} (${a.irk}), ${a.cinsiyet}, ${yasMetin}, Durum: ${a.durum}, Ağırlık: ${a.guncelAgirlikKg}kg.\n`;
      });
    }
  }

  const prompt = `Aşağıda çiftlik yöneticisinin günlük notları bulunmaktadır. Lütfen bu notları dikkatlice okuyup bir veteriner ve ziraat mühendisi (sürü yöneticisi) gözüyle profesyonel bir özet ve değerlendirme raporu çıkar. Maddeler halinde önemli olayları vurgula, aralarındaki olası bağlantıları (hastalık, verim düşüşü vb.) tespit et ve gelecek hafta için net bir "Yapılacaklar / Takip Edilecekler" listesi çıkar.\n${contextInfo}\n[NOTLAR]:\n${notes.map(n => `- Tarih: ${n.tarih} | Not: ${n.metin}`).join('\n')}`;

  try {
    // Günlük not analizi Edge Function üzerinden çalışır ancak günlük 20 soru kotasından DÜŞMEZ (mode: 'diary_analysis')
    const data = await invokeAiAssistant({
      mode: 'diary_analysis',
      prompt,
    });

    return data.reply || data.message?.content || 'Analiz sonucu alınamadı.';
  } catch (error: any) {
    console.error("AI Analiz Hatası:", error);
    throw new Error(error?.message || 'Yapay zeka analiz servisiyle iletişim kurulamadı.');
  }
};
