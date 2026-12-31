// @vitest-environment jsdom
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import BusinessProjectsPanel from '../../src/business/BusinessProjectsPanel.tsx';

const { completeBusinessOnboarding, updateBusinessProjectStatus } = vi.hoisted(() => ({ completeBusinessOnboarding: vi.fn(), updateBusinessProjectStatus: vi.fn() }));
vi.mock('../../src/lib/api.ts', () => ({
  api: { completeBusinessOnboarding: (...args: unknown[]) => completeBusinessOnboarding(...args), updateBusinessProjectStatus: (...args: unknown[]) => updateBusinessProjectStatus(...args) },
}));

const projects: Array<{ id: string; name: string; description: string; type: string; status: 'active' | 'paused' | 'completed'; createdAt: string }> = [
  { id: 'p1', name: 'Loja Aurora', description: 'Acessórios e moda', type: 'Loja online', status: 'active', createdAt: '2026-12-01T10:00:00.000Z' },
  { id: 'p2', name: 'Estúdio Norte', description: 'Serviços de design', type: 'Serviço', status: 'paused', createdAt: '2026-12-02T10:00:00.000Z' },
  { id: 'p3', name: 'Marca Horizonte', description: 'Projeto concluído', type: 'Marca', status: 'completed', createdAt: '2026-12-03T10:00:00.000Z' },
];
const goals: Array<{ id: string; workspaceId: string; projectId: string; title: string; target: number; currency: string; dueDate: string | null; createdAt: string; updatedAt: string }> = [];

describe('BusinessProjectsPanel', () => {
  beforeEach(() => { completeBusinessOnboarding.mockReset(); updateBusinessProjectStatus.mockReset(); });

  it('searches projects by name, type, and description', () => {
    render(<BusinessProjectsPanel initialProjects={projects} initialGoals={goals} onProjectsChange={vi.fn()} onGoalsChange={vi.fn()} />);

    fireEvent.change(screen.getByRole('textbox', { name: 'Pesquisar projetos' }), { target: { value: 'design' } });
    expect(screen.getByText('Estúdio Norte')).toBeInTheDocument();
    expect(screen.queryByText('Loja Aurora')).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole('textbox', { name: 'Pesquisar projetos' }), { target: { value: 'LOJA ONLINE' } });
    expect(screen.getByText('Loja Aurora')).toBeInTheDocument();
    expect(screen.queryByText('Estúdio Norte')).not.toBeInTheDocument();
  });

  it('filters by status and lets the user clear filters when there are no matches', () => {
    render(<BusinessProjectsPanel initialProjects={projects} initialGoals={goals} onProjectsChange={vi.fn()} onGoalsChange={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Pausados' }));
    expect(screen.getByText('Estúdio Norte')).toBeInTheDocument();
    expect(screen.queryByText('Loja Aurora')).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole('textbox', { name: 'Pesquisar projetos' }), { target: { value: 'não existe' } });
    expect(screen.getByText(/Não encontrámos projetos com estes filtros/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Limpar filtros' }));
    expect(screen.getByText('Loja Aurora')).toBeInTheDocument();
    expect(screen.getByText('Estúdio Norte')).toBeInTheDocument();
    expect(screen.getByText('Marca Horizonte')).toBeInTheDocument();
  });
  it('updates a project status and refreshes the parent project list', async () => {
    const onProjectsChange = vi.fn();
    updateBusinessProjectStatus.mockResolvedValue({ project: { ...projects[0], status: 'paused', updatedAt: '2026-12-31T12:00:00.000Z' } });
    render(<BusinessProjectsPanel initialProjects={projects} initialGoals={goals} onProjectsChange={onProjectsChange} onGoalsChange={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Pausar projeto Loja Aurora' }));
    expect(await screen.findByText('Pausado')).toBeInTheDocument();
    expect(updateBusinessProjectStatus).toHaveBeenCalledWith('p1', 'paused');
    expect(onProjectsChange).toHaveBeenCalledWith(expect.arrayContaining([
      expect.objectContaining({ id: 'p1', status: 'paused' }),
    ]));
  });

});
