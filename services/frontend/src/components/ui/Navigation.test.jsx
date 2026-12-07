import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import TopNavigation from './TopNavigation';

const publisherUser = { id: 7, profile: { role: 'publisher' } };
let host;
let root;

async function render(user, route = '/library') {
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[route]}>
        <TopNavigation user={user} />
      </MemoryRouter>,
    );
  });
}

describe('top navigation', () => {
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it('moves the icon-only selection when the route changes', async () => {
    await render(publisherUser);

    const libraryLink = host.querySelector('a[href="/library"]');
    const browseLink = host.querySelector('a[href="/browse"]');
    expect(libraryLink).toHaveAttribute('aria-current', 'page');

    await act(async () => browseLink.click());

    expect(host.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
    expect(browseLink).toHaveAttribute('aria-current', 'page');
    expect(browseLink.querySelector('svg')).toHaveClass('group-aria-[current=page]:text-[var(--accent-primary)]');
    expect(libraryLink).not.toHaveAttribute('aria-current');
  });

  it.each([
    [null, ['/','/browse','/watch']],
    [{ id: 4, profile: { role: 'student' } }, ['/','/browse','/library','/watch']],
    [publisherUser, ['/','/browse','/studio','/library','/watch','/analytics']],
    [{ id: 2, is_staff: true }, ['/','/browse','/studio','/library','/watch','/analytics','/moderation']],
  ])('exposes only the allowed destinations for %j', async (user, expected) => {
    await render(user);
    expect([...host.querySelectorAll('nav a')].map(link => link.getAttribute('href'))).toEqual(expected);
  });
});

