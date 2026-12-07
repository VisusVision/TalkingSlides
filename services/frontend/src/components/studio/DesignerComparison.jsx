import { useEffect, useState } from 'react';
import { designerSelectionPath, fetchAuthenticatedAssetBlobUrl, getDesignerSelection, saveDesignerSelection } from '../../api';

export default function DesignerComparison({ projectId, pageId, revision, onSaved }) {
  const [selection, setSelection] = useState(null);
  const [images, setImages] = useState({});
  const [staged, setStaged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const urls = [];
    setStaged(false);
    setImages({});
    getDesignerSelection(projectId, pageId, controller.signal).then(async (payload) => {
      if (controller.signal.aborted) return;
      setSelection(payload);
      if (!payload?.candidate) return;
      const path = `/api/v1${designerSelectionPath(projectId, pageId)}`;
      const pairs = await Promise.all(['original', 'candidate'].map(async (image) => {
        const url = await fetchAuthenticatedAssetBlobUrl(`${path}${image}/`);
        if (controller.signal.aborted) URL.revokeObjectURL(url);
        else urls.push(url);
        return [image, url];
      }));
      if (!controller.signal.aborted) setImages(Object.fromEntries(pairs));
    }).catch((err) => {
      if (!controller.signal.aborted) setError(err.message);
    });
    return () => {
      controller.abort();
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [projectId, pageId, revision]);

  async function save(candidateId) {
    setBusy(true);
    setError('');
    try {
      const payload = await saveDesignerSelection(projectId, pageId, candidateId, selection.draft_revision);
      setSelection((previous) => ({ ...previous, saved: payload.saved, draft_revision: payload.draft_revision, error: '' }));
      setStaged(false);
      onSaved(payload.draft_revision);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (!selection) return error ? <p role="alert">{error}</p> : null;
  return (
    <section className="space-y-3 rounded-lg border border-[var(--border-subtle)] p-3" aria-label="Designer comparison">
      <h3 className="title-lg">AI Designer</h3>
      <p role="status">{selection.saved ? 'Saved appearance: Designer' : 'Saved appearance: Original'}{staged && ' · Designer staged'}</p>
      {selection.error && <p role="alert">The saved Designer image is unavailable. Restore Original to continue.</p>}
      {error && <p role="alert">{error}</p>}
      {images.candidate && (
        <div className="grid gap-2 sm:grid-cols-2">
          <figure><img className="w-full rounded" src={images.original} alt="Original slide" /><figcaption>Original</figcaption></figure>
          <figure><img className="w-full rounded" src={images.candidate} alt="Designer chart" /><figcaption>Designer</figcaption></figure>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {images.candidate && !selection.saved && (
          <>
            <button type="button" className="rounded border px-3 py-2" disabled={busy || staged} onClick={() => setStaged(true)}>Stage Designer</button>
            <button type="button" className="rounded border px-3 py-2" disabled={!staged || busy} onClick={() => save(selection.candidate.id)}>Save Designer selection</button>
          </>
        )}
        {selection.saved && <button type="button" className="rounded border px-3 py-2" disabled={busy} onClick={() => save(null)}>Restore Original</button>}
      </div>
    </section>
  );
}
