import type { Child } from "hono/jsx";

interface EmptyStateOptions {
  title: string;
  body?: Child;
  action?: { href: string; label: string };
  heading?: "h1" | "h2";
  art?: Child;
}

export function EmptyState({
  title,
  body,
  action,
  heading = "h2",
  art,
}: EmptyStateOptions) {
  const Title = heading;
  return (
    <div class="empty-card">
      {art}
      <Title>{title}</Title>
      {body && <p>{body}</p>}
      {action && (
        <a class="btn is-primary" href={action.href}>
          {action.label}
        </a>
      )}
    </div>
  );
}

export const plusIcon = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 5v14M5 12h14" />
  </svg>
);

// Two blank people and a plus: the art for "people you have not met here".
export const circlesArt = (
  <span class="circles" aria-hidden="true">
    <span class="mono" style="--hue:230" />
    <span class="mono" style="--hue:175" />
    <span class="plus">{plusIcon}</span>
  </span>
);
