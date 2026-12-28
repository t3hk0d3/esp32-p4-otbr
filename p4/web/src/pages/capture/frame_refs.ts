// Turns the analyzer's frame numbers into those of the capture, in fields and in texts.

import type { FrameDetail, FrameField } from './analyzer_types';
import type { FrameWindow } from './frame_window';

/** `onPage`: whether the frame it refers to can be shown. */
export type FieldView = Omit<FrameField, 'reference' | 'children'> & {
  reference: { number: number; onPage: boolean } | null;
  children: FieldView[];
};
/** One decoded frame with the numbers of the capture everywhere. */
export type FrameView = { number: number; views: FrameDetail['views']; fields: FieldView[] };

// "(reply in 8)", "[Reassembled in #14]", "in frame 7", "in frame: 4", "Frame Number: 8", "Frame 8: Packet", and
// lists of pieces: "#13(96), #14(72)". "#1: Uri-Path" is no frame.
const REFERENCES =
  /((?:\b(?:reply|request|[Rr]eassembled) in #?)|\bin frame:? |^Frame Number: |^Frame (?=\d+:))(\d+)\b|#(\d+)(?=\(\d+\))/g;

/** Replaces the numbers of other frames in a text that does not mark them. */
export function translateText(text: string, toCapture: (n: number) => number): string {
  return text.replace(REFERENCES, (_, before: string | undefined, named: string, listed: string) =>
    before === undefined ? `#${toCapture(Number(listed))}` : before + toCapture(Number(named)),
  );
}

/** Times that count from the first frame of the analyzer's file, or from the frame before in it. */
const TIMES_IN_FILE = /^Time (since reference or first frame|delta from previous)/;

/** Filters with a number that counts within the analyzer's file: they mean other frames once some have left. */
const COUNTS_IN_FILE = /^frame\.(number|time_relative|time_delta\w*) /;

export function frameView(detail: FrameDetail, window: FrameWindow): FrameView {
  const toCapture = (n: number) => window.captureNumber(n);

  const toView = (field: FrameField): FieldView => {
    const { label, start, length, view, reference } = field;
    const children = field.children
      .filter((child) => window.gone === 0 || !TIMES_IN_FILE.test(child.label))
      .map(toView);
    if (reference === null)
      return {
        label: translateText(label, toCapture),
        start,
        length,
        view,
        reference: null,
        filter: COUNTS_IN_FILE.test(field.filter) ? '' : field.filter,
        children,
      };
    const number = toCapture(reference);
    return {
      label: label.replace(new RegExp(`\\b${reference}\\b`), String(number)),
      start,
      length,
      view,
      reference: { number, onPage: window.analyzerNumber(number) !== null },
      filter: '',
      children,
    };
  };

  return {
    number: toCapture(detail.number),
    views: detail.views,
    fields: detail.fields.map(toView),
  };
}
