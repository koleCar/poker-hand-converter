/**
 * One player's range in the Custom solver's form: the library's 13×13 grid,
 * painted by click or drag at a weight, the class shortcuts, and the range
 * as text (`AA,AKs,AQo:0.5,…`). The look is the nodelock's Ranges step
 * (`RangesStep.tsx`), without GTO: a custom spot has no reference range.
 *
 * `tools` (From library, saved ranges) sit on the panel's first row.
 */
import { Dismissible } from "@rail/ui/notice/Dismissible";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";

import { useT } from "../../i18n";
import { canonicalRange, classSet, classWeights, CLASS_SETS, formatRange, HAND_CLASSES, paintClasses, parseRangeText, solverStyles, ToolButton } from "../door";
import editorStyles from "../nodelock/Editor.module.css";
import rangeStyles from "../nodelock/RangesStep.module.css";
import styles from "./custom.module.css";

export interface RangeEditorProps {
  /** 1,326 weights. */
  weights: readonly number[];
  /** The flop's cards (indices): their combos are dead and shown faint. */
  board: readonly number[];
  position: string;
  /** A new range; `merge`: the same drag as the last change. */
  onChange: (weights: number[], merge: boolean) => void;
  tools?: ReactNode;
}

export function RangeEditor({ weights, board, position, onChange, tools }: RangeEditorProps) {
  const r = useT().nodelock.ranges;
  const c = useT().nodelock.customSolver;
  const [weight, setWeight] = useState(100);
  const [text, setText] = useState<string | null>(null);
  const [textError, setTextError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const painting = useRef(false);

  useEffect(() => {
    const stop = () => {
      painting.current = false;
    };
    window.addEventListener("pointerup", stop);
    return () => window.removeEventListener("pointerup", stop);
  }, []);
  // Another range shown (a tab, a preset, the library, a paint): the text box follows it.
  const [textFor, setTextFor] = useState(weights);
  if (textFor !== weights) {
    setTextFor(weights);
    setText(null);
    setTextError(null);
  }

  const cells = useMemo(() => {
    const now = classWeights(weights, board);
    return HAND_CLASSES.map((cls, k) => ({ name: cls.name, k, weight: now.weight[k], live: now.live[k] }));
  }, [weights, board]);
  const combos = useMemo(() => {
    const live = canonicalRange(weights, board);
    return live.reduce((sum, w) => sum + w, 0);
  }, [weights, board]);
  const shownText = text ?? formatRange(weights, board);

  const paint = (classes: readonly number[], merge: boolean) => {
    onChange(Array.from(paintClasses(weights, classes, weight / 100, board)), merge);
  };
  const applyText = () => {
    try {
      onChange(Array.from(canonicalRange(parseRangeText(shownText), board)), false);
      setText(null);
      setTextError(null);
    } catch (error) {
      setTextError(r.textError(error instanceof Error ? error.message : String(error)));
    }
  };
  const copy = () => {
    void navigator.clipboard?.writeText(formatRange(weights, board)).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div className={styles.rangeBody}>
      <div className={styles.rangeGridSide}>
        <div className={styles.rangeHead}>
          <span className={rangeStyles.combos}>{r.combos(combos)}</span>
        </div>
        <div
          className={`${solverStyles.grid} ${editorStyles.grid} ${styles.rangeGrid}`}
          role="grid"
          aria-label={r.gridLabel(position)}
          onPointerLeave={() => (painting.current = false)}
        >
          {Array.from({ length: 13 }, (_, row) => (
            <div key={row} role="row" className={solverStyles.gridRow}>
              {cells.slice(row * 13, row * 13 + 13).map((cell) => (
                <div key={cell.name} role="gridcell" className={`${solverStyles.gridCellWrap} ${editorStyles.cellWrap}`}>
                  <button
                    type="button"
                    className={[solverStyles.cell, editorStyles.cell, cell.live ? "" : solverStyles.cellFaint].filter(Boolean).join(" ")}
                    style={{ "--w": cell.weight } as CSSProperties}
                    aria-label={`${cell.name}: ${Math.round(cell.weight * 100)}%`}
                    title={`${cell.name}: ${Math.round(cell.weight * 100)}%`}
                    disabled={!cell.live}
                    onPointerDown={(event) => {
                      event.preventDefault();
                      painting.current = true;
                      paint([cell.k], false);
                    }}
                    onPointerEnter={() => {
                      if (painting.current) paint([cell.k], true);
                    }}
                    onClick={(event) => {
                      if (event.detail === 0) paint([cell.k], false);
                    }}
                  >
                    {cell.weight > 0 ? <span className={rangeStyles.fill} aria-hidden="true" /> : null}
                    <span className={solverStyles.cellName}>{cell.name}</span>
                  </button>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>

      <div className={styles.rangePanel}>
        {tools ? <div className={styles.rangeTools}>{tools}</div> : null}
        <div className={editorStyles.slider}>
          <div className={editorStyles.sliderHead}>
            <span className={editorStyles.sliderName}>{r.weight}</span>
            <input
              className={editorStyles.number}
              type="number"
              min={0}
              max={100}
              step={1}
              value={weight}
              aria-label={r.weightLabel}
              onChange={(event) => setWeight(Math.min(100, Math.max(0, Math.round(Number(event.target.value) || 0))))}
            />
          </div>
          <span className={editorStyles.range} style={{ "--v": weight / 100, "--g": 0 } as CSSProperties}>
            <span className={`${editorStyles.rangeFill} ${rangeStyles.weightFill}`} aria-hidden="true" />
            <input type="range" min={0} max={100} step={1} value={weight} aria-label={r.weightLabel} onChange={(event) => setWeight(Number(event.target.value))} />
          </span>
        </div>
        <div className={editorStyles.chips}>
          {CLASS_SETS.map((set) => (
            <button key={set} type="button" className={editorStyles.chip} title={r.setTitle(r.sets[set])} onClick={() => paint(classSet(set), false)}>
              {r.sets[set]}
            </button>
          ))}
          <button type="button" className={editorStyles.chip} onClick={() => paint(HAND_CLASSES.map((_, k) => k), false)}>
            {c.allHands}
          </button>
          <button type="button" className={editorStyles.chip} onClick={() => onChange(new Array<number>(weights.length).fill(0), false)}>
            {c.clearRange}
          </button>
        </div>
        <textarea
          className={rangeStyles.text}
          value={shownText}
          placeholder={r.textPlaceholder}
          aria-label={r.textLabel(position)}
          spellCheck={false}
          rows={4}
          onChange={(event) => {
            setText(event.target.value);
            setTextError(null);
          }}
        />
        <div className={rangeStyles.textTools}>
          <ToolButton size="sm" disabled={text === null} onClick={applyText}>
            {r.apply}
          </ToolButton>
          <ToolButton size="sm" onClick={copy}>
            {copied ? r.copied : r.copy}
          </ToolButton>
        </div>
        {textError ? (
          <Dismissible className={editorStyles.message} role="alert">
            {textError}
          </Dismissible>
        ) : null}
      </div>
    </div>
  );
}
