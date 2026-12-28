import { describe, expect, it } from 'vitest';
import type { DeviceStatus } from '../../../src/api/types';
import { aboutRows, LICENCES, LOADED_LICENCES } from '../../../src/pages/about/logic';
import { STATUS } from '../overview/fixtures';

const PROPS = {
  result: {
    'App:Version': '0.9.0',
    'App:ProjectName': 'esp_ot_br',
    'App:CompileTime': 'Dec  5 2026 10:00:00',
    'IDF:Version': 'v6.1',
    'OpenThread:Version': 'OPENTHREAD/1.4',
    'OpenThread:Version API': '512',
    'RCP:Version': 'openthread-rcp/1.4',
    'RCP:EUI64': 'd885acfffef9cb4c',
  },
};
const NAMES = { hostname_live: 'kitchen' } as never;
const S: DeviceStatus = {
  ...STATUS,
  app: { version: '1.0', slot: 0 },
  rcp: { installed: '2.1', compatible: true },
  jumper: { present: false, base_installed: 'base-2', base_expected: 'base-2' },
};

const value = (groups: ReturnType<typeof aboutRows>, group: string, label: string) =>
  groups.find((g) => g.group === group)?.rows.find((r) => r.label === label)?.value;

describe('about.logic', () => {
  describe('aboutRows', () => {
    describe('on properties and status both present', () => {
      it("lists the four groups; status's app version and radio version win", () => {
        const g = aboutRows(PROPS, S, NAMES);
        expect(g.map((x) => [x.group, x.rows.map((r) => r.label)])).toEqual([
          ['Border Router', ['App version', 'Project', 'Compiled', 'mDNS name']],
          ['ESP-IDF', ['Version']],
          ['OpenThread', ['Version', 'API version']],
          ['Radio Co-Processor', ['Version', 'Base image', 'IEEE EUI-64']],
        ]);
        expect(value(g, 'Border Router', 'App version')).toBe('1.0');
        expect(value(g, 'Border Router', 'Project')).toBe('esp_ot_br');
        expect(value(g, 'Border Router', 'mDNS name')).toBe('kitchen.local');
        expect(value(g, 'ESP-IDF', 'Version')).toBe('v6.1');
        expect(value(g, 'OpenThread', 'API version')).toBe('512');
        expect(value(g, 'Radio Co-Processor', 'Version')).toBe('2.1');
        expect(value(g, 'Radio Co-Processor', 'Base image')).toBe('base-2');
        expect(value(g, 'Radio Co-Processor', 'IEEE EUI-64')).toBe('d885acfffef9cb4c');
      });
    });

    describe('on properties failing (Thread not running)', () => {
      it('status fields fill; the others are "-"', () => {
        const g = aboutRows(null, S, null);
        expect(value(g, 'Border Router', 'App version')).toBe('1.0');
        expect(value(g, 'Border Router', 'Project')).toBe('-');
        expect(value(g, 'Border Router', 'mDNS name')).toBe('-');
        expect(value(g, 'OpenThread', 'Version')).toBe('-');
        expect(value(g, 'Radio Co-Processor', 'IEEE EUI-64')).toBe('-');
      });
    });

    describe('on rcp.installed null or ""', () => {
      it('reads "unknown" or "none installed"', () => {
        expect(
          value(
            aboutRows(PROPS, { ...S, rcp: { installed: null } }, null),
            'Radio Co-Processor',
            'Version',
          ),
        ).toBe('unknown');
        expect(
          value(
            aboutRows(PROPS, { ...S, rcp: { installed: '' } }, null),
            'Radio Co-Processor',
            'Version',
          ),
        ).toBe('none installed');
      });
    });

    describe('on jumper.base_installed empty', () => {
      it('reads "unknown (expected <base_expected>)"', () => {
        const s = { ...S, jumper: { present: false, base_installed: '', base_expected: 'base-2' } };
        expect(value(aboutRows(null, s, null), 'Radio Co-Processor', 'Base image')).toBe(
          'unknown (expected base-2)',
        );
      });
    });

    describe('on a status without rcp or jumper (older firmware), or none', () => {
      it('reads "-" without an exception', () => {
        const { rcp: _r, jumper: _j, ...old } = S;
        const g = aboutRows(PROPS, old as DeviceStatus, null);
        expect(value(g, 'Radio Co-Processor', 'Version')).toBe('openthread-rcp/1.4');
        expect(value(g, 'Radio Co-Processor', 'Base image')).toBe('-');
        expect(value(aboutRows(null, null, null), 'Border Router', 'App version')).toBe('-');
      });
    });
  });

  describe('LICENCES', () => {
    it('lists the bundled components with their licence', () => {
      expect(LICENCES).toEqual([
        { name: 'Preact', licence: 'MIT' },
        { name: '@preact/signals', licence: 'MIT' },
        { name: 'preact-iso', licence: 'MIT' },
        { name: 'IBM Plex Sans', licence: 'SIL OFL 1.1' },
      ]);
    });

    it('names the packet analyzer apart from them, as loaded by the browser', () => {
      expect(LOADED_LICENCES).toEqual([
        { name: 'Wiregasm 2.1.0 (Wireshark)', licence: 'GPL-2.0-or-later' },
      ]);
    });
  });
});
