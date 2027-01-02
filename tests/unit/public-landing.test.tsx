// @vitest-environment jsdom
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import PublicLanding from '../../src/business/PublicLanding.tsx';

describe('public landing navigation', () => {
  it('opens and closes the mobile navigation after selecting a section', () => {
    render(<PublicLanding onEnter={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Abrir menu' }));
    expect(screen.getByRole('navigation', { name: 'Navegação móvel' })).toBeTruthy();
    fireEvent.click(screen.getByRole('navigation', { name: 'Navegação móvel' }).querySelector('a[href="#funcionalidades"]')!);
    expect(screen.queryByRole('navigation', { name: 'Navegação móvel' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Abrir menu' })).toBeTruthy();
  });

  it('opens sign-in from the mobile menu', () => {
    const onEnter = vi.fn();
    render(<PublicLanding onEnter={onEnter} />);
    fireEvent.click(screen.getByRole('button', { name: 'Abrir menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Entrar na conta' }));
    expect(onEnter).toHaveBeenCalledWith('login');
    expect(screen.queryByRole('navigation', { name: 'Navegação móvel' })).toBeNull();
  });
});
