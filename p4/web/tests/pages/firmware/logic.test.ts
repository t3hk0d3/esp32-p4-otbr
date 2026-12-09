import { describe, expect, it } from 'vitest';
import {
  afterUpdateText,
  BUNDLE_MAX_BYTES,
  checkedText,
  checkFailedText,
  checkUpdateUrl,
  checkUploadSize,
  factoryInstall,
  faultHint,
  installerDoneText,
  installerFailureText,
  installerProgressText,
  installQuestion,
  jumperOff,
  jumperPresent,
  jumperWaits,
  linkUrl,
  POWER_WARNING,
  RCP_MAX_BYTES,
  REBOOT_TEXT,
  radioFiles,
  radioFirmwareUrl,
  rcpFailedText,
  rcpInstalledText,
  repoLabel,
  UPDATE_CHECK_MAX_AGE_S,
  updateAction,
  updateAfterWrongInstaller,
  updateChip,
  updateHint,
  updateNeedsCheck,
  updateQuestion,
  updateReplyText,
  versionRow,
} from '../../../src/pages/firmware/logic';
import { STATUS } from '../overview/fixtures';
import { fail, RELEASE, UPDATE, u } from './fixtures';

const ok = (data: unknown) => ({ ok: true as const, status: 200, data });

describe('firmware.logic', () => {
  describe('constants', () => {
    it('match the board', () => {
      expect(BUNDLE_MAX_BYTES).toBe(10485804);
      expect(RCP_MAX_BYTES).toBe(1572864);
      expect(UPDATE_CHECK_MAX_AGE_S).toBe(3600);
      expect(REBOOT_TEXT).toBe(
        'Update installed. The board is rebooting; this page reloads when it is back.',
      );
    });
  });

  describe('radioFirmwareUrl and checkUpdateUrl', () => {
    it('percent-encodes the source URL; plain without one', () => {
      expect(radioFirmwareUrl('http://h/a b.bin?x=1&y=2')).toBe(
        '/device/radio/firmware?from_url=http%3A%2F%2Fh%2Fa%20b.bin%3Fx%3D1%26y%3D2',
      );
      expect(radioFirmwareUrl('')).toBe('/device/radio/firmware');
    });
    it('accepts http and https; refuses empty and other schemes', () => {
      expect(checkUpdateUrl('https://h/b')).toBeNull();
      expect(checkUpdateUrl('http://h/b')).toBeNull();
      expect(checkUpdateUrl('HTTPS://h/b')).toBe('The URL must start with http:// or https://');
      expect(checkUpdateUrl('Http://h/b')).toBe('The URL must start with http:// or https://');
      expect(checkUpdateUrl('ftp://h/b')).toBe('The URL must start with http:// or https://');
      expect(checkUpdateUrl('  ')).toBe('Enter a URL.');
    });
  });

  describe('checkUploadSize', () => {
    it.each([
      ['bundle', 0, 'The file is empty.'],
      ['bundle', BUNDLE_MAX_BYTES, null],
      [
        'bundle',
        BUNDLE_MAX_BYTES + 1,
        'Too large: 10485805 bytes, the device accepts at most 10485804 bytes.',
      ],
      ['rcp', 0, 'The file is empty.'],
      ['rcp', RCP_MAX_BYTES, null],
      [
        'rcp',
        RCP_MAX_BYTES + 1,
        'Too large: 1572865 bytes, the device accepts at most 1572864 bytes.',
      ],
    ] as const)('%s of %i bytes', (kind, size, text) => {
      expect(checkUploadSize(kind, size)).toBe(text);
    });
  });

  describe('radioFiles', () => {
    it('names the C5 files on esp32c5 and the C6 ones otherwise', () => {
      expect(radioFiles('esp32c5')).toEqual({
        rcp: 'c5_rcp.bin',
        installer: 'c5_installer.bin',
        chip: 'ESP32-C5',
      });
      for (const c of ['esp32c6', null, undefined, 'x'])
        expect(radioFiles(c)).toEqual({
          rcp: 'c6_rcp.bin',
          installer: 'c6_installer.bin',
          chip: 'ESP32-C6',
        });
    });
  });

  describe('faultHint', () => {
    it.each(['no rcp firmware', 'rcp incompatible', 'esp-hosted firmware'])(
      '%s highlights the radio card',
      (r) => {
        const h = faultHint(r, null, null);
        expect(h.highlight).toBe(true);
        expect(h.text).not.toBe('');
      },
    );
    it('the factory fault asks for the installer first and points to the Updates card', () => {
      const t = faultHint('esp-hosted firmware', null, null).text;
      expect(t.indexOf('c6_installer.bin')).toBeLessThan(t.indexOf('c6_rcp.bin'));
      expect(t).toContain('Install from GitHub');
    });
    it.each(['no rcp firmware', 'rcp incompatible', 'esp-hosted firmware'])(
      'a fault of a USB radio running Thread gives no hint (%s)',
      (r) => {
        expect(faultHint(r, 'usb-10c4-ea60-1', null)).toEqual({ highlight: false, text: '' });
      },
    );
    it('a fault with Thread on the built-in radio still highlights', () => {
      expect(faultHint('rcp incompatible', 'builtin-c6', null).highlight).toBe(true);
    });
    it.each([null, 'other'])('reason %s does not highlight', (r) => {
      expect(faultHint(r, null, null).highlight).toBe(false);
    });
    it('names the files of the radio chip', () => {
      const t = faultHint('esp-hosted firmware', null, 'esp32c5').text;
      expect(t.indexOf('c5_installer.bin')).toBeLessThan(t.indexOf('c5_rcp.bin'));
      expect(t).not.toContain('c6_');
      expect(faultHint('no rcp firmware', null, 'esp32c5').text).toContain('c5_rcp.bin');
      expect(faultHint('rcp incompatible', null, 'esp32c5').text).toContain('c5_rcp.bin');
      expect(faultHint('no rcp firmware', null, 'esp32c6').text).toContain('c6_rcp.bin');
    });
    it('the wrong radio chip hints the Flash page without highlight', () => {
      const h = faultHint('wrong radio chip', null, null);
      expect(h.highlight).toBe(false);
      expect(h.text).toContain('Flash page');
    });
  });

  describe('jumperOff', () => {
    const j = (jumper: object) => ({ ...STATUS, jumper }) as never;
    describe('on enabled false and no restart pending', () => {
      it('is true', () => {
        expect(jumperOff(j({ present: false, enabled: false, restart_required: false }))).toBe(
          true,
        );
        expect(jumperOff(j({ present: false, enabled: false }))).toBe(true);
      });
    });
    describe('on enabled false with a restart pending (still running on)', () => {
      it('is false', () => {
        expect(jumperOff(j({ present: true, enabled: false, restart_required: true }))).toBe(false);
      });
    });
    describe('on enabled true, or a status without the key', () => {
      it('is false', () => {
        expect(jumperOff(j({ present: false, enabled: true, restart_required: false }))).toBe(
          false,
        );
        expect(jumperOff(j({ present: false }))).toBe(false);
        expect(jumperOff(STATUS)).toBe(false);
        expect(jumperOff(null)).toBe(false);
      });
    });
  });

  describe('jumperWaits', () => {
    const j = (jumper: object) => ({ ...STATUS, jumper }) as never;
    describe('on enabled true with a restart pending (still running off)', () => {
      it('is true', () => {
        expect(jumperWaits(j({ present: false, enabled: true, restart_required: true }))).toBe(
          true,
        );
      });
    });
    describe('on any other state, or a status without the key', () => {
      it('is false', () => {
        expect(jumperWaits(j({ present: false, enabled: true, restart_required: false }))).toBe(
          false,
        );
        expect(jumperWaits(j({ present: true, enabled: false, restart_required: true }))).toBe(
          false,
        );
        expect(jumperWaits(j({ present: true }))).toBe(false);
        expect(jumperWaits(null)).toBe(false);
      });
    });
  });

  describe('jumperPresent and rcpInstalledText', () => {
    it('follow the status', () => {
      expect(jumperPresent({ ...STATUS, jumper: { present: true } } as never)).toBe(true);
      expect(jumperPresent({ ...STATUS, jumper: { present: false } } as never)).toBe(false);
      expect(jumperPresent(STATUS)).toBe(false);
      expect(rcpInstalledText('')).toBe('none (no valid RCP firmware)');
      expect(rcpInstalledText(null)).toBe('unknown (probe failed)');
      expect(rcpInstalledText('1.4')).toBe('1.4');
    });
  });

  describe('installQuestion', () => {
    it('names the file, the running version and what stops', () => {
      const ota = installQuestion('ota', 'otbr.bundle', '0.2.0', null);
      expect(ota).toBe(
        'Install otbr.bundle and reboot? The board now runs 0.2.0; Thread and the web UI are gone for about a minute.',
      );
      expect(installQuestion('rcp', 'c6_rcp.bin', '0.2.0', null)).toContain('stops');
      expect(installQuestion('rcp', 'c6_installer.bin', '0.2.0', 'esp-hosted firmware')).toContain(
        'power off',
      );
    });
  });

  describe('afterUpdateText and rcpFailedText', () => {
    it('say how the update ended', () => {
      expect(afterUpdateText(null, '0.3.0')).toBeNull();
      expect(afterUpdateText('0.2.0', '0.3.0')).toBe(
        'Update done: the board now runs 0.3.0 (before: 0.2.0).',
      );
      expect(afterUpdateText('0.2.0', '0.2.0')).toContain('still runs 0.2.0');
      expect(rcpFailedText('cut off', false)).toBe(
        'The radio firmware was not updated either: cut off.',
      );
      expect(rcpFailedText('cut off', true)).toBe(
        'The Border Router was updated, but the radio firmware was not: cut off. Install again to update the radio firmware only.',
      );
    });
  });

  describe('updateNeedsCheck', () => {
    it.each([
      [{ state: 'never' }, true],
      [{ state: 'done', checked_age_s: 3601 }, true],
      [{ state: 'done', checked_age_s: 3600 }, false],
      [{ state: 'checking', checked_age_s: 3601 }, false],
      [{ state: 'failed', checked_age_s: 30 }, false],
    ] as const)('%j is %s', (over, need) => {
      expect(updateNeedsCheck(u(over as never))).toBe(need);
    });
  });

  describe('updateChip', () => {
    it.each([
      [{ state: 'checking' }, 'Checking', 'plain'],
      [{ state: 'failed' }, 'Check failed', 'bad'],
      [{ app: 'newer' }, 'v0.4.0 available', 'warn'],
      [{ app: 'unknown' }, 'v0.4.0 available', 'warn'],
      [{ app: 'unknown', release: { ...RELEASE, tag: null } }, 'Update available', 'warn'],
      [{ app: 'same' }, 'Radio firmware differs', 'warn'],
      [{ app: 'older' }, 'Newer than the release', 'plain'],
      [{ app: 'same', rcp_differs: false }, 'Up to date', 'ok'],
      [{ state: 'never', release: null }, 'Not checked', 'plain'],
    ])('%j', (over, text, tone) => {
      expect(updateChip(u(over as never))).toEqual({ text, tone });
    });
  });

  describe('versionRow and checkedText', () => {
    it('show the release version and what is installed', () => {
      expect(versionRow('A', 'B', false)).toEqual({ value: 'A', was: 'installed: B' });
      expect(versionRow('A', 'B', true)).toEqual({ value: 'A', was: 'installed: B (newer)' });
      expect(versionRow('A', 'A', false)).toEqual({ value: 'A', was: 'same as installed' });
      expect(versionRow(null, 'A', false)).toEqual({ value: '-', was: '' });
      expect(versionRow('A', null, false)).toEqual({ value: 'A', was: 'installed: unknown' });
    });
    it.each([
      [null, 'done', '-'],
      [10, 'done', 'just now'],
      [720, 'done', '12 min ago'],
      [10800, 'done', '3 h ago'],
      [10800, 'failed', '3 h ago (the last check failed)'],
    ])('age %s in state %s', (age, state, text) => {
      expect(checkedText(u({ checked_age_s: age, state: state as never }))).toBe(text);
    });
  });

  describe('updateAction', () => {
    it.each([
      [{ app: 'newer' }, { label: 'Install v0.4.0 and reboot', primary: true, force: false }],
      [{ app: 'unknown' }, { label: 'Install v0.4.0 and reboot', primary: true, force: false }],
      [
        { app: 'same' },
        { label: 'Install the radio firmware of v0.4.0', primary: true, force: false },
      ],
      [{ app: 'older' }, { label: 'Install v0.4.0 anyway', primary: false, force: true }],
      [
        { app: 'newer', release: { ...RELEASE, tag: null } },
        { label: 'Install the latest release and reboot', primary: true, force: false },
      ],
    ])('%j offers the install that fits', (over, action) => {
      expect(updateAction(u(over as never))).toEqual(action);
    });
    it.each([{ app: 'same', rcp_differs: false }, { release: null }, { state: 'checking' }])(
      '%j has none',
      (over) => {
        expect(updateAction(u(over as never))).toBeNull();
      },
    );
  });

  describe('updateHint', () => {
    it('names what each install does', () => {
      const both = updateHint(UPDATE, null);
      for (const w of ['bundle', 'radio firmware', 'half a minute', 'reboot'])
        expect(both).toContain(w);
      const app = updateHint(u({ rcp_differs: false }), null);
      expect(app).not.toContain('radio');
      expect(app).toContain('reboot');
      const radio = updateHint(u({ app: 'same' }), null);
      expect(radio).not.toContain('reboot');
      expect(radio).toContain('half a minute');
      expect(updateHint(u({ app: 'older' }), null)).toContain('rewrites the radio firmware');
      expect(updateHint(u({ app: 'older', release: { ...RELEASE, rcp: null } }), null)).toBe(
        'This board runs a build that is newer than v0.4.0. Installing goes back to the release.',
      );
      expect(updateHint(u({ app: 'same', rcp_differs: false }), null)).toBe(
        'Nothing to install: the board runs the latest release.',
      );
    });
    it('a factory radio names the installer, then the radio firmware', () => {
      const t = updateHint(u({ app: 'same' }), 'esp-hosted firmware');
      expect(t.indexOf('c6_installer.bin')).toBeLessThan(t.indexOf('c6_rcp.bin'));
      expect(t).toContain('about 5 minutes');
      expect(t).toContain('factory firmware');
      expect(updateHint(u({ app: 'same' }), null)).toBe(updateHint(u({ app: 'same' }), 'other'));
    });
  });

  describe('updateQuestion', () => {
    it('names the release, the running version and what stops', () => {
      const both = updateQuestion(UPDATE, '1.0', null);
      for (const w of ['v0.4.0', '1.0', 'radio firmware', 'half a minute', 'reboot'])
        expect(both).toContain(w);
      const radio = updateQuestion(u({ app: 'same' }), '1.0', null);
      expect(radio).toBe(
        'Install the radio firmware of v0.4.0 from GitHub? The Thread network stops for about half a minute.',
      );
      expect(updateQuestion(u({ app: 'older' }), '1.0', null)).toContain('newer than this release');
      expect(updateQuestion(u({ app: 'older' }), '1.0', null)).toContain(
        'radio firmware is rewritten too',
      );
      expect(
        updateQuestion(u({ app: 'older', release: { ...RELEASE, rcp: null } }), '1.0', null),
      ).not.toContain('radio');
    });
    it('a factory install names both files, the time and the power warning', () => {
      const t = updateQuestion(u({ app: 'same' }), '1.0', 'esp-hosted firmware');
      for (const w of [
        'v0.4.0',
        'c6_installer.bin',
        'c6_rcp.bin',
        'about 5 minutes',
        'power off',
        'maintenance jumper',
        'USB-UART adapter',
      ])
        expect(t).toContain(w);
      expect(t).not.toContain('reboot');
      const app = updateQuestion(UPDATE, '1.0', 'esp-hosted firmware');
      expect(app).toContain('reboot');
      expect(app).toContain('it now runs 1.0');
      expect(app).toContain(POWER_WARNING);
    });
  });

  describe('factoryInstall', () => {
    it('needs the factory fault, an installer URL and radio firmware', () => {
      expect(factoryInstall(UPDATE, 'esp-hosted firmware')).toBe(true);
      expect(factoryInstall(UPDATE, 'no rcp firmware')).toBe(false);
      expect(factoryInstall(UPDATE, null)).toBe(false);
      expect(
        factoryInstall(
          u({ release: { ...RELEASE, installer_url: undefined } as never }),
          'esp-hosted firmware',
        ),
      ).toBe(false);
      expect(
        factoryInstall(u({ release: { ...RELEASE, rcp: '' } as never }), 'esp-hosted firmware'),
      ).toBe(false);
    });
  });

  describe('installer texts', () => {
    it('name the installer of the radio chip', () => {
      const c5 = u({ radio_chip: 'esp32c5', app: 'same' });
      expect(updateHint(c5, 'esp-hosted firmware')).toContain('c5_installer.bin');
      expect(updateHint(c5, 'esp-hosted firmware')).toContain('c5_rcp.bin');
      expect(installerProgressText(c5)).toContain('c5_installer.bin');
      expect(installerProgressText(c5)).not.toContain('c6_');
      expect(installerDoneText('esp32c5')).toBe('c5_installer.bin installed.');
      expect(installerFailureText(fail(502, 'fetch_failed'), 'x', 'esp32c5')).toContain(
        'no c5_installer.bin',
      );
    });
    it('explain each installer failure', () => {
      expect(installerFailureText(fail(502, 'fetch_failed'), 'Transfer failed: x', null)).toBe(
        'The release has no c6_installer.bin, or it could not be downloaded: Transfer failed: x. Nothing was changed.',
      );
      const wrong = installerFailureText(
        fail(400, 'invalid_image', 'wrong c6_installer.bin: base-1, need base-2'),
        'Request failed (HTTP 400): wrong c6_installer.bin: base-1, need base-2',
        null,
      );
      expect(wrong).toContain('base-1');
      expect(wrong).toContain('base-2');
      expect(wrong).toContain('Nothing was sent');
      for (const r of [fail(502, 'install_failed'), null]) {
        const t = installerFailureText(r, 'x', null);
        for (const w of ['about 5 minutes', 'powering off', 'reload', 'Install again'])
          expect(t).toContain(w);
      }
      expect(installerFailureText(fail(409, 'busy', 'x'), 'busy: x', null)).toBe('busy: x');
    });
  });

  describe('updateAfterWrongInstaller', () => {
    const wrong = fail(400, 'invalid_image', 'wrong c5_installer.bin: base-1, need base-2');
    it('lets the update run when it installs a new bundle', () => {
      expect(updateAfterWrongInstaller(UPDATE, wrong)).toBe(true);
      expect(updateAfterWrongInstaller(u({ app: 'older' }), wrong)).toBe(true);
    });
    it('not with the app unchanged, or for another refusal', () => {
      expect(updateAfterWrongInstaller(u({ app: 'same' }), wrong)).toBe(false);
      expect(updateAfterWrongInstaller(UPDATE, fail(400, 'invalid_image', 'bad header'))).toBe(
        false,
      );
      expect(updateAfterWrongInstaller(UPDATE, null)).toBe(false);
    });
  });

  describe('checkFailedText and updateReplyText', () => {
    it('name the cause and read the reply', () => {
      expect(checkFailedText(u({ state: 'failed', error: 'TLS handshake failed (url)' }))).toBe(
        'The check failed: TLS handshake failed (url). The board needs internet access and DNS.',
      );
      expect(updateReplyText(ok({ rebooting: true }), 'S1')).toEqual({
        text: REBOOT_TEXT,
        rebooting: true,
        rcpFailed: null,
      });
      expect(
        updateReplyText(ok({ rebooting: true, rcp: 'failed', detail: 'cut off' }), 'S1')?.rcpFailed,
      ).toBe('cut off');
      expect(updateReplyText(ok({ rebooting: false }), 'S1')).toEqual({
        text: 'Radio firmware installed: S1.',
        rebooting: false,
        rcpFailed: null,
      });
      expect(updateReplyText(fail(409, 'busy'), 'S1')).toBeNull();
    });
  });

  describe('repoLabel and linkUrl', () => {
    it('drop the host; link https only', () => {
      expect(repoLabel('https://github.com/t3hk0d3/esp32-p4-otbr')).toBe('t3hk0d3/esp32-p4-otbr');
      expect(linkUrl('https://x/y')).toBe('https://x/y');
      for (const bad of ['http://x/y', 'javascript:alert(1)', '/relative', ''])
        expect(linkUrl(bad)).toBeNull();
    });
  });
});
