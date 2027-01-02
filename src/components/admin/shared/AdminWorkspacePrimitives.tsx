import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

export type WorkspaceTone = 'neutral' | 'blue' | 'success' | 'warning' | 'danger';

const toneStyles: Record<WorkspaceTone, string> = {
  neutral: 'bg-slate-100 text-slate-600',
  blue: 'bg-[#EBF2FE] text-[#12489B]',
  success: 'bg-emerald-50 text-emerald-700',
  warning: 'bg-amber-50 text-amber-700',
  danger: 'bg-rose-50 text-rose-700',
};

export function WorkspaceHeader({ eyebrow, title, description, actions, className = '' }: {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex min-w-0 flex-wrap items-center justify-between gap-3 ${className}`}>
      <div className="min-w-0 space-y-1.5">
        {eyebrow && <p className="text-xs font-medium text-slate-500">{eyebrow}</p>}
        <h1 className="font-sans text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">{title}</h1>
        {description && <p className="max-w-2xl text-sm leading-relaxed text-slate-500">{description}</p>}
      </div>
      {actions && <div className="workspace-actions flex min-w-0 max-w-full flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function MetricTile({ label, value, hint, icon: Icon, tone = 'neutral', className = '' }: {
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  icon?: LucideIcon;
  tone?: WorkspaceTone;
  className?: string;
}) {
  return (
    <div className={`workspace-surface workspace-metric flex min-w-0 items-start justify-between gap-3 rounded-xl border border-slate-200/80 bg-white p-4 ${className}`}>
      <div className="min-w-0">
        <p className="text-xs font-medium leading-relaxed text-slate-500">{label}</p>
        <p className="mt-2 break-words text-xl font-semibold sm:text-2xl tracking-tight text-slate-900 tabular-nums">{value}</p>
        {hint && <p className="mt-1 text-xs leading-relaxed text-slate-500">{hint}</p>}
      </div>
      {Icon && <span className={`hidden size-8 shrink-0 sm:flex items-center justify-center rounded-xl ${toneStyles[tone]}`}><Icon className="size-4" aria-hidden="true" /></span>}
    </div>
  );
}

export function SectionCard({ title, description, actions, children, className = '', contentClassName = 'p-4 sm:p-5' }: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  contentClassName?: string;
}) {
  return (
    <section className={`workspace-surface min-w-0 rounded-xl border border-slate-200/80 bg-white ${className}`}>
      {(title || description || actions) && <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-4 py-4 sm:px-5">
        <div className="min-w-0 space-y-1">
          {title && <h2 className="font-sans text-sm font-semibold text-slate-900">{title}</h2>}
          {description && <p className="text-xs leading-relaxed text-slate-500">{description}</p>}
        </div>
        {actions && <div className="workspace-actions flex min-w-0 max-w-full flex-wrap items-center gap-2">{actions}</div>}
      </div>}
      <div className={contentClassName}>{children}</div>
    </section>
  );
}

export function StatusBadge({ children, tone = 'neutral', className = '' }: {
  children: ReactNode;
  tone?: WorkspaceTone;
  className?: string;
}) {
  return <span className={`workspace-badge inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold leading-4 ${toneStyles[tone]} ${className}`}>{children}</span>;
}

export function EmptyState({ title, description, icon: Icon, action, className = '' }: {
  title: ReactNode;
  description?: ReactNode;
  icon?: LucideIcon;
  action?: ReactNode;
  className?: string;
}) {
  return <div className={`flex flex-col items-center px-5 py-12 text-center ${className}`}>
    {Icon && <span className="mb-4 flex size-12 items-center justify-center rounded-2xl bg-slate-50 text-slate-400"><Icon className="size-6" aria-hidden="true" /></span>}
    <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
    {description && <p className="mt-2 max-w-sm text-sm leading-relaxed text-slate-500">{description}</p>}
    {action && <div className="workspace-actions mt-5 flex flex-wrap justify-center gap-2">{action}</div>}
  </div>;
}

export function WorkspaceColumns({ children, aside, className = '', asideClassName = '' }: {
  children: ReactNode;
  aside: ReactNode;
  className?: string;
  asideClassName?: string;
}) {
  return <div className={`grid min-w-0 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_320px] ${className}`}>
    <div className="min-w-0 space-y-5">{children}</div>
    <aside className={`min-w-0 space-y-5 ${asideClassName}`}>{aside}</aside>
  </div>;
}

export const workspaceDialogPanel = 'modal-panel flex min-h-0 w-full flex-col overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-xl';

export function WorkspaceToolbar({ children, label }: { children: ReactNode; label: string }) {
  return <div role="group" aria-label={label} className="flex min-w-0 flex-wrap items-center justify-between gap-3">{children}</div>;
}

export function WorkspaceTable({ children, label, className = '' }: {
  children: ReactNode;
  label: string;
  className?: string;
}) {
  return (
    <div role="region" aria-label={label} tabIndex={0} className="min-w-0 overflow-x-auto focus-visible:outline-offset-[-2px]">
      <table aria-label={label} className={`w-full border-collapse text-left text-sm tabular-nums ${className}`}>{children}</table>
    </div>
  );
}

export function WorkspaceLoading({ label = 'Đang tải dữ liệu' }: { label?: string }) {
  return (
    <div role="status" className="flex items-center justify-center gap-3 py-12 text-sm text-slate-600">
      <span aria-hidden="true" className="size-4 rounded-full border-2 border-slate-200 border-t-[#12489B] motion-safe:animate-spin" />
      {label}…
    </div>
  );
}
