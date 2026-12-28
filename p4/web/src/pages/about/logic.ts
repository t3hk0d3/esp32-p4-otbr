// What the About page shows: ported from the old About page's script. Status wins over the Thread GUI's properties for the
// fields both give; every missing value is "-".

import type { DeviceNames, DeviceStatus, GetProperties } from '../../api/types';

const DASH = '-';

export type AboutGroup = { group: string; rows: { label: string; value: string }[] };

/** The bundled runtime components and their licence (NOTICE). */
export const LICENCES = [
  { name: 'Preact', licence: 'MIT' },
  { name: '@preact/signals', licence: 'MIT' },
  { name: 'preact-iso', licence: 'MIT' },
  { name: 'IBM Plex Sans', licence: 'SIL OFL 1.1' },
];

/** Not in the bundle: the browser loads it from a CDN when Packet capture asks for it (NOTICE). */
export const LOADED_LICENCES = [
  { name: 'Wiregasm 2.1.0 (Wireshark)', licence: 'GPL-2.0-or-later' },
];

function rcpText(installed: string | null | undefined): string | null {
  if (installed === undefined) return null;
  if (installed === null) return 'unknown';
  return installed === '' ? 'none installed' : installed;
}

function baseImage(s: DeviceStatus | null): string {
  const j = s?.jumper;
  if (!j) return DASH;
  if (j.base_installed) return j.base_installed;
  return j.base_expected ? `unknown (expected ${j.base_expected})` : DASH;
}

export function aboutRows(
  props: GetProperties | null,
  status: DeviceStatus | null,
  names: Pick<DeviceNames, 'hostname_live'> | null,
): AboutGroup[] {
  const p = props?.result ?? {};
  const prop = (key: string) => p[key] || DASH;
  return [
    {
      group: 'Border Router',
      rows: [
        { label: 'App version', value: status?.app?.version || prop('App:Version') },
        { label: 'Project', value: prop('App:ProjectName') },
        { label: 'Compiled', value: prop('App:CompileTime') },
        { label: 'mDNS name', value: names?.hostname_live ? `${names.hostname_live}.local` : DASH },
      ],
    },
    { group: 'ESP-IDF', rows: [{ label: 'Version', value: prop('IDF:Version') }] },
    {
      group: 'OpenThread',
      rows: [
        { label: 'Version', value: prop('OpenThread:Version') },
        { label: 'API version', value: prop('OpenThread:Version API') },
      ],
    },
    {
      group: 'Radio Co-Processor',
      rows: [
        { label: 'Version', value: rcpText(status?.rcp?.installed) ?? prop('RCP:Version') },
        { label: 'Base image', value: baseImage(status) },
        { label: 'IEEE EUI-64', value: prop('RCP:EUI64') },
      ],
    },
  ];
}
