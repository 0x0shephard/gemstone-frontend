import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { RouteErrorScreen } from './ErrorScreen';

vi.mock('@/lib/telemetry', () => ({ captureError: vi.fn() }));

function renderFailing(message: string) {
  const Broken = () => {
    throw new TypeError(message);
  };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  render(
    <RouterProvider
      router={createMemoryRouter([
        { errorElement: <RouteErrorScreen />, children: [{ path: '/', element: <Broken /> }] },
      ])}
    />,
  );
}

describe('the page shown when a page fails', () => {
  it('says the site was updated instead of printing the browser error', async () => {
    renderFailing("'text/html' is not a valid JavaScript MIME type.");
    expect(await screen.findByText('A new version is ready')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
    expect(screen.queryByText(/MIME type/)).not.toBeInTheDocument();
  });

  it('gives a plain message for any other error', async () => {
    renderFailing('x is not a function');
    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
    expect(screen.queryByText(/not a function/)).not.toBeInTheDocument();
  });
});
