import { useEffect, useId } from 'react';
import { BarChart3, BookOpenText, Compass, Home, Menu, PencilRuler, PlaySquare, ShieldCheck } from 'lucide-react';
import { NavLink, useLocation } from 'react-router-dom';
import { canAccessAnalytics, canAccessModeration, canAccessStudio, isSignedIn } from '../../lib/auth';
import { requestRouteReset, routeIdForPath } from '../../utils/routeSession';
import { useI18n } from '../../i18n/I18nProvider';
import useHeaderDisclosure from './useHeaderDisclosure';

const ROUTES = [
  { to: '/', label: 'navigation.home', Icon: Home, end: true },
  { to: '/browse', label: 'ux5.navBrowse', Icon: Compass },
  { to: '/studio', label: 'navigation.studio', Icon: PencilRuler, allowed: canAccessStudio },
  { to: '/library', label: 'navigation.library', Icon: BookOpenText, allowed: isSignedIn },
  { to: '/watch', label: 'ux5.navWatch', Icon: PlaySquare },
  { to: '/analytics', label: 'navigation.analytics', Icon: BarChart3, allowed: canAccessAnalytics },
  { to: '/moderation', label: 'navigation.moderation', Icon: ShieldCheck, allowed: canAccessModeration },
];

export default function TopNavigation({ user }) {
  const { t } = useI18n();
  const location = useLocation();
  const { open, setOpen, scopeRef, triggerRef, dismiss, onKeyDown, onBlur } = useHeaderDisclosure();
  const panelId = useId();

  useEffect(() => {
    setOpen(false);
  }, [location.pathname, location.search, setOpen]);

  return (
    <nav aria-label={t('ux5.primaryNav')} ref={scopeRef} onKeyDown={onKeyDown} onBlur={onBlur} className="min-w-0 min-[1184px]:px-2">
      <button
        ref={triggerRef}
        type="button"
        aria-label={t('ux5.openNav')}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(value => !value)}
        className="header-icon min-[1184px]:hidden"
      >
        <Menu size={19} aria-hidden="true" />
      </button>
      <div
        id={panelId}
        className={`${open ? 'grid motion-popover-in' : 'hidden'} absolute inset-x-2 top-full z-50 mt-2 max-h-[65dvh] grid-cols-2 gap-1 overflow-auto rounded-card border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-2 shadow-token-md min-[544px]:grid-cols-4 min-[1184px]:static min-[1184px]:m-0 min-[1184px]:flex min-[1184px]:max-h-none min-[1184px]:flex-wrap min-[1184px]:items-center min-[1184px]:justify-center min-[1184px]:gap-x-1 min-[1184px]:overflow-visible min-[1184px]:border-0 min-[1184px]:bg-transparent min-[1184px]:p-0 min-[1184px]:shadow-none min-[1184px]:animate-none`}
      >
        {ROUTES.filter(({ allowed }) => !allowed || allowed(user)).map(({ to, Icon, label, end }) => {
          const routeId = routeIdForPath(to);
          return (
            <NavLink
              key={to}
              to={to}
              end={end}
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                if (routeId && routeId === routeIdForPath(location.pathname)) requestRouteReset(routeId, user);
                dismiss(open);
              }}
              className="group focus-ring motion-interactive flex min-h-11 min-w-0 items-center gap-1.5 rounded-control px-2 text-sm font-semibold text-[var(--text-secondary)] hover:bg-[var(--hover-surface)] hover:text-[var(--text-primary)]"
            >
              <Icon size={17} aria-hidden="true" className="shrink-0 group-aria-[current=page]:text-[var(--accent-primary)]" />
              <span className="[overflow-wrap:anywhere]">{t(label)}</span>
            </NavLink>
          );
        })}
      </div>
    </nav>
  );
}
