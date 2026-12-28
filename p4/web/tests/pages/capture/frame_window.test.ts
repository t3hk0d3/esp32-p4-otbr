// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LIMITS,
  FrameWindow,
  TEACHING_MAX,
  type WindowLimits,
} from '../../../src/pages/capture/frame_window';
import { join } from './real_analyzer';

const HEADER = new Uint8Array(24).fill(9);
const LIMITS: WindowLimits = { keep: 5, trimAt: 8, stoppedMax: 12 };

/** A record of three bytes that name the frame, heard at `time` seconds. */
function record(n: number, time = n): Uint8Array {
  const bytes = new Uint8Array(19);
  const v = new DataView(bytes.buffer);
  v.setUint32(0, Math.floor(time), true);
  v.setUint32(4, Math.round((time % 1) * 1e6), true);
  v.setUint32(8, 3, true);
  v.setUint32(12, 3, true);
  bytes.set([n & 255, n >> 8, 77], 16);
  return bytes;
}
/** The same record with its bytes taken out. */
function emptied(n: number): Uint8Array {
  const bytes = record(n).slice(0, 16);
  new DataView(bytes.buffer).setUint32(8, 0, true);
  return bytes;
}
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);
const file = (...numbers: number[]) => join(HEADER, ...numbers.map((n) => record(n)));

function filled(count: number, limits = LIMITS): FrameWindow {
  const window = new FrameWindow(HEADER, limits);
  window.add(range(1, count).map((n) => record(n)));
  return window;
}
/** Trims as the page does: with the origins the analyzer named up to the last frame that leaves. */
const trim = (window: FrameWindow, origins: number[] = []) =>
  window.trim(window.leavingUpTo, origins);

describe('frame_window', () => {
  describe('add', () => {
    describe('On frames that arrive', () => {
      it('counts them as received and held', () => {
        const window = filled(3);
        window.add([record(4)]);
        expect(window).toMatchObject({ received: 4, held: 4, gone: 0, teaching: 0, withheld: 0 });
      });
    });
  });

  describe('trim', () => {
    describe('On fewer frames than the limit', () => {
      it('is not needed', () => {
        expect(filled(7).needsTrim).toBe(false);
        expect(filled(3).leavingUpTo).toBe(0);
      });
    });

    describe('On as many frames as the limit', () => {
      it('lets the oldest leave and keeps the newest', () => {
        const window = filled(8);
        expect(window.needsTrim).toBe(true);
        expect(window.leavingUpTo).toBe(3);
        trim(window);
        expect(window).toMatchObject({ received: 8, held: 5, gone: 3, needsTrim: false });
        expect(window.analyzerFile()).toEqual(file(4, 5, 6, 7, 8));
      });

      it('keeps every leaving frame that is named as an origin', () => {
        const window = filled(8);
        trim(window, [1, 3]);
        expect(window).toMatchObject({ teaching: 2, held: 5, gone: 3 });
        expect(window.analyzerFile()).toEqual(file(1, 3, 4, 5, 6, 7, 8));
      });

      it('keeps the teaching frames of earlier trims, named or not', () => {
        const window = filled(8);
        trim(window, [2]);
        window.add([9, 10, 11].map((n) => record(n)));
        // The file is 2 4 5 6 7 8 9 10 11: the frames 4 to 6 leave, and 5 is the analyzer's third.
        expect(window.leavingUpTo).toBe(4);
        trim(window, [3]);
        expect(window.analyzerFile()).toEqual(file(2, 5, 7, 8, 9, 10, 11));
        window.add([12, 13, 14].map((n) => record(n)));
        trim(window, [1, 2]);
        expect(window.analyzerFile()).toEqual(file(2, 5, 10, 11, 12, 13, 14));
      });
    });

    describe('On frames that arrived after the origins were asked for', () => {
      it('lets only the frames leave that were asked about', () => {
        const window = filled(8);
        const upTo = window.leavingUpTo;
        window.add([record(9), record(10)]);
        window.trim(upTo, []);
        expect(window).toMatchObject({ gone: 3, held: 7 });
      });
    });

    describe('On more teaching frames than allowed', () => {
      it('drops the oldest of them', () => {
        const count = TEACHING_MAX + 20;
        const window = filled(count + 5);
        trim(window, range(1, count));
        expect(window.teaching).toBe(TEACHING_MAX);
        expect(window.captureNumber(1)).toBe(21);
      });
    });

    describe('On the real limits', () => {
      it('keeps the newest 20,000 of 22,000 frames, and at most 300 teaching frames', () => {
        expect(DEFAULT_LIMITS).toEqual({ keep: 20_000, trimAt: 22_000, stoppedMax: 50_000 });
        expect(TEACHING_MAX).toBe(300);
        const window = filled(21_999, DEFAULT_LIMITS);
        expect(window.needsTrim).toBe(false);
        window.add([record(22_000)]);
        expect(window.needsTrim).toBe(true);
        trim(window, [5]);
        expect(window).toMatchObject({ received: 22_000, held: 20_000, gone: 2000, teaching: 1 });
        expect(window.captureNumber(2)).toBe(2001);
        expect(window.analyzerFile()).toEqual(file(5, ...range(2001, 22_000)));
      });
    });
  });

  describe('trimStopped', () => {
    describe('On fewer frames than a stopped analyzer may leave', () => {
      it('lets nothing leave', () => {
        const window = filled(11);
        expect(window.trimStopped()).toBe(false);
        expect(window.held).toBe(11);
      });
    });

    describe('On as many frames', () => {
      it('keeps the newest, and the teaching frames known so far', () => {
        const window = filled(8);
        trim(window, [2]);
        window.add(range(9, 15).map((n) => record(n)));
        expect(window.trimStopped()).toBe(true);
        expect(window).toMatchObject({ held: 5, gone: 10, teaching: 1 });
        expect(window.analyzerFile()).toEqual(file(2, 11, 12, 13, 14, 15));
      });
    });
  });

  describe('withhold', () => {
    describe('On the records of a failed batch', () => {
      it("are empty in the analyzer's file, counted, and keep their numbers", () => {
        const window = filled(4);
        expect(window.withhold(2)).toBe(2);
        window.add([record(5)]);
        expect(window.withheld).toBe(2);
        expect(window.analyzerFile()).toEqual(
          join(HEADER, record(1), record(2), emptied(3), emptied(4), record(5)),
        );
        expect(window.recordsAfter(3)).toEqual(join(emptied(4), record(5)));
        expect(window.captureNumber(4)).toBe(4);
        expect([2, 3, 4, 5].map((n) => window.isWithheld(n))).toEqual([false, true, true, false]);
      });

      it('are whole in the saved file', () => {
        const window = filled(4);
        window.withhold(2);
        expect(window.savedFile()).toEqual(file(1, 2, 3, 4));
      });

      it('are counted once when they fail again', () => {
        const window = filled(4);
        window.withhold(2);
        expect(window.withhold(1)).toBe(1);
        expect(window.withheld).toBe(3);
      });
    });

    describe('On one of them that leaves', () => {
      it('is no longer counted', () => {
        const window = filled(4);
        window.withhold(2);
        window.add([5, 6, 7, 8].map((n) => record(n)));
        trim(window);
        expect(window.withheld).toBe(1);
      });
    });

    describe('On teaching frames in the failed batch', () => {
      it('counts only the frames of the list', () => {
        const window = filled(8);
        trim(window, [1]);
        window.withhold(0);
        expect(window.withheld).toBe(5);
        expect(window.analyzerFile()).toEqual(join(HEADER, ...[1, 4, 5, 6, 7, 8].map(emptied)));
      });
    });
  });

  describe('analyzerFile, savedFile', () => {
    describe('On a window nothing has left', () => {
      it('are the header and every frame', () => {
        expect(filled(3).analyzerFile()).toEqual(file(1, 2, 3));
        expect(filled(3).savedFile()).toEqual(file(1, 2, 3));
      });
    });

    describe('On a window older frames have left', () => {
      it('hold the teaching frames, then the frames that stayed', () => {
        const window = filled(8);
        trim(window, [2]);
        expect(window.savedFile()).toEqual(file(2, 4, 5, 6, 7, 8));
      });
    });
  });

  describe('recordsAfter', () => {
    describe('On new frames since the last opening', () => {
      it('gives only their bytes', () => {
        const window = filled(8);
        trim(window, [2]);
        window.add([record(9)]);
        expect(window.recordsAfter(6)).toEqual(record(9));
        expect(window.recordsAfter(7)).toEqual(new Uint8Array());
      });
    });
  });

  describe('captureNumber, analyzerNumber', () => {
    describe('On a window nothing has left', () => {
      it('are the same', () => {
        const window = filled(4);
        expect(range(1, 4).map((n) => window.captureNumber(n))).toEqual([1, 2, 3, 4]);
        expect(range(1, 4).map((n) => window.analyzerNumber(n))).toEqual([1, 2, 3, 4]);
      });
    });

    describe('On a window older frames have left', () => {
      const window = filled(8);
      trim(window, [2]);

      it('gives the number the frame had before, a teaching frame included', () => {
        expect(range(1, 6).map((n) => window.captureNumber(n))).toEqual([2, 4, 5, 6, 7, 8]);
      });

      it('gives the number in the file for a frame on the page', () => {
        expect(range(4, 8).map((n) => window.analyzerNumber(n))).toEqual([2, 3, 4, 5, 6]);
      });

      it('gives null for a frame that has left, a teaching frame included, and for none', () => {
        expect([0, 1, 2, 3, 9].map((n) => window.analyzerNumber(n))).toEqual(Array(5).fill(null));
      });
    });
  });

  describe('timeOf', () => {
    describe('On a window older frames have left', () => {
      it('still counts from the first frame of the capture', () => {
        const window = new FrameWindow(HEADER, LIMITS);
        window.add(range(1, 8).map((n) => record(n, 1000 + n * 0.5)));
        trim(window, [2]);
        expect(window.timeOf(1)).toBeCloseTo(0.5);
        expect(window.timeOf(2)).toBeCloseTo(1.5);
        expect(window.timeOf(6)).toBeCloseTo(3.5);
      });
    });

    describe('On a radio that restarted, so its clock went back', () => {
      it('goes on from the frame before', () => {
        const window = new FrameWindow(HEADER, LIMITS);
        window.add([record(1, 100), record(2, 102), record(3, 1), record(4, 1.5)]);
        expect(range(1, 4).map((n) => window.timeOf(n))).toEqual([0, 2, 2, 2.5]);
      });
    });
  });
});
