import { createContext, useContext, useState } from 'react';
import { DICT } from '../lib/i18n.js';
const Ctx = createContext(null);
export const useI18n = () => useContext(Ctx);
export function I18nProvider({ children }) {
  const [lang, setLang] = useState(() => localStorage.getItem('gs_lang') || 'en');
  const set = (l) => { setLang(l); try { localStorage.setItem('gs_lang', l); } catch {} };
  const t = (k) => DICT[lang]?.[k] ?? DICT.en[k] ?? k;
  return <Ctx.Provider value={{ lang, setLang: set, t, toggle: () => set(lang === 'en' ? 'te' : 'en') }}>{children}</Ctx.Provider>;
}
