"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";

export interface StudioSelectOption {
  value: string;
  label: string;
  meta?: string;
}

export function useDismissPopover(
  open: boolean,
  onClose: () => void
): React.RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;

    function handlePointerDown(ev: MouseEvent | TouchEvent) {
      const el = ref.current;
      if (el && !el.contains(ev.target as Node)) {
        onClose();
      }
    }

    function handleKeyDown(ev: KeyboardEvent) {
      if (ev.key === "Escape") {
        ev.stopPropagation();
        onClose();
      }
    }

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown, { passive: true });
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onClose]);

  return ref;
}

export function StudioSelect({
  id,
  value,
  options,
  onChange,
  ariaLabel,
  compact = false,
  align = "left",
  leadingIcon,
  className = "",
}: {
  id?: string;
  value: string;
  options: StudioSelectOption[];
  onChange: (nextValue: string) => void;
  ariaLabel?: string;
  compact?: boolean;
  align?: "left" | "right";
  leadingIcon?: React.ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const listboxId = useId();
  const rootRef = useDismissPopover(open, () => setOpen(false));

  const current = options.find((opt) => opt.value === value) ?? options[0];

  function handleTriggerKeyDown(ev: React.KeyboardEvent<HTMLButtonElement>) {
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      const idx = Math.max(0, options.findIndex((o) => o.value === value));
      const nextIdx =
        ev.key === "ArrowDown"
          ? (idx + 1) % options.length
          : (idx - 1 + options.length) % options.length;
      if (options[nextIdx]) onChange(options[nextIdx].value);
    }
  }

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        id={id}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={handleTriggerKeyDown}
        className={`studio-field flex w-full items-center justify-between gap-2 text-left font-medium ${
          compact ? "px-2.5 py-1.5 text-xs" : "px-3 py-2 text-[0.8rem]"
        } ${open ? "border-[var(--green)] ring-2 ring-[var(--green)]/12" : ""}`}
      >
        <span className="flex min-w-0 items-center gap-1.5 truncate">
          {leadingIcon && <span className="shrink-0 text-[var(--muted)]">{leadingIcon}</span>}
          <span className="truncate">{current?.label ?? value}</span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          {current?.meta && (
            <span className="rounded bg-[var(--mint)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--green)]">
              {current.meta}
            </span>
          )}
          <ChevronDown
            size={compact ? 13 : 15}
            className={`shrink-0 text-[var(--muted)] transition-transform duration-150 ${
              open ? "rotate-180 text-[var(--green)]" : ""
            }`}
          />
        </span>
      </button>

      {open && (
        <ul
          id={listboxId}
          role="listbox"
          aria-label={ariaLabel}
          className={`studio-popover studio-scroll absolute top-full z-50 mt-1.5 max-h-64 overflow-y-auto p-1 ${
            align === "right" ? "right-0 min-w-36" : "left-0 right-0 min-w-44"
          }`}
        >
          {options.map((opt) => {
            const selected = opt.value === value;
            return (
              <li key={opt.value} role="option" aria-selected={selected}>
                <button
                  type="button"
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors ${
                    selected
                      ? "bg-[var(--mint)] font-semibold text-[var(--green)]"
                      : "font-medium text-[var(--ink)] hover:bg-[#eff2ea]"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2 truncate">
                    <span className="grid size-3.5 shrink-0 place-items-center">
                      {selected && <Check size={13} className="text-[var(--green)]" />}
                    </span>
                    <span className="truncate">{opt.label}</span>
                  </span>
                  {opt.meta && (
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] tabular-nums ${
                        selected
                          ? "bg-white/80 font-semibold text-[var(--green)]"
                          : "bg-black/[0.04] text-[var(--muted)]"
                      }`}
                    >
                      {opt.meta}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
