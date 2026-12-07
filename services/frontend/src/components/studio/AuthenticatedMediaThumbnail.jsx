import { useEffect, useRef, useState } from 'react';
import { API_BASE_URL, fetchAuthenticatedAssetBlobUrl } from '../../api';

export default function AuthenticatedMediaThumbnail({
  src,
  alt,
  className = 'h-14 w-20 rounded-lg object-cover',
  fallbackLabel = 'Image unavailable',
  fallback,
  lazy = false,
  style,
}) {
  const previewUrl = String(src || '').trim();
  const frameRef = useRef(null);
  const [visible, setVisible] = useState(!lazy);
  useEffect(() => {
    if (!lazy || visible) return undefined;
    if (typeof IntersectionObserver !== 'function') {
      setVisible(true);
      return undefined;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setVisible(true);
    }, { rootMargin: '120px' });
    observer.observe(frameRef.current);
    return () => observer.disconnect();
  }, [lazy, visible]);
  const [blobUrl, setBlobUrl] = useState('');
  const [failed, setFailed] = useState(!previewUrl);

  useEffect(() => {
    let cancelled = false;
    let objectUrl = '';
    setBlobUrl('');
    setFailed(!previewUrl);
    if (!visible || !previewUrl) return () => {};
    if (/^(blob:|data:)/i.test(previewUrl)) {
      setBlobUrl(previewUrl);
      setFailed(false);
      return () => {};
    }
    const apiOrigin = new URL(API_BASE_URL, window.location.origin).origin;
    let source;
    try {
      source = new URL(previewUrl, apiOrigin);
    } catch {
      return () => {};
    }
    if (!['http:', 'https:'].includes(source.protocol)) return () => {};
    if (source.origin !== apiOrigin) {
      setBlobUrl(source.href);
      return () => {};
    }
    fetchAuthenticatedAssetBlobUrl(source.href)
      .then((url) => {
        if (cancelled) {
          if (url) URL.revokeObjectURL(url);
          return;
        }
        objectUrl = url;
        setBlobUrl(url);
        setFailed(!url);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [previewUrl, visible]);

  const content = failed || !blobUrl ? (
    fallback ?? (
      <div className="flex h-14 w-20 items-center justify-center rounded-lg border border-dashed border-[color:var(--border-subtle)] bg-[color:var(--surface-container-high)] px-2 text-center text-[0.65rem] leading-tight text-[var(--text-muted)]">
        {fallbackLabel}
      </div>
    )
  ) : (
    <img
      src={blobUrl}
      alt={alt}
      className={className}
      style={style}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
  return lazy ? <div className="absolute inset-0" ref={frameRef}>{content}</div> : content;
}
