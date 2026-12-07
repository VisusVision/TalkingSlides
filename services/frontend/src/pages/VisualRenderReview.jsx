import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { loadStaffVisualReview } from '../api';
import Button from '../components/ui/Button';

export default function VisualRenderReview() {
  const { projectId, reviewId } = useParams();
  const [item, setItem] = useState(null);
  const [error, setError] = useState('');
  const [checked, setChecked] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const blobs = [];
    setItem(null);
    setError('');
    setChecked(false);
    setReason('');
    const load = (suffix) => loadStaffVisualReview(projectId, reviewId, suffix, { signal: controller.signal });
    async function media(suffix) {
      const blob = URL.createObjectURL(await (await load(suffix)).blob());
      if (controller.signal.aborted) URL.revokeObjectURL(blob);
      else blobs.push(blob);
      return blob;
    }
    async function loadEvidence() {
      const review = await (await load('')).json();
      // Each evidence request records an independent read on the review row.
      const source = await media('source/');
      const evidence = await (await load('evidence/')).json();
      const images = [];
      for (const scene of review.manifest.scenes) {
        images.push(await media(`assets/${scene.order}/`));
      }
      if (!controller.signal.aborted) setItem({ review, source, evidence, images });
    }
    loadEvidence().catch((err) => {
      if (!controller.signal.aborted) setError(err.message);
    });
    return () => {
      controller.abort();
      blobs.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [projectId, reviewId]);

  async function decide(decision) {
    setBusy(true);
    setError('');
    try {
      const response = await loadStaffVisualReview(projectId, reviewId, '', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, reason, reviewed_all_assets: checked }),
      });
      const review = await response.json();
      setItem((current) => ({ ...current, review }));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-6xl space-y-5 p-4 sm:p-8">
      <h1 className="title-xl">Visual render review</h1>
      {error && <p role="alert">{error}</p>}
      {!item && !error && <p role="status">Loading review evidence…</p>}
      {item && (
        <>
          <p role="status">Project {projectId} · Revision {item.review.manifest.draft_revision} · Review {reviewId} · {item.review.status}</p>
          <p>{item.evidence.validation}</p>
          <a className="underline" href={item.source} download={item.review.manifest.source.name}>Download the exact source PowerPoint</a>
          <div className="grid gap-4 md:grid-cols-2">
            {item.review.manifest.scenes.map((scene, i) => (
              <figure key={scene.key} className="space-y-2 rounded-card border p-3">
                <img className="w-full" src={item.images[i]} alt={`Exact render input for slide ${i + 1}`} />
                <figcaption>Slide {i + 1} · {scene.designer_candidate_id ? 'Designer' : 'Original'}</figcaption>
                <details>
                  <summary>Source note, saved narration and image digest</summary>
                  <p>{item.evidence.slides[i].speaker_note}</p>
                  <p>{item.evidence.slides[i].narration}</p>
                  <p className="break-all font-mono text-xs">{scene.asset.sha256}</p>
                </details>
              </figure>
            ))}
          </div>
          {item.review.status === 'open' && (
            <form className="space-y-3 rounded-card border p-4" onSubmit={(event) => {
              event.preventDefault();
              decide(event.nativeEvent.submitter.value);
            }}>
              <label className="flex gap-2"><input type="checkbox" checked={checked} onChange={(event) => setChecked(event.target.checked)} /> I inspected the source, all final images and the saved narration for this revision.</label>
              <label className="block">Reason<textarea className="mt-1 block w-full rounded border p-2" required maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
              <div className="flex gap-2">
                <Button type="submit" value="approve" disabled={busy || !checked || !reason.trim()}>Approve visual render</Button>
                <Button type="submit" value="reject" disabled={busy || !reason.trim()}>Reject</Button>
              </div>
            </form>
          )}
        </>
      )}
    </main>
  );
}
