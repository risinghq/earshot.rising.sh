import type { Child } from "hono/jsx";

export type ButtonVariant =
  | "default"
  | "primary"
  | "outline"
  | "quiet"
  | "danger"
  | "danger-soft"
  | "ink";

export type ButtonSize = "sm" | "md" | "lg" | "xl";

interface ButtonLook {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

function buttonClass({ variant = "default", size = "md" }: ButtonLook) {
  const classes = ["btn"];
  if (variant !== "default") classes.push(`is-${variant}`);
  if (size !== "md") classes.push(`is-${size}`);
  return classes.join(" ");
}

interface ButtonLinkOptions extends ButtonLook {
  href: string;
  id?: string;
  children: Child;
}

export function ButtonLink({ href, id, children, ...look }: ButtonLinkOptions) {
  return (
    <a class={buttonClass(look)} href={href} id={id}>
      {children}
    </a>
  );
}

interface ButtonOptions extends ButtonLook {
  type?: "submit" | "button";
  id?: string;
  children: Child;
}

export function Button({
  type = "submit",
  id,
  children,
  ...look
}: ButtonOptions) {
  return (
    <button class={buttonClass(look)} type={type} id={id}>
      {children}
    </button>
  );
}
