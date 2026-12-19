import { useId, type ReactNode } from 'react';

export interface SidebarCardProps {
  title: ReactNode;
  /** Buttons at the right of the title row. */
  actions?: ReactNode;
  children: ReactNode;
  /** The body's classes; the video editor's card padding by default. */
  bodyClassName?: string;
}

/**
 * A section of the kymograph editor's right sidebar, drawn as the video
 * editor's sidebar cards are (`DisplayControls`): a title row with its
 * actions, a rule, the body. Its title names it (a region) and is a heading
 * of the page, which has no other (the header is a breadcrumb).
 */
export function SidebarCard({
  title,
  actions,
  children,
  bodyClassName = 'space-y-3 p-4',
}: SidebarCardProps) {
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className="w-full shrink-0 border-b border-l border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800"
    >
      <div className="flex items-center justify-between border-b border-gray-200 p-4 dark:border-gray-700">
        <h2
          id={titleId}
          className="text-sm font-medium text-gray-900 dark:text-gray-100"
        >
          {title}
        </h2>
        {actions && <div className="flex items-center gap-1">{actions}</div>}
      </div>
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}
