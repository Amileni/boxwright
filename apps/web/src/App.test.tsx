import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { App } from './App.tsx';
import { STEPS } from './steps.ts';

describe('App shell', () => {
  afterEach(cleanup);

  it('lists every design step', () => {
    render(<App />);
    for (const step of STEPS) {
      expect(screen.getByRole('button', { name: new RegExp(step.title) })).toBeTruthy();
    }
  });

  it('switches the active step', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /Cutting/ }));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Cutting');
  });
});
