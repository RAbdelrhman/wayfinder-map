// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import type { StandaloneCanvas } from '../standalone.js';
import { mountGallery } from './standaloneGallery.js';

const board: StandaloneCanvas = {
  repo: 'octo/demo', branch: 'prototype/example', sha: 'a'.repeat(40), board: 'prototypes/example/index.html',
  title: 'Example', issue: null, updatedAt: null, poster: 'prototypes/example/assets/poster.webp', pages: 1, options: 2,
};

function mount(query = '') {
  history.replaceState(null, '', '/prototypes' + query);
  const root = document.createElement('main');
  document.body.append(root);
  const update = mountGallery(root, null);
  update({ items: [board], loading: false, failures: [] });
  const trigger = root.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!;
  const menu = root.querySelector<HTMLElement>('[role="menu"]')!;
  const repo = menu.querySelector<HTMLButtonElement>('[value="repo"]')!;
  const latest = menu.querySelector<HTMLButtonElement>('[value="latest"]')!;
  return { root, trigger, menu, repo, latest, update, search: root.querySelector('input')! };
}

function key(target: HTMLElement, value: string): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true }));
}

afterEach(() => {
  document.body.replaceChildren();
  history.replaceState(null, '', '/');
});

describe('Prototypes Group by menu', () => {
  it('reflects the URL and preserves the search and repository when changing grouping', () => {
    const { root, trigger, menu, repo, latest, search } = mount('?repo=octo%2Fdemo&q=Exam&group=repo');
    expect(trigger.getAttribute('aria-controls')).toBe(menu.id);
    expect(trigger.textContent).toContain('Repository');
    expect(menu.hidden).toBe(true);
    expect(root.querySelector('.standalone-results section')).not.toBeNull();
    trigger.click();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(repo);
    expect(repo.getAttribute('aria-checked')).toBe('true');
    latest.click();
    expect(trigger.textContent).toContain('Latest');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
    expect(menu.hidden).toBe(true);
    expect(latest.getAttribute('aria-checked')).toBe('true');
    expect(repo.getAttribute('aria-checked')).toBe('false');
    expect(search.value).toBe('Exam');
    expect(location.search).toBe('?repo=octo%2Fdemo&q=Exam');
    expect(root.querySelector('.standalone-results section')).toBeNull();
    trigger.click();
    repo.click();
    expect(new URLSearchParams(location.search).get('group')).toBe('repo');
    expect(root.querySelector('.standalone-results section h2')?.textContent).toContain(board.repo);
  });

  it('moves focus independently of the checkmark and cancels without changing the results', () => {
    const { root, trigger, menu, repo, latest } = mount();
    const card = root.querySelector('.standalone-card');
    key(trigger, 'ArrowDown');
    expect(document.activeElement).toBe(repo);
    key(repo, 'ArrowUp');
    expect(document.activeElement).toBe(latest);
    key(latest, 'ArrowDown');
    expect(document.activeElement).toBe(repo);
    key(repo, 'End');
    expect(document.activeElement).toBe(latest);
    key(latest, 'Home');
    expect(document.activeElement).toBe(repo);
    expect(latest.getAttribute('aria-checked')).toBe('true');
    key(repo, 'Escape');
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).toBe(trigger);
    expect(location.search).toBe('');
    expect(root.querySelector('.standalone-card')).toBe(card);
  });

  it('keeps the menu usable through a refresh and dismisses it on Tab, toggle or focus leaving', () => {
    const { trigger, menu, latest, search, update } = mount();
    key(trigger, 'ArrowUp');
    update({ items: [], loading: true, failures: [] });
    update({ items: [board], loading: false, failures: [] });
    expect(document.activeElement).toBe(latest);
    key(latest, 'Tab');
    expect(menu.hidden).toBe(true);
    trigger.click();
    trigger.click();
    expect(menu.hidden).toBe(true);
    trigger.click();
    search.focus();
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).toBe(search);
  });

  it('lets / return to search with a preloaded canvas, but leaves a live viewer alone', () => {
    const { trigger, latest, menu, search } = mount();
    const viewer = document.createElement('section');
    viewer.id = 'canvas-viewer';
    viewer.setAttribute('inert', '');
    document.body.append(viewer);
    trigger.click();
    key(latest, '/');
    expect(document.activeElement).toBe(search);
    expect(menu.hidden).toBe(true);
    viewer.removeAttribute('inert');
    const control = document.createElement('button');
    viewer.append(control);
    control.focus();
    key(control, '/');
    expect(document.activeElement).toBe(control);
  });
});
