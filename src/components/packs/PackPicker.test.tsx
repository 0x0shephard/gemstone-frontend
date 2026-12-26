import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import type { PackPool } from '@/services/offchain/packs';
import { PackPicker } from './PackPicker';

const pool = { status: 'open', packs: 3, opened: 1, openedPacks: [2] } as PackPool;

function Where() {
  const { pathname, search } = useLocation();
  return <p>{pathname + search}</p>;
}

function show(value: PackPool) {
  render(
    <MemoryRouter initialEntries={['/packs/p']}>
      <Routes>
        <Route path="/packs/p" element={<PackPicker pool={value} />} />
        <Route path="/claim" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('choosing a pack', () => {
  it('asks for the code of the picked pack and hands over to the claim page', async () => {
    show(pool);
    await userEvent.click(screen.getByRole('button', { name: 'Pack No. 3' }));
    const next = screen.getByRole('button', { name: 'Continue to open' });
    await userEvent.type(screen.getByRole('textbox'), 'abcd-efgh');
    expect(next).toBeDisabled();
    await userEvent.type(screen.getByRole('textbox'), '-jkmn-pqrs');
    await userEvent.click(next);
    expect(screen.getByText('/claim?kit=abcd-efgh-jkmn-pqrs')).toBeInTheDocument();
  });

  it('does not offer an opened pack', () => {
    show(pool);
    expect(screen.getByRole('button', { name: 'Pack No. 2, already opened' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Pack No. 1' })).toBeEnabled();
  });

  it('waits for the draw', () => {
    show({ ...pool, status: 'drawing', opened: 0, openedPacks: [] });
    for (const button of screen.getAllByRole('button')) expect(button).toBeDisabled();
  });
});
