import { describe, expect, it } from 'vitest';

import { titleCase, topicName } from '../src/lib/title-case';

describe('titleCase', () => {
  it.each([
    ['coding agents', 'Coding Agents'],
    ['continuous integration', 'Continuous Integration'],
    ['rapid prototyping and 3d printing', 'Rapid Prototyping and 3D Printing'],
    ['smart homes and iot', 'Smart Homes and IoT'],
    ['software testing', 'Software Testing'],
    ['the art of the deal', 'The Art of the Deal'],
    ['what to build in', 'What to Build In'],
    ['ci and cd for ai apis', 'CI and CD for AI APIs'],
    ['using github with typescript', 'Using GitHub with TypeScript'],
    ['finite-element checks', 'Finite-Element Checks'],
    ['4k video', '4K Video'],
    ['rust', 'Rust'],
  ])('%s', (input, expected) => {
    expect(titleCase(input)).toBe(expected);
  });

  it('keeps a word that already has a capital letter in it', () => {
    expect(titleCase('IoT devices and GitHub Actions')).toBe('IoT Devices and GitHub Actions');
  });

  it('leaves a title that is already in title case unchanged, so applying it twice is safe', () => {
    for (const title of ['Rapid Prototyping and 3D Printing', 'Smart Homes and IoT', 'Gardening and Container Planting']) {
      expect(titleCase(title)).toBe(title);
    }
  });

  it('puts a sentence-case title into title case', () => {
    expect(titleCase('App development')).toBe('App Development');
    expect(titleCase('Bread and sourdough starters')).toBe('Bread and Sourdough Starters');
  });

  it('collapses extra spaces and handles the empty string', () => {
    expect(titleCase('  coding   agents ')).toBe('Coding Agents');
    expect(titleCase('')).toBe('');
  });
});

describe('topicName', () => {
  it('derives a name from the slug', () => {
    expect(topicName('coding-agents')).toBe('Coding Agents');
    expect(topicName('rapid-prototyping-and-3d-printing')).toBe('Rapid Prototyping and 3D Printing');
    expect(topicName('smart-homes-and-iot')).toBe('Smart Homes and IoT');
  });

  it('names a nested topic by its last part', () => {
    expect(topicName('ai/machine-learning')).toBe('Machine Learning');
  });

  it('puts a defined title into title case instead of the slug', () => {
    expect(topicName('app-development', 'App development')).toBe('App Development');
  });
});
