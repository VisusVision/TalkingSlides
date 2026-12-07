import Header from './Header';
import { useI18n } from '../../i18n/I18nProvider';

export default function AppShell({
  searchQuery,
  onSearchQueryChange,
  user,
  authLoading,
  onLoginRequest,
  onLogout,
  children,
}) {
  const { direction, t } = useI18n();

  return (
    <div className="relative min-h-screen bg-[var(--bg)]" dir={direction}>
      <a
        href="#main-content"
        className="focus-ring sr-only focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-[80] focus:rounded-control focus:bg-[var(--surface)] focus:px-4 focus:py-2 focus:text-[var(--text-primary)]"
      >
        {t('navigation.skipToContent')}
      </a>

      <Header
        searchQuery={searchQuery}
        onSearchQueryChange={onSearchQueryChange}
        user={user}
        authLoading={authLoading}
        onLoginRequest={onLoginRequest}
        onLogout={onLogout}
      />
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full min-w-0 max-w-[1720px] scroll-mt-24 px-3 pb-10 pt-3 sm:px-5 md:pb-12 lg:px-7"
      >
        {children}
      </main>
    </div>
  );
}
