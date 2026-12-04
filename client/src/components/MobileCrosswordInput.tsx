import { forwardRef, useImperativeHandle, useRef } from "react";

const SENTINEL = " ";

export interface MobileCrosswordInputHandle {
  focus: () => void;
  blur: () => void;
  reset: () => void;
  contains: (node: EventTarget | null) => boolean;
  isFocused: () => boolean;
}

interface MobileCrosswordInputProps {
  onLetter: (ch: string) => void;
  onBackspace: () => void;
  onArrow?: (dr: number, dc: number) => void;
  onFlipDir?: () => void;
  onNextClue?: (delta: number) => void;
  onSpecialChar?: (ch: string) => void;
  onEscape?: () => void;
  ariaLabel?: string;
}

export function shouldUseNativeTouchInput(lastPointerType: string | null): boolean {
  if (lastPointerType === "touch" || lastPointerType === "pen") return true;
  if (lastPointerType === "mouse") {
    return typeof window !== "undefined" && Boolean(window.matchMedia?.("(pointer: coarse)")?.matches);
  }
  return typeof window !== "undefined" && Boolean(window.matchMedia?.("(pointer: coarse)")?.matches);
}

export const MobileCrosswordInput = forwardRef<MobileCrosswordInputHandle, MobileCrosswordInputProps>(
  function MobileCrosswordInput(
    {
      onLetter,
      onBackspace,
      onArrow,
      onFlipDir,
      onNextClue,
      onSpecialChar,
      onEscape,
      ariaLabel = "Crossword letter input",
    },
    ref
  ) {
    const inputRef = useRef<HTMLInputElement | null>(null);
    const prevValRef = useRef(SENTINEL);
    const isComposingRef = useRef(false);

    const resetBuffer = (moveCursor = false) => {
      const el = inputRef.current;
      isComposingRef.current = false;
      prevValRef.current = SENTINEL;
      if (!el) return;
      el.value = SENTINEL;
      if (moveCursor && document.activeElement === el) {
        try {
          el.setSelectionRange(SENTINEL.length, SENTINEL.length);
        } catch {
          // Ignore selection errors
        }
      }
    };

    useImperativeHandle(ref, () => ({
      focus: () => {
        const el = inputRef.current;
        if (!el) return;
        resetBuffer(false);
        el.focus({ preventScroll: true });
        try {
          el.setSelectionRange(SENTINEL.length, SENTINEL.length);
        } catch {
          // Ignore selection errors
        }
      },
      blur: () => {
        inputRef.current?.blur();
      },
      reset: () => resetBuffer(true),
      contains: (node: EventTarget | null) =>
        Boolean(inputRef.current && node instanceof Node && inputRef.current === node),
      isFocused: () => Boolean(inputRef.current && document.activeElement === inputRef.current),
    }));

    const processValue = (next: string, composing: boolean) => {
      const prev = prevValRef.current;

      if (next.length < prev.length) {
        onBackspace();
      } else if (next.length > prev.length) {
        let added = "";
        if (next.startsWith(prev)) {
          added = next.slice(prev.length);
        } else if (prev === SENTINEL && next.endsWith(SENTINEL)) {
          added = next.slice(0, next.length - SENTINEL.length);
        } else {
          added = next.replace(/ /g, "");
        }
        for (const ch of added) {
          if (/[a-zA-Z]/.test(ch)) {
            onLetter(ch.toUpperCase());
          } else if (onSpecialChar && (ch === "." || ch === "#")) {
            onSpecialChar(ch);
          }
        }
      } else if (next !== prev) {
        const cleaned = next.replace(/ /g, "");
        for (const ch of cleaned) {
          if (/[a-zA-Z]/.test(ch)) {
            onLetter(ch.toUpperCase());
          } else if (onSpecialChar && (ch === "." || ch === "#")) {
            onSpecialChar(ch);
          }
        }
      }

      if (composing) {
        prevValRef.current = next;
      } else {
        resetBuffer(true);
      }
    };

    return (
      <input
        ref={inputRef}
        type="text"
        className="mobile-kbd-proxy"
        tabIndex={-1}
        aria-label={ariaLabel}
        defaultValue={SENTINEL}
        inputMode="text"
        enterKeyHint="next"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="characters"
        spellCheck={false}
        onFocus={() => {
          if (!isComposingRef.current) {
            resetBuffer(true);
          }
        }}
        onCompositionStart={() => {
          isComposingRef.current = true;
        }}
        onCompositionEnd={(e) => {
          isComposingRef.current = false;
          processValue(e.currentTarget.value, false);
        }}
        onChange={(e) => {
          processValue(e.currentTarget.value, isComposingRef.current);
        }}
        onKeyDown={(e) => {
          if (e.ctrlKey || e.metaKey || e.altKey) return;
          switch (e.key) {
            case "ArrowLeft":
              e.preventDefault();
              onArrow?.(0, -1);
              break;
            case "ArrowRight":
              e.preventDefault();
              onArrow?.(0, 1);
              break;
            case "ArrowUp":
              e.preventDefault();
              onArrow?.(-1, 0);
              break;
            case "ArrowDown":
              e.preventDefault();
              onArrow?.(1, 0);
              break;
            case " ":
              e.preventDefault();
              onFlipDir?.();
              break;
            case "Tab":
            case "Enter":
              e.preventDefault();
              onNextClue?.(e.shiftKey ? -1 : 1);
              break;
            case "Escape":
              e.preventDefault();
              onEscape?.();
              inputRef.current?.blur();
              break;
          }
        }}
      />
    );
  }
);
