import { useEffect, useState } from 'react';
import { fetchAuthenticatedAssetBlobUrl } from '../../api';

export function useAvatarPreviewUrl(userId, payload) {
  const profile = payload?.profile;
  const storedPath = profile?.avatar_last_preview_path || profile?.avatar_preview_video;
  const previewJob = profile?.avatar_last_preview_job_id;
  const previewStale = profile?.avatar_preview_stale;
  const [url, setUrl] = useState('');

  useEffect(() => {
    setUrl('');
    if (!userId || !storedPath || previewStale) return undefined;

    let active = true;
    let objectUrl = '';
    fetchAuthenticatedAssetBlobUrl(`/api/v1/users/${userId}/avatar/preview/media/`)
      .then((result) => {
        if (active) {
          objectUrl = result;
          setUrl(result);
        } else {
          URL.revokeObjectURL(result);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [userId, storedPath, previewJob, previewStale]);

  return url;
}
