// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import type { FrameDetail, FrameField } from '../../../src/pages/capture/analyzer_types';
import { analyzerWorker } from '../../../src/pages/capture/analyzer_worker';
import {
  type FieldView,
  type FrameView,
  frameView,
  translateText,
} from '../../../src/pages/capture/frame_refs';
import { FrameWindow } from '../../../src/pages/capture/frame_window';
import { keyFiles } from '../../../src/pages/capture/keys';
import { CAPTURE_LIST, captureFile, type RealAnalyzer, startReal } from './real_analyzer';

const plus1000 = (n: number) => n + 1000;
const RECORD = new Uint8Array(16);

/** A window of the frames 101 to 105, with frame 2 as the only teaching frame: analyzer 1 is 2, 2 is 101. */
function trimmed(): FrameWindow {
  const window = new FrameWindow(new Uint8Array(24), { keep: 5, trimAt: 105, stoppedMax: 200 });
  window.add(Array.from({ length: 105 }, () => RECORD));
  window.trim(window.leavingUpTo, [2]);
  return window;
}
const field = (label: string, reference: number | null = null, filter = ''): FrameField => ({
  label,
  start: 0,
  length: 0,
  view: 0,
  reference,
  filter,
  children: [],
});
const detail = (...fields: FrameField[]): FrameDetail => ({ number: 3, views: [], fields });

describe('frame_refs', () => {
  describe('translateText', () => {
    describe('On each form Wireshark uses, after a trim', () => {
      it.each([
        ['Echo (ping) request id=0x0001, seq=1 (reply in 8)', '(reply in 1008)'],
        ['Echo (ping) reply id=0x0001, seq=1 (request in 6)', '(request in 1006)'],
        ['IPv6 fragment [Reassembled in #14]', '[Reassembled in #1014]'],
        ['Frame 8: Packet, 98 bytes on wire', 'Frame 1008: Packet, 98 bytes'],
        ['Frame Number: 8', 'Frame Number: 1008'],
        ['This is a retransmission of the request in frame 7', 'in frame 1007'],
        ['Reassembled IPv6 in frame: 4', 'Reassembled IPv6 in frame: 1004'],
        ['[2 Fragments (168 bytes): #13(96), #14(72)]', '#1013(96), #1014(72)]'],
      ])('%s names the number in the capture', (text, expected) => {
        expect(translateText(text, plus1000)).toContain(expected);
      });
    });

    describe('On other numbers', () => {
      it.each([
        'Opt Name: #1: Uri-Path: a',
        'Internet Protocol Version 6, Src: fd00::1',
        'IPv6 Fragment Header 44',
        'Frame Length: 98 bytes (784 bits)',
        'Frame Counter: 110',
        'Sequence Number: 14',
        'Beacon Frame 3',
      ])('%s stays', (text) => {
        expect(translateText(text, plus1000)).toBe(text);
      });
    });
  });

  describe('frameView', () => {
    describe('On a reference to a frame on the page', () => {
      it('has its number in the capture, and replaces only that number', () => {
        const view = frameView(detail(field('Reassembled IPv6 in frame: 4', 4)), trimmed());
        expect(view.number).toBe(102);
        expect(view.fields[0]).toMatchObject({
          label: 'Reassembled IPv6 in frame: 103',
          reference: { number: 103, onPage: true },
        });
      });

      it('leaves the same number elsewhere in the text alone', () => {
        const view = frameView(detail(field('Frame: 4, payload: 4-95 (4 bytes)', 4)), trimmed());
        expect(view.fields[0]?.label).toBe('Frame: 103, payload: 4-95 (4 bytes)');
      });
    });

    describe('On the filters of the fields', () => {
      it('keeps them, except those that hold a number of the analyzer’s file', () => {
        const view = frameView(
          detail(
            field('Hop Limit: 64', null, 'ipv6.hlim == 64'),
            field('Response To: 4', 4, 'icmpv6.resp_to == 4'),
            field('Frame Number: 4', null, 'frame.number == 4'),
            field('Time since reference or first frame: 2 s', null, 'frame.time_relative == 2.0'),
          ),
          trimmed(),
        );
        expect(view.fields.map((f) => f.filter)).toEqual(['ipv6.hlim == 64', '', '', '']);
      });
    });

    describe('On a reference to a teaching frame', () => {
      it('keeps the number and is not on the page', () => {
        const view = frameView(detail(field('Origin: 1', 1)), trimmed());
        expect(view.fields[0]).toMatchObject({
          label: 'Origin: 2',
          reference: { number: 2, onPage: false },
        });
      });
    });

    describe('On a detail read before the frame it refers to left', () => {
      it('is not on the page once that frame has left', () => {
        const window = new FrameWindow(new Uint8Array(24), { keep: 2, trimAt: 4, stoppedMax: 9 });
        window.add(Array.from({ length: 4 }, () => RECORD));
        const view = frameView(detail(field('Response To: 1', 1)), window);
        expect(view.fields[0]?.reference).toEqual({ number: 1, onPage: true });
        window.trim(window.leavingUpTo, []);
        expect(window.analyzerNumber(1)).toBeNull();
      });
    });

    describe('On the times Wireshark counts within its file', () => {
      const times = ['Time since reference or first frame: 2 s', 'Time delta from previous: 1 s'];
      const all = detail({ ...field('Frame 3: x'), children: times.map((t) => field(t)) });

      it('leaves them out after a trim', () => {
        expect(frameView(all, trimmed()).fields[0]?.children).toEqual([]);
      });

      it('keeps them before one', () => {
        const window = new FrameWindow(new Uint8Array(24), { keep: 5, trimAt: 9, stoppedMax: 20 });
        window.add([RECORD, RECORD, RECORD]);
        expect(frameView(all, window).fields[0]?.children).toHaveLength(2);
      });
    });

    describe('On every frame of the second half, decoded behind its teaching frames', () => {
      const { header, records } = captureFile('thread');
      const { split, keys } = CAPTURE_LIST.thread;
      let analyzer: RealAnalyzer;
      beforeAll(async () => {
        analyzer = await startReal(analyzerWorker, keyFiles(keys[0] as string, []));
      });

      // Times and the numbers of conversations count within the file.
      const PER_FILE = /^(Time |Stream index)/;
      const lines = (fields: FieldView[]): string[] =>
        fields.flatMap((f) => (PER_FILE.test(f.label) ? [] : [f.label, ...lines(f.children)]));
      const labels = (view: FrameView) => lines(view.fields);

      it('has the same texts as in the whole capture, in the fields and in the list', async () => {
        const count = records.length - split + 1;
        const window = new FrameWindow(header, { keep: count, trimAt: 1, stoppedMax: 99 });
        window.add(records);
        await analyzer.replace(window.analyzerFile());
        const whole: string[][] = [];
        for (let n = split; n <= records.length; n++)
          whole.push(labels(frameView(await analyzer.frame(n), window)));
        const infos = (await analyzer.rows('')).rows.slice(split - 1).map((r) => r.info);

        const upTo = window.leavingUpTo;
        window.trim(upTo, await analyzer.origins(upTo));
        await analyzer.replace(window.analyzerFile());
        expect(window.teaching).toBeGreaterThan(0);
        for (let n = split; n <= records.length; n++) {
          const view = frameView(await analyzer.frame(window.analyzerNumber(n) as number), window);
          expect(view.number).toBe(n);
          expect(labels(view), `frame ${n}`).toEqual(whole[n - split]);
        }
        const { rows } = await analyzer.rows(`frame.number > ${window.teaching}`);
        expect(rows.map((r) => translateText(r.info, (n) => window.captureNumber(n)))).toEqual(
          infos,
        );
      });
    });
  });
});
