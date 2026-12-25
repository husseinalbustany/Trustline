import type { Lang } from '../words';

/** What the preview's microphone "hears". */
export const sampleSpeech: Record<Lang, string> = {
  en: 'The brake on a wheelchair by the main entrance does not hold. It rolled while a patient was sitting down. A colleague caught it in time and nobody was hurt.',
  ar: 'مكبح كرسي متحرك عند المدخل الرئيسي لا يثبت. تحرك الكرسي أثناء جلوس مريض عليه. أمسكه أحد الزملاء في الوقت المناسب ولم يُصب أحد.',
  fr: 'Le frein d’un fauteuil roulant près de l’entrée principale ne tient pas. Le fauteuil a roulé pendant qu’un patient s’asseyait. Un collègue l’a retenu à temps et personne n’a été blessé.',
};

/** What its camera "sees": a drawn wheelchair wheel and its brake, no person. */
const picture = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><defs><linearGradient id="w" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#dfe7ea"/><stop offset="1" stop-color="#c3cfd5"/></linearGradient></defs><rect width="400" height="290" fill="url(#w)"/><rect y="290" width="400" height="110" fill="#9aa8ae"/><path d="M0 290h400" stroke="#7f8e95" stroke-width="4"/><ellipse cx="205" cy="338" rx="135" ry="12" fill="#000" opacity=".16"/><g fill="none" stroke-linecap="round"><circle cx="205" cy="220" r="116" stroke="#23303a" stroke-width="17"/><circle cx="205" cy="220" r="94" stroke="#8d9aa2" stroke-width="5"/><path d="M205 220V126M205 220l81-47M205 220l81 47M205 220v94M205 220l-81 47M205 220l-81-47" stroke="#6b7a83" stroke-width="5"/><path d="M84 92h130v40" stroke="#33434e" stroke-width="14"/><path d="M84 92V20" stroke="#33434e" stroke-width="14"/><path d="M84 24H44" stroke="#1b252c" stroke-width="18"/><path d="M285 96l28 44-22 12" stroke="#c6402f" stroke-width="15" stroke-linejoin="round"/></g><circle cx="205" cy="220" r="17" fill="#23303a"/></svg>`;
export const samplePhoto = `data:image/svg+xml;utf8,${encodeURIComponent(picture)}`;
