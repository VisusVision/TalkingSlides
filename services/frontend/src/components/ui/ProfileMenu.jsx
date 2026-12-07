import { useEffect, useId, useState } from 'react';
import { CircleHelp, LogIn, LogOut, Settings, UserRound } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { fetchAuthenticatedMediaBlobUrl } from '../../api';
import { isStaffOrAdmin, normalizeUserRole } from '../../lib/auth';
import { displayNameFromUser, initialsFromUser, profilePhotoFromUser } from '../../utils/profileIdentity';
import { useI18n } from '../../i18n/I18nProvider';
import useHeaderDisclosure from './useHeaderDisclosure';

function userRoleLabel(user, t) {
  const role = normalizeUserRole(user);
  if (user?.is_superuser || role === 'admin') return t('auth.admin');
  if (isStaffOrAdmin(user)) return t('auth.staff');
  if (role === 'teacher') return t('ux5.teacher');
  if (role === 'publisher') return t('auth.publisher');
  if (role === 'student') return t('auth.student');
  return '';
}

const itemClass = 'focus-ring motion-interactive flex min-h-11 w-full items-center gap-2.5 rounded-control px-3 py-2 text-start text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--hover-accent-soft)] hover:text-[var(--text-primary)]';

export default function ProfileMenu({ user, authLoading, onLoginRequest, onLogout }) {
  const { t } = useI18n();
  const location = useLocation();
  const { open, setOpen, scopeRef, triggerRef, dismiss, onKeyDown, onBlur } = useHeaderDisclosure();
  const [uploadedAvatar, setUploadedAvatar] = useState(null);
  const [failedAvatarSrc, setFailedAvatarSrc] = useState('');
  const panelId = useId();
  const uploadedAvatarPath =
    String(user?.profile?.avatar_image_processed || '').trim() ||
    String(user?.profile?.avatar_image_original || '').trim();

  useEffect(() => {
    setOpen(false);
  }, [location.pathname, user?.id, setOpen]);

  useEffect(() => {
    if (!uploadedAvatarPath) return undefined;
    let active = true;
    let objectUrl;

    fetchAuthenticatedMediaBlobUrl(uploadedAvatarPath)
      .then((blobUrl) => {
        objectUrl = blobUrl;
        if (active) setUploadedAvatar({ path: uploadedAvatarPath, url: blobUrl });
        else URL.revokeObjectURL(blobUrl);
      })
      .catch(() => {});

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [uploadedAvatarPath]);

  const avatarSrc = user && profilePhotoFromUser(user, uploadedAvatar?.path === uploadedAvatarPath ? uploadedAvatar.url : '');
  const displayName = user ? displayNameFromUser(user) : '';
  const roleLabel = user && userRoleLabel(user, t);

  return (
    <div className="relative min-w-0" ref={scopeRef} onKeyDown={onKeyDown} onBlur={onBlur}>
      <button
        ref={triggerRef}
        type="button"
        disabled={authLoading}
        onClick={() => setOpen(value => !value)}
        className="focus-ring motion-interactive flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-control px-1.5 hover:bg-[var(--hover-surface)] disabled:opacity-60"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
      >
        <span className="grid size-8 shrink-0 place-items-center overflow-hidden rounded-full bg-[var(--hover-accent-soft)] text-xs font-bold text-[var(--accent-primary)]">
          {avatarSrc && avatarSrc !== failedAvatarSrc
            ? <img src={avatarSrc} alt="" className="size-full object-cover" onError={() => setFailedAvatarSrc(avatarSrc)} />
            : user ? initialsFromUser(user) : <UserRound size={17} aria-hidden="true" />}
        </span>
        {user && (
          <span className="sr-only min-w-0 max-w-[9rem] flex-col text-start sm:not-sr-only sm:flex">
            <bdi className="truncate text-sm font-bold text-[var(--text-primary)]">{displayName}</bdi>
            <span className="truncate text-xs text-[var(--text-secondary)]">{roleLabel}</span>
          </span>
        )}
        <span className="sr-only">{t('auth.accountMenu')}</span>
      </button>

      {open && (
        <div
          id={panelId}
          className="motion-popover-in absolute end-0 top-full z-[70] mt-3 w-52 max-w-[calc(100vw-1rem)] rounded-card border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-2 shadow-token-md"
        >
          {user?.id && (
            <Link to={`/channel/${user.id}`} className={itemClass} onClick={() => dismiss(true)}>
              <UserRound size={16} aria-hidden="true" />
              {t('auth.yourChannel')}
            </Link>
          )}
          {user && (
            <Link to="/avatar" className={itemClass} onClick={() => dismiss(true)}>
              <UserRound size={16} aria-hidden="true" />
              {t('navigation.avatar')}
            </Link>
          )}
          <Link to="/settings" className={itemClass} onClick={() => dismiss(true)}>
            <Settings size={16} aria-hidden="true" />
            {t('common.settings')}
          </Link>
          <Link to="/help" className={itemClass} onClick={() => dismiss(true)}>
            <CircleHelp size={16} aria-hidden="true" />
            {t('common.help')}
          </Link>
          <div className="mt-1 border-t border-[var(--border-subtle)] pt-1">
            <button
              type="button"
              className={itemClass}
              onClick={() => {
                dismiss(true);
                if (user) void onLogout();
                else onLoginRequest();
              }}
            >
              {user ? <LogOut size={16} aria-hidden="true" /> : <LogIn size={16} aria-hidden="true" />}
              {t(user ? 'auth.signOut' : 'auth.signIn')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
