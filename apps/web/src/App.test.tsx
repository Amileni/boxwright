import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { STEPS } from '@boxwright/project';
import { App } from './App.tsx';

function stepButton(title: string) {
  const nav = screen.getByRole('navigation', { name: 'Design steps' });
  return within(nav).getByRole('button', { name: new RegExp(title) });
}

describe('App', () => {
  afterEach(cleanup);

  it('lists every design step', () => {
    render(<App />);
    for (const step of STEPS) expect(stepButton(step.title)).toBeTruthy();
  });

  it('marks a step complete once filled in (inverted number)', () => {
    render(<App />);
    expect(stepButton('Context').className).not.toMatch(/complete/);
    fireEvent.click(screen.getByRole('radio', { name: /Indoor/ }));
    fireEvent.click(screen.getByRole('radio', { name: /Small/ }));
    expect(stepButton('Context').className).not.toMatch(/complete/);
    fireEvent.click(screen.getByRole('radio', { name: /Quiet music/ }));
    expect(stepButton('Context').className).not.toMatch(/complete/);
    fireEvent.click(screen.getByRole('radio', { name: /^Bookshelf/ }));
    expect(stepButton('Context').className).toMatch(/complete/);
    expect(stepButton('Context').textContent).toMatch(/\(complete\)/);
  });

  it('switches theme and remembers it', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('radio', { name: 'Dark theme' }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    fireEvent.click(screen.getByRole('radio', { name: 'System theme' }));
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });

  it('shows planned steps with their lot', () => {
    render(<App />);
    fireEvent.click(stepButton('Cutting'));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Cutting');
    expect(screen.getByText(/planned for lot 2/)).toBeTruthy();
  });
});
