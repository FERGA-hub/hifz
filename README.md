# Abdurahmoniy — hifz yordamchisi

Abdurahmoniy mushafi (Toshkent nashri, 608 bet) uchun yodlash va takror ilovasi.
Brauzerda ishlaydi, server talab qilmaydi, o‘qigan ovozingiz qurilmadan chiqmaydi.

## Nimalar bor

- **Mutolaa** — oddiy o‘qish.
- **Takror** — sahifa blur holatda turadi, to‘g‘ri o‘qilgan qator ochiladi.
- **Test / Ustoz** — jimjit imtihon: sahifa ochilmaydi, ovoz va vibratsiya o‘chiq.
  Yakunida xato qatorlar qizil, uzoq pauza qilingan qatorlar sariq belgilanadi.
- **Mening natijalarim** — har imtihon `localStorage` ga saqlanadi.
- **Murojaa rejasi** — 608 betlik issiqlik xaritasi va kundalik takror ro‘yxati.
- **Sozlash** — tayyor ovoz yozuvini shu dvigateldan o‘tkazib, tanish aniqligini o‘lchash.
- **Luqma** — 5 soniya jim qolsangiz keyingi so‘z ko‘rsatiladi va xato deb yozilmaydi.
- **Yordam darajalari** — har qatorning yoki har oyatning birinchi so‘zini ochiq qoldirish.

## Mushaf tasvirlari

**Tasvirlar bu repoda yo‘q va tarqatilmaydi** — ular nashriyotga tegishli.
Ilova birinchi ochilganda `mushaf.dat` faylini so‘raydi; u faqat shu qurilma
xotirasiga (IndexedDB) yoziladi va internetga yuborilmaydi.

Qur’on matni va qator chegaralari `data/lines.json` da: 608 bet, 8875 qator,
har qator uchun aniq so‘z oralig‘i (`sura:oyat:so‘z`).

## Ovoz tanish

[tarteel-ai/whisper-base-ar-quran](https://huggingface.co/tarteel-ai/whisper-base-ar-quran)
(Apache-2.0) modelining ONNX nusxasi, [transformers.js](https://github.com/huggingface/transformers.js)
orqali brauzerda ishlaydi. Model bir marta yuklanadi (~100 MB). WebGPU bo‘lsa `fp16`,
bo‘lmasa CPU’da `q8`.

Ovoz yozuvi hech qaerga yuborilmaydi.

## Mahalliy ishga tushirish

```
python3 -m http.server 8137
```

So‘ng `http://localhost:8137`. Mikrofon faqat `localhost` yoki `https` da ishlaydi.

## Litsenziya

Kod: MIT. Mushaf tasvirlari va Qur’on matni bundan mustasno.
