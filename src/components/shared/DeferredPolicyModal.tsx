import { lazy, Suspense } from 'react';
import type { PolicyTabKey } from './PolicyModal';

const PolicyModal = lazy(() =>
  import('./PolicyModal').then(({ PolicyModal }) => ({ default: PolicyModal }))
);

export function DeferredPolicyModal({ initialTab, onClose }: {
  initialTab: PolicyTabKey | null;
  onClose: () => void;
}) {
  if (!initialTab) return null;

  return (
    <Suspense fallback={<p role="status" className="fixed bottom-5 left-1/2 z-[150] -translate-x-1/2 rounded-lg bg-slate-900 px-4 py-2 text-sm text-white">Đang mở chính sách…</p>}>
      <PolicyModal initialTab={initialTab} onClose={onClose} />
    </Suspense>
  );
}
