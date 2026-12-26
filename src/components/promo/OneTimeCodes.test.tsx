import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, Link, RouterProvider } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { OneTimeCodes } from './OneTimeCodes';

const onDone = vi.fn();

function show(busy = false) {
  const router = createMemoryRouter([
    {
      path: '/',
      element: (
        <>
          <Link to="/elsewhere">Elsewhere</Link>
          <OneTimeCodes
            title="Pool"
            codes={['AAAA-1111', 'BBBB-2222']}
            busy={busy}
            onDone={onDone}
          />
        </>
      ),
    },
    { path: '/elsewhere', element: <p>Another page</p> },
  ]);
  render(<RouterProvider router={router} />);
}

const leavePage = () => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

describe('codes that are shown once', () => {
  it('stops someone leaving before the codes are saved', async () => {
    show();
    expect(leavePage()).toBe(true);
    await userEvent.click(screen.getByRole('link', { name: 'Elsewhere' }));
    expect(screen.getByText('Leave without saving the codes?')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Stay and save them' }));
    expect(screen.getByText('BBBB-2222')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('link', { name: 'Elsewhere' }));
    await userEvent.click(screen.getByRole('button', { name: 'Leave anyway' }));
    expect(await screen.findByText('Another page')).toBeInTheDocument();
  });

  it('lets them go once they say the codes are saved', async () => {
    show();
    expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled();
    await userEvent.click(screen.getByRole('checkbox', { name: 'I have saved all 2 codes' }));
    expect(leavePage()).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onDone).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole('link', { name: 'Elsewhere' }));
    expect(await screen.findByText('Another page')).toBeInTheDocument();
  });

  it('keeps the codes up while the draw is running', async () => {
    show(true);
    await userEvent.click(screen.getByRole('checkbox'));
    expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled();
  });

  it('can be closed in browsers where scrolling returns a promise', async () => {
    Element.prototype.scrollIntoView = vi.fn(() => Promise.resolve()) as never;
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    show();
    await userEvent.click(screen.getByRole('checkbox'));
    await userEvent.click(screen.getByRole('link', { name: 'Elsewhere' }));
    expect(await screen.findByText('Another page')).toBeInTheDocument();
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
    delete (Element.prototype as Partial<Element>).scrollIntoView;
  });

  it('says so when copying does not work', async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
    show();
    await user.click(screen.getByRole('button', { name: 'Copy codes and links' }));
    expect(await screen.findByText(/Copying did not work/)).toBeInTheDocument();
  });
});
