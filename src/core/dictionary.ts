/** Everything that knows how reports are worded lives here. Patterns run on folded text. */

/** Anchor words that may be misspelt or misread by OCR. */
export const FUZZY_WORDS = [
  "anel",
  "valvar",
  "aortico",
  "aortica",
  "plano",
  "annulus",
  "aortic",
  "perimetro",
  "perimeter",
  "diametro",
  "diametros",
  "sinotubular",
  "sinotubular",
  "juncao",
  "junction",
  "valsalva",
  "sinus",
  "seio",
  "seios",
  "coronariano",
  "coronaria",
  "coronary",
  "tronco",
  "raiz",
  "aorta",
  "ascendente",
  "ascending",
  "descendente",
  "descending",
  "distancia",
  "altura",
  "height",
  "iliaca",
  "iliac",
  "femoral",
  "sistole",
  "sistolica",
  "diastole",
  "calcio",
  "escore",
  "agatston",
  "membranoso",
  "membranous",
  "septo",
  "septum",
  "saida",
  "tubular",
  "celiaco",
  "mesenterica",
  "bifurcacao",
  "toracoabdominal",
  "transicao",
  "crossa",
  "arterias",
  "arteria",
  "calcificacao",
  "calcification",
  "average",
  "derived",
  "eccentricity",
  "infrarrenal",
  "suprarrenal",
  "planimetria",
];

/** Words that decide the meaning. They only count when read exactly. */
export const EXACT_WORDS = [
  "direita",
  "direito",
  "esquerda",
  "esquerdo",
  "right",
  "left",
  "minimo",
  "maximo",
  "minimum",
  "maximum",
  "menor",
  "maior",
  "menores",
  "maiores",
  "area",
  "areas",
  "medio",
  "media",
  "mean",
  "comum",
  "externa",
  "interna",
  "common",
  "external",
  "internal",
  "anterior",
  "posterior",
  "superior",
  "inferior",
  "arteria",
  "arterial",
  "arteries",
  "artery",
  "valva",
  "valve",
  "valvas",
  "crista",
  "aspecto",
  "medidas",
  "proximal",
  "distal",
];

export type Shape = "diameters" | "length";

export interface Concept {
  id: string;
  pattern: RegExp;
  shape: Shape;
  /** Must also be present in the same label. */
  needs?: RegExp;
  sided?: boolean;
}

const HEIGHT = /\b(altura|distancia|height|ostio|ostico|ostium|origem)\b/;

/**
 * In priority order: a label such as "distance from the right coronary to the annular plane" names
 * two structures and the first match below wins. `other` structures exist to absorb their values.
 */
export const CONCEPTS: Concept[] = [
  { id: "rcaHeight", shape: "length", needs: HEIGHT, pattern: /\b(coronaria direita|right coronary|cd|acd|rca)\b/ },
  {
    id: "lcaHeight",
    shape: "length",
    needs: HEIGHT,
    pattern: /\b(coronaria esquerda|tronco (da |de )?coronaria|left (main|coronary)|tce|lca)\b/,
  },
  {
    id: "other",
    shape: "length",
    pattern:
      /\b(aorto-mitral|annulus to apex|valve to \w+|horizontal aorta|orificio|area valvar|area da valva|valve area|area (do )?orificio|bifurcation|overview|atrio|septo interventricular)\b/,
  },
  {
    id: "sinusHeight",
    shape: "length",
    pattern: /\b(altura (media )?(do|dos|de) seios?|(sinus|sinuses|sov)\b.{0,14}\bheight)\b/,
  },
  { id: "membranousSeptum", shape: "length", pattern: /\b(septo membranoso|membranous septum|ms length)\b/ },
  {
    id: "ascending40",
    shape: "diameters",
    pattern: /\b(ascendente|ascending)\b.{0,12}\b4(0 ?mm|(,0)? ?cm) (acima|above)/,
  },
  {
    id: "other",
    shape: "diameters",
    pattern:
      /\b(arco|crossa|arch|descendente|descending|celiac[oa]?|mesenteric[ao]?|renal|renais|infrarrenal|infrarenal|suprarrenal|bifurcacao|toracoabdominal|abdominal|tronco pulmonar|arteria pulmonar|interna|internal|superficial|profunda|subclavia|carotida)\b/,
  },
  { id: "ascending", shape: "diameters", pattern: /\b(aorta ascendente|asc(ending|\.)? aorta|ascendente)\b/ },
  { id: "stj", shape: "diameters", pattern: /\b(sino ?tubular|stj|jst)\b/ },
  {
    id: "sinus",
    shape: "diameters",
    pattern:
      /\b(seios? (de |da )?(valsalva|coronarianos?|aorticos?)|valsalva|raiz (da |de )?(aorta|aortica)|aortic root|sov)\b/,
  },
  { id: "cia", shape: "diameters", sided: true, pattern: /\b(iliacas? comu(m|ns)|common iliac|cia|aic)\b/ },
  { id: "eia", shape: "diameters", sided: true, pattern: /\b(iliacas? externas?|external iliac|eia|aie)\b/ },
  { id: "cfa", shape: "diameters", sided: true, pattern: /\b(femora(l|is)( comu(m|ns))?|common femoral|cfa|fa|afc)\b/ },
  { id: "lvot", shape: "diameters", pattern: /\b(lvot|vsve|via de saida)\b/ },
  { id: "annulus", shape: "diameters", pattern: /\b(annulus|anel|anulo|plano valvar|annular)\b/ },
];

export type Qualifier =
  "min" | "max" | "mean" | "area" | "perimeter" | "derived" | "diameter" | "eccentricity" | "left" | "right" | "non";

export const QUALIFIERS: [Qualifier, RegExp][] = [
  ["derived", /\b(derivado|derived|equivalente)\b/g],
  ["min", /\b(min|minimo|minimum|menor)\b/g],
  ["max", /\b(max|maximo|maximum|maior)\b/g],
  ["mean", /\b(medio|average|avg|mean)\b/g],
  ["area", /\barea\b/g],
  ["perimeter", /\b(perimetro|perimeter)\b/g],
  ["eccentricity", /\b(eccentricity|excentricidade)\b/g],
  ["diameter", /\b(diametros?|diameters?|ø)(?![a-z])/g],
  ["left", /\b(left|esquerdo|coronariano esquerdo)\b/g],
  ["right", /\b(right|direito|coronariano direito)\b/g],
  ["non", /\b(non|nao[- ]coronariano)\b/g],
];

/** A length next to one of these is not the size of the structure. */
export const NOT_A_SIZE =
  /\b(calcifica\w*|calcio|nodulos?|espess\w*|placas?|trombos?|proteses?|prosthe\w*|stent|size|cortes?|extens\w*|threshold|cateter|introdutor|sheath|contraste|anterior de|previamente)\b/;

export const SIDE = { right: /\b(direit[ao]|right|dir\.)/, left: /\b(esquerd[ao]|left|esq\.)/ };

/** Plausible limits in mm, mm² or degrees. Only used to catch a digit or comma lost by OCR. */
export const OCR_LIMITS: [RegExp, number, number][] = [
  [/\.area$/, 150, 1500],
  [/\.perimeter$/, 40, 150],
  [/^(cia|eia|cfa)\./, 2, 25],
  [/Height|Septum/, 1, 45],
  [/^angle\./, 0, 90],
  [/^(annulus|lvot|sinus|stj)\./, 10, 60],
  [/^ascending/, 15, 80],
];

export interface FieldDef {
  id: string;
  label: string;
  group: string;
}

const diameters = (id: string, label: string, group: string): FieldDef[] => [
  { id: `${id}.min`, label: `${label}: diâmetro mínimo`, group },
  { id: `${id}.max`, label: `${label}: diâmetro máximo`, group },
  { id: `${id}.mean`, label: `${label}: diâmetro médio`, group },
  { id: `${id}.diameter`, label: `${label}: diâmetro (sem especificar)`, group },
];
const area = (id: string, label: string, group: string): FieldDef[] => [
  { id: `${id}.area`, label: `${label}: área`, group },
  { id: `${id}.perimeter`, label: `${label}: perímetro`, group },
  { id: `${id}.areaDerived`, label: `${label}: diâmetro derivado da área`, group },
  { id: `${id}.perimeterDerived`, label: `${label}: diâmetro derivado do perímetro`, group },
];
const access = (["right", "left"] as const).flatMap((side) => {
  const name = side === "right" ? "direita" : "esquerda";
  const group = `Acesso ${side === "right" ? "direito" : "esquerdo"}`;
  return [
    ...diameters(`cia.${side}`, `Ilíaca comum ${name}`, group),
    { id: `cia.${side}.calcification`, label: `Ilíaca comum ${name}: calcificação`, group },
    ...diameters(`eia.${side}`, `Ilíaca externa ${name}`, group),
    { id: `eia.${side}.calcification`, label: `Ilíaca externa ${name}: calcificação`, group },
    ...diameters(`cfa.${side}`, `Femoral ${name}`, group),
    { id: `cfa.${side}.calcification`, label: `Femoral ${name}: calcificação`, group },
  ];
});

export const FIELDS: FieldDef[] = [
  { id: "phase", label: "Fase do ciclo", group: "Exame" },
  { id: "morphology", label: "Morfologia da valva", group: "Valva" },
  { id: "valveCalcification", label: "Calcificação valvar", group: "Valva" },
  { id: "agatston", label: "Escore de cálcio", group: "Valva" },
  ...diameters("annulus", "Anel", "Anel"),
  ...area("annulus", "Anel", "Anel"),
  { id: "annulus.eccentricity", label: "Anel: excentricidade", group: "Anel" },
  ...diameters("lvot", "VSVE", "VSVE"),
  ...area("lvot", "VSVE", "VSVE").slice(0, 2),
  { id: "sinus.left", label: "Seio esquerdo", group: "Raiz" },
  { id: "sinus.right", label: "Seio direito", group: "Raiz" },
  { id: "sinus.non", label: "Seio não coronariano", group: "Raiz" },
  { id: "sinus.diameters", label: "Seios de Valsalva: diâmetros", group: "Raiz" },
  { id: "sinusHeight", label: "Altura do seio de Valsalva", group: "Raiz" },
  ...diameters("stj", "Junção sinotubular", "Raiz"),
  { id: "lcaHeight", label: "Altura do tronco da coronária esquerda", group: "Raiz" },
  { id: "rcaHeight", label: "Altura da coronária direita", group: "Raiz" },
  ...diameters("ascending", "Aorta ascendente", "Raiz"),
  ...diameters("ascending40", "Aorta ascendente 40 mm acima do anel", "Raiz"),
  ...access,
  { id: "angle.coplanar", label: "Ângulo de implante (3 cúspides)", group: "Implante" },
  { id: "angle.overlap", label: "Ângulo de sobreposição de cúspides", group: "Implante" },
  { id: "membranousSeptum", label: "Septo membranoso", group: "Implante" },
];

/** Shown even when missing. The rest only appears when the report brings it. */
export const CORE_FIELDS = new Set([
  "phase",
  "morphology",
  "valveCalcification",
  "agatston",
  "annulus.min",
  "annulus.max",
  "annulus.area",
  "annulus.perimeter",
  "lvot.min",
  "lvot.max",
  "sinusHeight",
  "stj.min",
  "stj.max",
  "lcaHeight",
  "rcaHeight",
  "ascending.min",
  "ascending.max",
  "angle.coplanar",
  "angle.overlap",
  "membranousSeptum",
]);
