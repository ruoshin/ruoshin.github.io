export const LOCALES = ["zh-Hant", "en"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "zh-Hant";

export type Localized<T = string> = Record<Locale, T>;

export function getLocale(astroLocale: string | undefined): Locale {
  return astroLocale === "en" ? "en" : "zh-Hant";
}

export function otherLocale(locale: Locale): Locale {
  return locale === "en" ? "zh-Hant" : "en";
}

export function localePath(locale: Locale, path = ""): string {
  const clean = path.replace(/^\//, "");
  return locale === DEFAULT_LOCALE ? `/${clean}` : `/${locale}/${clean}`;
}

export function tx(zh: string, en: string): Localized {
  return { "zh-Hant": zh, en };
}

export const ui = {
  metaDescription: {
    "zh-Hant": "Ruoshin Wang — 資深前端工程師，重視設計與功能易用性，為使用者打造良好體驗的產品。",
    en: "Ruoshin Wang — Senior Front-end Engineer focused on design quality and usability, building products that feel good to use.",
  },

  langToggleLabel: { "zh-Hant": "EN", en: "中" },
  langToggleAria: {
    "zh-Hant": "Switch to English",
    en: "切換到中文",
  },

  heroHeadline: {
    "zh-Hant": "Hi, I'm Ruoshin",
    en: "Hi, I'm Ruoshin",
  },

  experienceLabel: { "zh-Hant": "Experience", en: "Experience" },
  modalClose: { "zh-Hant": "關閉", en: "Close" },
  modalRelatedProjects: { "zh-Hant": "相關專案", en: "Related projects" },

  skillsLabel: { "zh-Hant": "Skills", en: "Skills" },
  skillsBagOpen: {
    "zh-Hant": "剪開肥料袋",
    en: "Open the bag",
  },
  skillsBagLabel: {
    "zh-Hant": "技能肥料",
    en: "Skill blend",
  },
  skillsBagPour: {
    "zh-Hant": "把肥料倒進盆栽",
    en: "Pour the bag onto the bonsai",
  },
  skillsBagKicker: {
    "zh-Hant": "Front-end blend",
    en: "Front-end blend",
  },
  skillsBagNet: {
    "zh-Hant": "內含 {n} 項技能",
    en: "Net {n} skills",
  },
  sceneFallbackTitle: {
    "zh-Hant": "經歷",
    en: "Experience",
  },
  skillsBagReset: {
    "zh-Hant": "重新裝袋",
    en: "Refill bag",
  },

  contactGithub: { "zh-Hant": "GitHub", en: "GitHub" },
} satisfies Record<string, Localized>;

export const aboutFacetsByLocale: Localized<{ title: string; body: string }[]> = {
  "zh-Hant": [
    {
      title: "Frontend",
      body: "十年以上 React 與現代前端工具經驗，從產品架構到細節互動都能掌握。",
    },
    {
      title: "Backend-aware",
      body: "曾任 PHP 後端工程師，能與後端工程師有效對話、共同設計 API 與資料流，減少在跨部門間溝通上的誤差。",
    },
    {
      title: "Design-aware",
      body: "熟悉 Figma 與設計協作流程，能還原並提出可行性建議。",
    },
  ],
  en: [
    {
      title: "Frontend",
      body: "Over a decade of React and modern frontend tooling — comfortable from product architecture down to interaction details.",
    },
    {
      title: "Backend-aware",
      body: "Former PHP developer — able to design API contracts and data flows together with backend engineers.",
    },
    {
      title: "Design-aware",
      body: "Fluent in Figma and design handoff, able to translate intent and surface tradeoffs.",
    },
  ],
};
