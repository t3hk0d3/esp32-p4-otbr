import { describe, expect, it } from 'vitest';
import type { SrpHost, TopologyInfo } from '../../../src/api/types';
import {
  appUrl,
  BR_TYPES,
  b64Bytes,
  describe as describeHost,
  deviceText,
  type HomekitSummary,
  hardwareText,
  hexText,
  infoName,
  infoText,
  kindLine,
  type MatterSummary,
  msText,
  omrAddress,
  type Summary,
  stackInfo,
  stackSummary,
  timingText,
  txtEntries,
  txtInt,
  txtText,
  utf8Text,
  vendorOf,
  xaOf,
} from '../../../src/pages/topology/records';
import {
  dev,
  ESPHOME_TXT,
  host,
  MESHCOP_TXT,
  ODD_TXT,
  STACK_ESP,
  STACK_POSIX,
  STACK_SL,
  svc,
  txt,
  withHex,
} from './srp_fixtures';

const bytesOf = (text: string): number[] => [...new TextEncoder().encode(text)];
const oneService = (type: string, txtData?: string): SrpHost => ({
  name: 'h',
  services: [{ instance: 'h', type, port: 1, ...(txtData === undefined ? {} : { txt: txtData }) }],
});
const withoutServices = (s: Summary): Omit<Summary, 'services'> => {
  const { services: _ignored, ...rest } = s;
  return rest;
};
const info = (fields: TopologyInfo): TopologyInfo => ({ state: 'answered', ...fields });
const withStack = (stack: string) =>
  dev('r1', 0x400, 'aa', [], { info: info({ thread_stack_version: stack }) });

describe('records', () => {
  describe('b64Bytes', () => {
    describe('On valid base64', () => {
      it('gives its bytes', () => {
        expect(b64Bytes('Zm9v')).toEqual(bytesOf('foo'));
        expect(b64Bytes('Zm8=')).toEqual(bytesOf('fo'));
        expect(b64Bytes('Zg==')).toEqual(bytesOf('f'));
        expect(b64Bytes('')).toEqual([]);
      });
    });

    describe('On "AA=A", "@@@@", "Zm9v!", a length that is no multiple of 4, and a value that is no string', () => {
      it('is null', () => {
        for (const v of ['AA=A', '@@@@', 'Zm9v!', 'Zm9', 42, null, undefined]) {
          expect(b64Bytes(v)).toBeNull();
        }
      });
    });
  });

  describe('utf8Text', () => {
    describe('On valid UTF-8 without control characters', () => {
      it('gives the text', () => {
        expect(utf8Text(bytesOf('Grüße 😀'))).toBe('Grüße 😀');
      });
    });

    describe('On invalid UTF-8, and on a control character (U+0000 to U+001F, U+007F)', () => {
      it('is null', () => {
        expect(utf8Text([0xc3])).toBeNull();
        expect(utf8Text([0xff, 0x41])).toBeNull();
        expect(utf8Text([0x41, 0x00])).toBeNull();
        expect(utf8Text([0x41, 0x1f])).toBeNull();
        expect(utf8Text([0x7f])).toBeNull();
      });
    });
  });

  describe('txtEntries', () => {
    describe('On the recorded ESPHome TXT', () => {
      it('gives its ten keys in order with the first and the last value', () => {
        const got = txtEntries(ESPHOME_TXT);
        expect(got.map((e) => e.key)).toEqual([
          'friendly_name',
          'version',
          'platform',
          'board',
          'network',
          'mac',
          'project_name',
          'project_version',
          'config_hash',
          'api_encryption',
        ]);
        expect(got[0]?.value).toBe('C6 Thread Test');
        expect(got[9]?.value).toBe('Noise_NNpsk0_25519_ChaChaPoly_SHA256');
      });
    });

    describe('On a key-only entry', () => {
      it('gives {key: "at", value: null, bytes: null}', () => {
        expect(txtEntries(ODD_TXT)[0]).toEqual({ key: 'at', value: null, bytes: null });
      });
    });

    describe('On "empty="', () => {
      it('keeps the empty text', () => {
        expect(txtEntries(ODD_TXT).find((e) => e.key === 'empty')).toEqual({
          key: 'empty',
          value: '',
          bytes: [],
        });
      });
    });

    describe('On "=nokey", and on a key that is not printable', () => {
      it('drops the entry', () => {
        expect(txtEntries(ODD_TXT).map((e) => e.key)).toEqual(['at', 'empty', 'name']);
        expect(txtEntries(txt([0x01, 0x3d, 0x31], 'a=1')).map((e) => e.key)).toEqual(['a']);
      });
    });

    describe('On a binary value (xa)', () => {
      it('gives a byte array; hexText of it is "7e287c8b8b140ee6"', () => {
        const xa = txtEntries(MESHCOP_TXT).find((e) => e.key === 'xa');
        expect(Array.isArray(xa?.value)).toBe(true);
        expect(hexText(xa?.value as number[])).toBe('7e287c8b8b140ee6');
        expect(hexText(xa?.bytes as number[])).toBe('7e287c8b8b140ee6');
      });
    });

    describe('On a text value', () => {
      it('keeps its raw bytes too', () => {
        expect(txtEntries(MESHCOP_TXT)[0]).toEqual({ key: 'rv', value: '1', bytes: [0x31] });
      });
    });

    describe('On markup in a value', () => {
      it('keeps it as text', () => {
        expect(txtEntries(ODD_TXT).find((e) => e.key === 'name')?.value).toBe('<b>x</b>');
      });
    });

    describe('On a length that runs past the end', () => {
      it('ends the list after the entries before it', () => {
        const cut = btoa('\x03a=1\x09b=2');
        expect(txtEntries(cut).map((e) => e.key)).toEqual(['a']);
      });
    });

    describe('On "", undefined, null and invalid base64', () => {
      it('is []', () => {
        for (const v of ['', undefined, null, 'AA=A', '@@@@', 'AA==', 'Zm9v!']) {
          expect(txtEntries(v)).toEqual([]);
        }
      });
    });
  });

  describe('txtText, txtInt', () => {
    const entries = txtEntries(txt('a=12', 'b=1.5', 'c=-1', 'd=', 'e=text'));

    describe('On a key with a text value', () => {
      it('gives the text; txtInt gives the number only for digits ("12" yes, "1.5", "-1", "" no)', () => {
        expect(txtText(entries, 'e')).toBe('text');
        expect(txtText(entries, 'b')).toBe('1.5');
        expect(txtInt(entries, 'a')).toBe(12);
        expect(txtInt(entries, 'b')).toBeNull();
        expect(txtInt(entries, 'c')).toBeNull();
        expect(txtInt(entries, 'd')).toBeNull();
      });
    });

    describe('On a key with a binary value, and on a missing key', () => {
      it('is null', () => {
        const meshcop = txtEntries(MESHCOP_TXT);
        expect(txtText(meshcop, 'xa')).toBeNull();
        expect(txtInt(meshcop, 'xa')).toBeNull();
        expect(txtText(meshcop, 'missing')).toBeNull();
        expect(txtInt(meshcop, 'missing')).toBeNull();
      });
    });
  });

  describe('describe', () => {
    describe('On the ESPHome host', () => {
      it('is kind ESPHome with every field of B 4.4 (name, version, board, platform, project, both ports)', () => {
        expect(withoutServices(describeHost(host('c6-thread-test')))).toEqual({
          kind: 'ESPHome',
          name: 'C6 Thread Test',
          version: '2026.7.4',
          board: 'esp32-c6-devkitc-1',
          platform: 'ESP32',
          project: 'esp32otbr.srp-probe',
          projectVersion: '0.1',
          encrypted: true,
          apiPort: 6053,
          webPort: 80,
        });
      });
    });

    describe('On ESPHome without api_encryption, without _http._tcp, without a board', () => {
      it('is not encrypted, webPort null, board null', () => {
        const got = describeHost(
          oneService('_esphomelib._tcp', txt('friendly_name=Plain', 'version=2025.1.0')),
        );
        expect(got).toMatchObject({
          kind: 'ESPHome',
          encrypted: false,
          webPort: null,
          board: null,
        });
      });
    });

    describe('On a Matter host on two fabrics', () => {
      it('gives two {fabric, node}, SII 800, SAI 2000, SAT 4000, ICD null, T from the record that has it', () => {
        expect(withoutServices(describeHost(host('FEF6E5E01729FF7F')))).toEqual({
          kind: 'Matter',
          fabrics: [
            { fabric: 'CAC23A5DA6E7644C', node: '000000000F4B0B5F' },
            { fabric: '3E5D425037C4F971', node: '0000000000000003' },
          ],
          sii: 800,
          sai: 2000,
          sat: 4000,
          icd: null,
          tcp: 0,
          commissionable: null,
        });
      });
    });

    describe('On a Matter host with ICD=1', () => {
      it('has icd 1', () => {
        expect((describeHost(host('A1B2C3D4E5F60718')) as MatterSummary).icd).toBe(1);
      });
    });

    describe('On a commissionable Matter host', () => {
      it('has vendor 4447, product 40961, device type 266, name "Smart Plug" and no fabrics', () => {
        const got = describeHost(host('0E1F2A3B4C5D6E7F')) as MatterSummary;
        expect(got.kind).toBe('Matter');
        expect(got.fabrics).toEqual([]);
        expect(got.commissionable).toEqual({
          vendorId: 4447,
          productId: 40961,
          deviceType: 266,
          deviceName: 'Smart Plug',
        });
      });
    });

    describe('On a HomeKit host', () => {
      it('has its name, model, category "Outlet" and paired true', () => {
        expect(withoutServices(describeHost(host('eve-energy-1a2b')))).toEqual({
          kind: 'HomeKit',
          name: 'Eve Energy 1A2B',
          model: 'Eve Energy 20EBO8301',
          category: 'Outlet',
          paired: true,
        });
      });
    });

    describe('On HomeKit ci 1, 2, 36 and 37, and sf=1', () => {
      it('names the first three, gives null for 37, and paired false', () => {
        const got = [1, 2, 36, 37].map((ci) => {
          const s = describeHost(
            oneService('_hap._udp', txt(`ci=${ci}`, 'sf=1')),
          ) as HomekitSummary;
          return [s.category, s.paired];
        });
        expect(got).toEqual([
          ['Other', false],
          ['Bridge', false],
          ['TV Streaming Stick', false],
          [null, false],
        ]);
      });
    });

    describe('On HomeKit without sf', () => {
      it('has paired null', () => {
        expect((describeHost(oneService('_hap._udp', '')) as HomekitSummary).paired).toBeNull();
      });
    });

    describe('On a meshcop host', () => {
      it('is kind "Border router" with name, vendor, model, Thread version and ext from xa', () => {
        expect(withoutServices(describeHost(host('homeassistant')))).toEqual({
          kind: 'Border router',
          name: 'Home Assistant OpenThread Border Router #0EE6',
          vendor: 'Home Assistant',
          model: 'OpenThread Border Router',
          threadVersion: '1.4.0',
          ext: '7e287c8b8b140ee6',
        });
      });
    });

    describe('On a host with only _trel._udp', () => {
      it('is kind "Border router" with name null', () => {
        expect(describeHost(oneService('_trel._udp', MESHCOP_TXT))).toMatchObject({
          kind: 'Border router',
          name: null,
          ext: '7e287c8b8b140ee6',
        });
      });
    });

    describe('On an unknown service type', () => {
      it('is kind null and lists the service with its port, source and entries', () => {
        expect(describeHost(host('printer'))).toEqual({
          kind: null,
          services: [
            {
              instance: 'Printer',
              type: '_ipp._tcp',
              port: 631,
              source: 26624,
              txtTruncated: false,
              entries: [{ key: 'rp', value: 'ipp/print', bytes: bytesOf('ipp/print') }],
            },
          ],
        });
      });
    });

    describe('On a host with several services', () => {
      it('lists every one, _http._tcp with no entries', () => {
        const got = describeHost(host('c6-thread-test')).services.map((s) => [
          s.type,
          s.port,
          s.entries.length,
        ]);
        expect(got).toEqual([
          ['_esphomelib._tcp', 6053, 10],
          ['_http._tcp', 80, 0],
        ]);
      });
    });

    describe('On a host from older firmware (no txt, no port, no source)', () => {
      it('gets its kind from the type alone, port and source null, and does not throw', () => {
        const got = describeHost({
          name: 'kitchen-plug',
          services: [{ instance: 'kitchen-plug', type: '_matter._tcp' }],
        }) as Summary & MatterSummary;
        expect([got.kind, got.fabrics, got.sii]).toEqual(['Matter', [], null]);
        expect(got.services[0]).toMatchObject({ port: null, source: null, entries: [] });
      });
    });

    describe('On a host without services', () => {
      it('is kind null with an empty list', () => {
        expect(describeHost(host('esp-otbr'))).toEqual({ kind: null, services: [] });
        expect(describeHost({ name: 'x' })).toEqual({ kind: null, services: [] });
      });
    });
  });

  describe('BR_TYPES', () => {
    describe('On import', () => {
      it('is _meshcop._udp and _trel._udp', () => {
        expect(BR_TYPES).toEqual(['_meshcop._udp', '_trel._udp']);
      });
    });
  });

  describe('xaOf', () => {
    const service = (txtData: string) =>
      describeHost(oneService('_meshcop._udp', txtData)).services[0];
    describe('On an 8-byte xa entry', () => {
      it('is its lower-case hex', () => {
        const s = service(txt(withHex('xa=', '7E287C8B8B140EE6')));
        expect(s ? xaOf(s) : 'missing').toBe('7e287c8b8b140ee6');
      });
    });
    describe('On no xa entry, or one of another length', () => {
      it('is null', () => {
        const none = service(txt('rv=1'));
        const short = service(txt(withHex('xa=', '7e28')));
        expect([none ? xaOf(none) : 'missing', short ? xaOf(short) : 'missing']).toEqual([
          null,
          null,
        ]);
      });
    });
  });

  describe('stackInfo', () => {
    describe('On the three recorded strings', () => {
      it('gives Silicon Labs / EFR32 / SL-OpenThread / 2.4.2.0, Espressif / esp32c6 / OpenThread / null, OpenThread / <chip> / OpenThread / null', () => {
        expect([STACK_SL, STACK_ESP, STACK_POSIX].map(stackInfo)).toEqual([
          { vendor: 'Silicon Labs', chip: 'EFR32', sdk: 'SL-OpenThread', version: '2.4.2.0' },
          { vendor: 'Espressif', chip: 'esp32c6', sdk: 'OpenThread', version: null },
          { vendor: 'OpenThread', chip: 'POSIX', sdk: 'OpenThread', version: null },
        ]);
      });
    });

    describe('On an unknown string, "", null, undefined, a number, a string without the second ";"', () => {
      it('is null', () => {
        for (const v of [
          'Vendor/1.0; x; y',
          '',
          null,
          undefined,
          5,
          'SL-OPENTHREAD/2.4.2.0; EFR32',
        ]) {
          expect(stackInfo(v)).toBeNull();
        }
      });
    });
  });

  describe('stackSummary', () => {
    describe('On the Silicon Labs string, and on the Espressif string', () => {
      it('is "Silicon Labs EFR32 · SL-OpenThread 2.4.2.0", and "Espressif esp32c6"', () => {
        expect(stackSummary(STACK_SL)).toBe('Silicon Labs EFR32 · SL-OpenThread 2.4.2.0');
        expect(stackSummary(STACK_ESP)).toBe('Espressif esp32c6');
      });
    });
  });

  describe('infoText', () => {
    describe('On " Eve " and on a value that is no string', () => {
      it('is "Eve" and ""', () => {
        expect(infoText(' Eve ')).toBe('Eve');
        expect(infoText(5)).toBe('');
      });
    });
  });

  describe('vendorOf', () => {
    describe('On vendor_name "RD:Acme", " RD: Acme ", "Acme"', () => {
      it('is "Acme" each time', () => {
        for (const v of ['RD:Acme', ' RD: Acme ', 'Acme']) {
          expect(vendorOf({ vendor_name: v })).toBe('Acme');
        }
      });
    });

    describe('On "RD:", no vendor_name, and no info', () => {
      it('is ""', () => {
        expect(vendorOf({ vendor_name: 'RD:' })).toBe('');
        expect(vendorOf({})).toBe('');
        expect(vendorOf(null)).toBe('');
      });
    });
  });

  describe('infoName', () => {
    describe('On a vendor and a model', () => {
      it('is "<vendor> <model>"; "RD:Acme" and "Lamp" give "Acme Lamp"', () => {
        expect(
          infoName({ vendor_name: 'Home Assistant', vendor_model: 'OpenThread Border Router' }),
        ).toBe('Home Assistant OpenThread Border Router');
        expect(infoName({ vendor_name: 'RD:Acme', vendor_model: 'Lamp' })).toBe('Acme Lamp');
      });
    });

    describe('On a vendor only, "RD:" only, a model only, null, an info without strings', () => {
      it('is null', () => {
        expect(infoName({ vendor_name: 'Acme' })).toBeNull();
        expect(infoName({ vendor_name: 'RD:', vendor_model: 'Lamp' })).toBeNull();
        expect(infoName({ vendor_model: 'Lamp' })).toBeNull();
        expect(infoName(null)).toBeNull();
        expect(infoName({ state: 'no_answer' })).toBeNull();
      });
    });
  });

  describe('appUrl', () => {
    describe('On "https://…" and "HTTP://…"', () => {
      it('is the URL', () => {
        expect(appUrl('https://example.com/app')).toBe('https://example.com/app');
        expect(appUrl('HTTP://EXAMPLE.COM')).toBe('HTTP://EXAMPLE.COM');
      });
    });

    describe('On "javascript:…", "data:…", no scheme, "", null, a leading space, a space inside', () => {
      it('is null', () => {
        for (const v of [
          'javascript:alert(1)',
          'data:text/html,<b>x</b>',
          'example.com',
          '',
          null,
          ' https://example.com',
          'https://example.com/a b',
        ]) {
          expect(appUrl(v)).toBeNull();
        }
      });
    });
  });

  describe('hardwareText', () => {
    describe('On a vendor and a model', () => {
      it('is "<vendor> <model>"', () => {
        expect(
          hardwareText(
            info({
              vendor_name: 'Eve Systems',
              vendor_model: 'Eve Energy',
              thread_stack_version: STACK_SL,
            }),
          ),
        ).toBe('Eve Systems Eve Energy');
      });
    });

    describe('On a lone vendor, and on a lone model, with a known stack', () => {
      it('is "Eve Systems · Silicon Labs EFR32 · SL-OpenThread 2.4.2.0", and "Eve Model · …"', () => {
        expect(
          hardwareText(info({ vendor_name: 'Eve Systems', thread_stack_version: STACK_SL })),
        ).toBe('Eve Systems · Silicon Labs EFR32 · SL-OpenThread 2.4.2.0');
        expect(
          hardwareText(info({ vendor_model: 'Eve Model', thread_stack_version: STACK_SL })),
        ).toBe('Eve Model · Silicon Labs EFR32 · SL-OpenThread 2.4.2.0');
      });
    });

    describe('On only a known stack string', () => {
      it('is the stack summary', () => {
        expect(hardwareText(info({ thread_stack_version: STACK_SL }))).toBe(
          'Silicon Labs EFR32 · SL-OpenThread 2.4.2.0',
        );
      });
    });

    describe('On vendor "RD:" and an Espressif stack', () => {
      it('is "Espressif esp32c6"', () => {
        expect(hardwareText(info({ vendor_name: 'RD:', thread_stack_version: STACK_ESP }))).toBe(
          'Espressif esp32c6',
        );
      });
    });

    describe('On nothing known', () => {
      it('is null', () => {
        expect(hardwareText(info({ thread_stack_version: 'Vendor/1.0; x; y' }))).toBeNull();
        expect(hardwareText(info({}))).toBeNull();
        expect(hardwareText(null)).toBeNull();
      });
    });
  });

  describe('msText', () => {
    describe('On 800, 2000, 2500', () => {
      it('is "800 ms", "2 s", "2.5 s"', () => {
        expect([800, 2000, 2500].map(msText)).toEqual(['800 ms', '2 s', '2.5 s']);
      });
    });
  });

  describe('kindLine', () => {
    describe('On the four kinds', () => {
      it('is "ESPHome 2026.7.4 · esp32-c6-devkitc-1", "Matter · 2 fabrics", "HomeKit · Outlet · paired", "Border router · Home Assistant · Thread 1.4.0"', () => {
        const got = ['c6-thread-test', 'FEF6E5E01729FF7F', 'eve-energy-1a2b', 'homeassistant'].map(
          (n) => kindLine(describeHost(host(n)), null),
        );
        expect(got).toEqual([
          'ESPHome 2026.7.4 · esp32-c6-devkitc-1',
          'Matter · 2 fabrics',
          'HomeKit · Outlet · paired',
          'Border router · Home Assistant · Thread 1.4.0',
        ]);
      });
    });

    describe('On a commissionable Matter device without fabrics', () => {
      it('is "Matter · pairing mode"', () => {
        expect(kindLine(describeHost(host('0E1F2A3B4C5D6E7F')), null)).toBe(
          'Matter · pairing mode',
        );
      });
    });

    describe('On HomeKit without sf', () => {
      it('says nothing about pairing', () => {
        const s = describeHost({ name: 'h', services: [svc('Lamp', '_hap._udp', 1, 1, '')] });
        expect(kindLine(s, null)).toBe('HomeKit');
      });
    });

    describe('On no kind and a device with a known stack', () => {
      it('is "Silicon Labs EFR32" or "Espressif esp32c6"', () => {
        const none = describeHost(host('printer'));
        expect(kindLine(none, withStack(STACK_SL))).toBe('Silicon Labs EFR32');
        expect(kindLine(null, withStack(STACK_ESP))).toBe('Espressif esp32c6');
      });
    });

    describe('On no kind and an unknown stack, no info, or no device', () => {
      it('is ""', () => {
        const none = describeHost(host('printer'));
        expect(kindLine(none, withStack('Vendor/1.0; x; y'))).toBe('');
        expect(kindLine(none, dev('r1', 0x400, 'aa', []))).toBe('');
        expect(kindLine(none, null)).toBe('');
        expect(kindLine(null, null)).toBe('');
      });
    });
  });

  describe('deviceText', () => {
    const esphome = (lines: string[]) =>
      describeHost(oneService('_esphomelib._tcp', txt(...lines)));

    describe('On the ESPHome summary', () => {
      it('is "ESPHome 2026.7.4 on esp32-c6-devkitc-1 (ESP32)"; the platform shows only with a board', () => {
        expect(deviceText(describeHost(host('c6-thread-test')))).toBe(
          'ESPHome 2026.7.4 on esp32-c6-devkitc-1 (ESP32)',
        );
        expect(deviceText(esphome(['version=1.0', 'platform=ESP32']))).toBe('ESPHome 1.0');
        expect(deviceText(esphome(['board=b1']))).toBe('ESPHome on b1');
      });
    });

    describe('On Matter with two fabrics, commissionable only, neither', () => {
      it('is "Matter, paired with 2 controllers", "Matter, in pairing mode", "Matter"', () => {
        expect(deviceText(describeHost(host('FEF6E5E01729FF7F')))).toBe(
          'Matter, paired with 2 controllers',
        );
        expect(deviceText(describeHost(host('0E1F2A3B4C5D6E7F')))).toBe('Matter, in pairing mode');
        expect(deviceText(describeHost(oneService('_matter._tcp')))).toBe('Matter');
      });
    });

    describe('On HomeKit', () => {
      it('is "HomeKit Outlet", the model and "paired" joined by ", "', () => {
        expect(deviceText(describeHost(host('eve-energy-1a2b')))).toBe(
          'HomeKit Outlet, Eve Energy 20EBO8301, paired',
        );
      });
    });

    describe('On a border router', () => {
      it('is "Home Assistant · OpenThread Border Router · Thread 1.4.0"', () => {
        expect(deviceText(describeHost(host('homeassistant')))).toBe(
          'Home Assistant · OpenThread Border Router · Thread 1.4.0',
        );
      });
    });

    describe('On no kind', () => {
      it('is ""', () => {
        expect(deviceText(describeHost(host('printer')))).toBe('');
        expect(deviceText(null)).toBe('');
      });
    });
  });

  describe('timingText', () => {
    describe('On SII 800, SAI 2000, SAT 4000', () => {
      it('is "800 ms idle, 2 s active, active for 4 s after traffic"', () => {
        expect(timingText(describeHost(host('FEF6E5E01729FF7F')))).toBe(
          '800 ms idle, 2 s active, active for 4 s after traffic',
        );
      });
    });

    describe('On none known', () => {
      it('is ""', () => {
        expect(timingText(describeHost(oneService('_matter._tcp')))).toBe('');
        expect(timingText(describeHost(host('printer')))).toBe('');
        expect(timingText(null)).toBe('');
      });
    });
  });

  describe('omrAddress', () => {
    const net = {
      mesh_local_prefix: 'fdde:ad00:beef::/64',
      omr_prefixes: ['fd87:9b49:8264:1::/64'],
    };

    describe('On addresses with one under an OMR prefix', () => {
      it('gives the first such, skipping mesh-local and link-local ones', () => {
        expect(
          omrAddress(
            ['fdde:ad00:beef::1', 'fe80::1', 'fd87:9b49:8264:1::7', 'fd87:9b49:8264:1::8'],
            net,
          ),
        ).toBe('fd87:9b49:8264:1::7');
      });
    });

    describe('On no match, no prefixes, no addresses', () => {
      it('is null', () => {
        expect(omrAddress(['fdde:ad00:beef::1'], net)).toBeNull();
        expect(omrAddress(['fd87:9b49:8264:1::7'], {})).toBeNull();
        expect(omrAddress(['fd87:9b49:8264:1::7'], null)).toBeNull();
        expect(omrAddress([], net)).toBeNull();
      });
    });
  });
});
