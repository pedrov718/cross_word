import React from "react";

interface OnScreenKeyboardProps {
  onLetter: (ch: string) => void;
  onBackspace: () => void;
  onToggleBlock?: () => void;
  className?: string;
}

const KEY_ROWS = ["QWERTYUIOP", "ASDFGHJKL", "ZXCVBNM"] as const;

export const OnScreenKeyboard: React.FC<OnScreenKeyboardProps> = ({
  onLetter,
  onBackspace,
  onToggleBlock,
  className = "",
}) => {
  return (
    <div className={`kb${className ? ` ${className}` : ""}`} role="group" aria-label="On-screen keyboard">
      {KEY_ROWS.map((letters, rowIdx) => (
        <div className="row" key={letters}>
          {rowIdx === 2 && onToggleBlock && (
            <button
              type="button"
              className="wide util"
              aria-label="Toggle black square"
              title="Toggle black square (#)"
              onMouseDown={(e) => e.preventDefault()}
              onClick={onToggleBlock}
            >
              #
            </button>
          )}
          {letters.split("").map((ch) => (
            <button
              key={ch}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onLetter(ch)}
            >
              {ch}
            </button>
          ))}
          {rowIdx === 2 && (
            <button
              type="button"
              className="wide"
              aria-label="Backspace"
              onMouseDown={(e) => e.preventDefault()}
              onClick={onBackspace}
            >
              &#9003;
            </button>
          )}
        </div>
      ))}
    </div>
  );
};
