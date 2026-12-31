import { describe, expect, it } from 'vitest';

import { aliasForms, unfoldableCharacters } from '../src/lib/alias';

describe('aliasForms', () => {
  it.each([
    ['Mutation Testing', 'mutation-testing', 'Mutation Testing'],
    ['mutation-testing', 'mutation-testing', 'Mutation Testing'],
    ['single source of truth', 'single-source-of-truth', 'Single Source of Truth'],
    ['Single-Source-Of-Truth', 'single-source-of-truth', 'Single Source of Truth'],
    ['CI Pipelines', 'ci-pipelines', 'CI Pipelines'],
    ['ci-pipelines', 'ci-pipelines', 'CI Pipelines'],
    ['3D Printing', '3d-printing', '3D Printing'],
    ['Web 2.0', 'web-2-0', 'Web 2 0'],
    ['Don\'t Repeat Yourself', 'dont-repeat-yourself', 'Dont Repeat Yourself'],
    ['Don’t repeat yourself', 'dont-repeat-yourself', 'Dont Repeat Yourself'],
    ['Café Société', 'cafe-societe', 'Cafe Societe'],
    ['  C++ / Rust!  ', 'c-rust', 'C Rust'],
    ['NFKD Forms', 'nfkd-forms', 'Nfkd Forms'],
  ])('%s gives the slug %s and the title %s', (alias, slug, title) => {
    expect(aliasForms(alias)).toEqual({ slug, title });
  });

  it('gives the same pair for an alias written in either form', () => {
    for (const [written, kebab] of [['Mutation Testing', 'mutation-testing'], ['CI Pipelines', 'ci-pipelines'], ['Rapid Prototyping and 3D Printing', 'rapid-prototyping-and-3d-printing']] as const) {
      expect(aliasForms(written)).toEqual(aliasForms(kebab));
    }
  });

  it('is idempotent: either form of a pair gives the pair back', () => {
    for (const alias of ['Mutation Testing', 'the art of the deal', 'Café Société', 'Don\'t Repeat Yourself', 'smart homes and iot', 'Web 2.0']) {
      const forms = aliasForms(alias);

      expect(aliasForms(forms.slug), alias).toEqual(forms);
      expect(aliasForms(forms.title), alias).toEqual(forms);
    }
  });

  it('gives an empty slug and title for an alias with no letters or digits', () => {
    expect(aliasForms('!?')).toEqual({ slug: '', title: '' });
  });
});

describe('unfoldableCharacters', () => {
  it('is empty for an alias whose letters all fold to ASCII', () => {
    expect(unfoldableCharacters('Café Société 3D')).toEqual([]);
  });

  it('names each letter or digit that has no ASCII form, once', () => {
    expect(unfoldableCharacters('Straße und Straße')).toEqual(['ß']);
    expect(unfoldableCharacters('漢字 Øresund')).toEqual(['漢', '字', 'Ø']);
  });
});
