// Brand redesign, piece H, and brand book 3.3 (Azar 1405): the colour names the ERP shows the shop owner say what the
// site draws: the milk-white page («شیری»), tile-white («سفید کاشی») and solid lapis («لاجوردی») grounds, a lapis or a light
// bar, and lapis, grey and lacquer-red words. The ERP offers only the choices the site really has, and shows a saved old
// value as the choice it is drawn as.
import { describe, expect, it } from 'vitest';
import {
  HOME_BACKGROUND_CHOICES, SECTION_BACKGROUNDS, SECTION_BACKGROUND_CHOICES, SECTION_BACKGROUND_TITLES, TEXT_COLORS, TEXT_COLOR_CHOICES, TEXT_COLOR_TITLES, sectionBackgroundChoice, sectionBackgroundChoices,
} from '../../lib/storefront/storefrontPageParts';
import { NOTICE_COLORS, NOTICE_COLOR_CHOICES, NOTICE_COLOR_TITLES, noticeColorChoice } from '../../lib/storefront/storefrontNoticeRules';
import { PAGE_TEMPLATES, emptySection } from '../../lib/storefront/storefrontPageTemplates';

const titlesOf = <T extends string>(choices: readonly T[], titles: Readonly<Record<T, string>>) => choices.map(choice => titles[choice]);

describe('the colour names of the site builder', () => {
  it('offers each ground, bar and text colour the site draws once, under one name, and never the old navy, blue or red names', () => {
    expect(SECTION_BACKGROUND_CHOICES).toEqual(['white', 'cream', 'dark']);
    expect(titlesOf(SECTION_BACKGROUND_CHOICES, SECTION_BACKGROUND_TITLES)).toEqual(['شیری', 'سفید کاشی', 'لاجوردی']);
    expect(NOTICE_COLOR_CHOICES).toEqual(['dark', 'cream']);
    expect(titlesOf(NOTICE_COLOR_CHOICES, NOTICE_COLOR_TITLES)).toEqual(['لاجوردی', 'روشن']);
    expect(TEXT_COLOR_CHOICES).toEqual(['brand', 'muted', 'danger']);
    expect(titlesOf(TEXT_COLOR_CHOICES, TEXT_COLOR_TITLES)).toEqual(['لاجوردی', 'خاکستری', 'لاکی']);
    for (const name of [...Object.values(SECTION_BACKGROUND_TITLES), ...Object.values(NOTICE_COLOR_TITLES), ...Object.values(TEXT_COLOR_TITLES)]) {
      expect(name).not.toMatch(/سرمه|آبی|قرمز|سفید$/);
    }
  });

  it('keeps every saved value valid and shows it as the choice the site draws it as', () => {
    // a draft saved before keeps its names: the stored lists are unchanged
    expect(SECTION_BACKGROUNDS).toEqual(['white', 'cream', 'brand', 'dark']);
    expect(NOTICE_COLORS).toEqual(['brand', 'dark', 'cream']);
    expect(TEXT_COLORS).toEqual(['brand', 'accent', 'muted', 'danger']);
    expect(SECTION_BACKGROUNDS.map(background => sectionBackgroundChoice(background, 'text'))).toEqual(['white', 'cream', 'dark', 'dark']);
    expect(NOTICE_COLORS.map(noticeColorChoice)).toEqual(['dark', 'dark', 'cream']);
    expect(TEXT_COLOR_TITLES.accent).toBe(TEXT_COLOR_TITLES.brand);
  });

  it('offers a home page part only the white and light grounds the site draws it on, and shows any other saved ground as light', () => {
    // HomeSections.tsx draws the home page's «کالکشن» and «تازه‌ترین خبرها» milk-white or tile-white, whatever else is saved
    expect(sectionBackgroundChoices('collectionIntro')).toEqual(HOME_BACKGROUND_CHOICES);
    expect(sectionBackgroundChoices('latestNews')).toEqual(['white', 'cream']);
    expect(sectionBackgroundChoices('text')).toEqual(SECTION_BACKGROUND_CHOICES);
    expect(titlesOf(HOME_BACKGROUND_CHOICES, SECTION_BACKGROUND_TITLES)).toEqual(['شیری', 'سفید کاشی']);
    expect(SECTION_BACKGROUNDS.map(background => sectionBackgroundChoice(background, 'collectionIntro'))).toEqual(['white', 'cream', 'cream', 'cream']);
  });

  it('starts a new top-of-page part, and the about-page template, on the lapis ground the site draws', () => {
    expect(emptySection('hero').background).toBe('dark');
    for (const template of PAGE_TEMPLATES) {
      for (const section of template.sections()) expect(section.background, `${template.key} ${section.kind}`).not.toBe('brand');
    }
  });
});
