"use client";
import { Button as Primitive } from "@base-ui/react/button";
import { type ComponentProps, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Icon } from "../ph/icon";

type Props = Omit<ComponentProps<"button">, "color"> & {
  variant?: "outline" | "ghost" | "primary" | "solid";
  size?: "sm" | "md" | "lg";
  href?: string;
  download?: string;
  loading?: boolean;
  target?: string;
  rel?: string;
};
export function Button({
  children,
  href,
  download,
  type = "button",
  className,
  variant,
  size,
  loading,
  disabled,
  rel,
  target,
  ...props
}: Props) {
  const style = cn(
    "kb-btn",
    variant === "ghost"
      ? "kb-ghost"
      : variant === "primary" || variant === "solid" || className?.includes("ruby-primary")
        ? "kb-primary"
        : "",
    size === "sm" && "kb-sm",
    className,
  );
  const label = (
    <>
      {loading && <Icon name="refresh" className="kb-spin" />}
      {children}
    </>
  );
  if (href)
    return (
      <a href={href} target={target} rel={rel} download={download} className={style}>
        {label}
      </a>
    );
  return (
    <Primitive
      type={type}
      className={style}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {label}
    </Primitive>
  );
}
export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn("kb-input", className)} {...props} />;
}
export function Panel({
  title,
  action,
  children,
  className,
}: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("kb-card", className)}>
      {title && (
        <div className="kb-card-header">
          <h2>{title}</h2>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}
export function Status({ children, active }: { children: ReactNode; active?: boolean }) {
  return (
    <span className={"kb-status" + (active ? " kb-live" : "")}>
      <i />
      {children}
    </span>
  );
}
