/**
 * Línguas dos títulos: bandeira (imagem SVG — os emojis de bandeira não aparecem no Windows) + código.
 * A língua de um título vem do IMDb, do Whisper ou do editor (manual): api/src/lib/lang.js.
 */
import { Tooltip } from 'antd';
import { Globe } from 'lucide-react';
import {
  AE, BD, BG, CN, CZ, DE, DK, EE, ES, FI, FR, GB, GR, HR, HU, ID, IE, IL, IN, IR, IS, IT, JP, KR, LT, LV,
  MY, NL, NO, PH, PK, PL, PT, RO, RS, RU, SE, SI, SK, TH, TR, UA, VN, ZA, KE,
} from 'country-flag-icons/react/3x2';

// código ISO 639-1 → nome em português e bandeira (a do país mais associado à língua)
export const LANGS = {
  pt: { name: 'Português', flag: PT },
  en: { name: 'Inglês', flag: GB },
  es: { name: 'Espanhol', flag: ES },
  fr: { name: 'Francês', flag: FR },
  de: { name: 'Alemão', flag: DE },
  it: { name: 'Italiano', flag: IT },
  ja: { name: 'Japonês', flag: JP },
  ko: { name: 'Coreano', flag: KR },
  zh: { name: 'Chinês', flag: CN },
  ru: { name: 'Russo', flag: RU },
  hi: { name: 'Hindi', flag: IN },
  nl: { name: 'Neerlandês', flag: NL },
  sv: { name: 'Sueco', flag: SE },
  no: { name: 'Norueguês', flag: NO },
  da: { name: 'Dinamarquês', flag: DK },
  fi: { name: 'Finlandês', flag: FI },
  pl: { name: 'Polaco', flag: PL },
  tr: { name: 'Turco', flag: TR },
  ar: { name: 'Árabe', flag: AE },
  he: { name: 'Hebraico', flag: IL },
  fa: { name: 'Persa', flag: IR },
  el: { name: 'Grego', flag: GR },
  cs: { name: 'Checo', flag: CZ },
  sk: { name: 'Eslovaco', flag: SK },
  hu: { name: 'Húngaro', flag: HU },
  ro: { name: 'Romeno', flag: RO },
  bg: { name: 'Búlgaro', flag: BG },
  hr: { name: 'Croata', flag: HR },
  sr: { name: 'Sérvio', flag: RS },
  sl: { name: 'Esloveno', flag: SI },
  uk: { name: 'Ucraniano', flag: UA },
  et: { name: 'Estónio', flag: EE },
  lv: { name: 'Letão', flag: LV },
  lt: { name: 'Lituano', flag: LT },
  is: { name: 'Islandês', flag: IS },
  ga: { name: 'Irlandês', flag: IE },
  th: { name: 'Tailandês', flag: TH },
  vi: { name: 'Vietnamita', flag: VN },
  id: { name: 'Indonésio', flag: ID },
  ms: { name: 'Malaio', flag: MY },
  tl: { name: 'Filipino', flag: PH },
  ta: { name: 'Tâmil', flag: IN },
  te: { name: 'Telugu', flag: IN },
  ml: { name: 'Malaiala', flag: IN },
  bn: { name: 'Bengali', flag: BD },
  ur: { name: 'Urdu', flag: PK },
  af: { name: 'Africânder', flag: ZA },
  sw: { name: 'Suaíli', flag: KE },
  ca: { name: 'Catalão', flag: null },
  eu: { name: 'Basco', flag: null },
  gl: { name: 'Galego', flag: null },
  la: { name: 'Latim', flag: null },
};
export const langName = (code) => LANGS[code]?.name || (code ? code.toUpperCase() : 'Sem língua');

const SRC = { imdb: 'do IMDb', whisper: 'ouvida pelo Whisper', manual: 'escolhida à mão' };

/** bandeira pequena; com label → também o código (ex.: [🇫🇷 FR]) */
export function Flag({ code, size = 14 }) {
  const F = LANGS[code]?.flag;
  return F
    ? <F className="lang-flag-img" style={{ height: size * 0.72, width: size * 1.08 }} aria-hidden />
    : <Globe size={size - 2} className="lang-flag-globe" aria-hidden />;
}

/**
 * Etiqueta da língua: bandeira + código, com o nome (e de onde veio) ao passar o rato.
 *  variant: "badge" (por cima do poster) · "chip" (tabelas, editor)
 */
export function LangTag({ code, src, variant = 'chip', label = true, extra }) {
  if (!code) return null;
  const tip = [langName(code), src && SRC[src] ? `(${SRC[src]})` : null, extra].filter(Boolean).join(' ');
  return (
    <Tooltip title={tip}>
      <span className={`lang-tag lang-${variant}${src === 'manual' ? ' manual' : ''}`}>
        <Flag code={code} />
        {label && <span className="lang-code">{code.toUpperCase()}</span>}
      </span>
    </Tooltip>
  );
}

/** faixas de áudio do ficheiro ("pt,fr") → bandeiras pequenas */
export function AudioLangs({ value, max = 4 }) {
  const list = String(value || '').split(',').filter(Boolean);
  if (!list.length) return null;
  return (
    <Tooltip title={`Áudio do ficheiro: ${list.map(langName).join(', ')}`}>
      <span className="lang-audio">
        {list.slice(0, max).map((c) => <Flag key={c} code={c} size={12} />)}
        {list.length > max && <span className="muted small">+{list.length - max}</span>}
      </span>
    </Tooltip>
  );
}

/** opções para um Select do antd: "Automática" + todas as línguas, com bandeira */
export function langOptions({ auto } = {}) {
  const opts = Object.entries(LANGS)
    .sort((a, b) => a[1].name.localeCompare(b[1].name, 'pt'))
    .map(([code, l]) => ({ value: code, search: `${l.name} ${code}`, label: <span className="lang-option"><Flag code={code} />{l.name}<span className="muted small"> {code}</span></span> }));
  return auto ? [{ value: '', search: 'automática', label: <span className="lang-option"><Globe size={13} />{auto}</span> }, ...opts] : opts;
}
