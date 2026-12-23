import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { layout } from '../../../src/pages/topology/layout';
import { buildModel, mapLabels } from '../../../src/pages/topology/names';
import { isResult } from '../../../src/pages/topology/scan_logic';

// The preview's sample result (tools/topology_preview/sample.json), which the end-to-end tests stub the board with.
const SAMPLE_PATH = resolve(process.cwd(), '../../tools/topology_preview/sample.json');
const sample: unknown = JSON.parse(readFileSync(SAMPLE_PATH, 'utf8'));

function modelOfSample() {
  if (!isResult(sample)) throw new Error('the sample is no scan result');
  const m = buildModel(sample, {}, 'otbr-preview');
  if (!m) throw new Error('the sample builds no model');
  return m;
}

describe('sample', () => {
  describe('On tools/topology_preview/sample.json', () => {
    it('is a scan result (isResult) that builds a model', () => {
      expect(isResult(sample)).toBe(true);
      expect(modelOfSample().devices.length).toBeGreaterThan(0);
    });

    it('has at least one link with a TREL preference and one link whose two sides differ', () => {
      const links = modelOfSample().links;
      expect(links.some((k) => typeof k.transport?.trel === 'number')).toBe(true);
      expect(links.some((k) => k.lqAB !== null && k.lqBA !== null && k.lqAB !== k.lqBA)).toBe(true);
    });

    it('its layout has at least one bent link, one spoke and one link badge', () => {
      const m = modelOfSample();
      const l = layout(m.devices, m.links, mapLabels(m));
      expect(l.links.some((k) => k.bent)).toBe(true);
      expect(l.spokes.length).toBeGreaterThan(0);
      expect(l.links.some((k) => k.badge !== null)).toBe(true);
    });
  });
});
