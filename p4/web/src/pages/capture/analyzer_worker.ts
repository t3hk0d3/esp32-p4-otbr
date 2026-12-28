// The only place where Wiregasm's code runs: a worker inside the sealed frame (analyzer_client.ts).

import type {
  FrameDetail,
  FrameField,
  RowsAnswer,
  WiregasmField,
  WiregasmList,
  WiregasmModule,
  WiregasmSession,
  WorkerRequest,
  WorkerScope,
} from './analyzer_types';

/**
 * Answers requests with Wiregasm. The frame gets this function as its source text, so it must hold everything it
 * needs: no imports other than types, and nothing from the rest of this file.
 */
export function analyzerWorker(scope: WorkerScope): void {
  const SETTINGS = '/home/web_user/.config/wireshark/';
  const CAPTURE = '/uploads/capture.pcap';
  // The first six are the page's columns. "Encrypted" has a mark where the page's filter "Not decrypted" matches
  // (filters.ts). The others name the frames that taught Wireshark this frame's sender
  // address and Zigbee keys, and the pieces of a split packet.
  const NOT_DECRYPTED =
    '(wpan.decrypt_error && wpan.frame_type != 2) || (mle && !mle.cmd) || zbee_sec.encrypted_payload';
  const COLUMNS = [
    ['No.', '%m'],
    ['Source', '%s'],
    ['Destination', '%d'],
    ['Protocol', '%p'],
    ['RSSI', '%Cus:wpan-tap.rss'],
    ['Info', '%i'],
    ['Address origin', '%Cus:wpan.src64.origin'],
    ['Key origin', '%Cus:zbee.sec.key.origin'],
    ['Pieces', '%Cus:6lowpan.fragment'],
    ['Encrypted', `%Cus:${NOT_DECRYPTED}`],
  ];
  const [ADDRESS_ORIGIN, KEY_ORIGIN, PIECES, ENCRYPTED] = [6, 7, 8, 9];
  /** Wireshark's code for a file that ends within a frame. What came before is open. */
  const CUT_SHORT = -12;

  let wiregasm: WiregasmModule;
  let session: WiregasmSession | null = null;

  /** Reads a list and frees it: Wiregasm's memory grows by every list that is not freed. */
  function take<T, R>(list: WiregasmList<T>, read: (item: T) => R): R[] {
    const out: R[] = [];
    for (let i = 0; i < list.size(); i++) out.push(read(list.get(i)));
    list.delete();
    return out;
  }

  const inflate = (gz: ArrayBuffer) =>
    new Response(
      new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip')),
    ).arrayBuffer();

  async function start({ files, setup }: Extract<WorkerRequest, { op: 'start' }>) {
    const script = URL.createObjectURL(new Blob([files.js], { type: 'text/javascript' }));
    scope.importScripts(script);
    URL.revokeObjectURL(script);
    if (!scope.loadWiregasm) throw new Error('the analyzer has no loadWiregasm');
    const [wasmBinary, data] = await Promise.all([inflate(files.wasmGz), inflate(files.dataGz)]);
    const quiet = () => {};
    wiregasm = await scope.loadWiregasm({
      wasmBinary,
      getPreloadedPackage: () => data,
      handleStatus: quiet,
      handleError: quiet,
      print: quiet,
      printErr: quiet,
    });
    // Wireshark reads these files in init() and never again.
    wiregasm.FS.mkdirTree(SETTINGS);
    for (const [name, text] of Object.entries(setup.keyFiles))
      wiregasm.FS.writeFile(SETTINGS + name, text);
    const format = COLUMNS.map((column) => column.map((text) => `"${text}"`).join(',')).join(',');
    wiregasm.FS.writeFile(`${SETTINGS}preferences`, `gui.column.format: ${format}\n`);
    if (!wiregasm.init()) throw new Error('Wireshark did not start');
    const preferences = [
      ['coap', 'udp.port', '5683,61631'],
      ['dns', 'udp.port', '53,53535-53554'],
      ...(setup.meshLocalPrefix ? [['6lowpan', 'context0', setup.meshLocalPrefix]] : []),
    ] as [string, string, string][];
    for (const [module, name, value] of preferences) {
      const { code, error } = wiregasm.setPref(module, name, value);
      if (code !== 0) throw new Error(`${module}.${name}: ${error || code}`);
    }
    wiregasm.applyPreferences();
    return wiregasm.wiresharkVersion();
  }

  function open(): number {
    session?.delete();
    session = new wiregasm.DissectSession(CAPTURE);
    const { code, error, summary } = session.load();
    if (code !== 0 && code !== CUT_SHORT) throw new Error(error || `file not opened (${code})`);
    return summary.packet_count;
  }

  function opened(): WiregasmSession {
    if (!session) throw new Error('no file is open');
    return session;
  }

  /** The matching frames, each as its number and its columns. `limit` must not be 0 unless all are wanted. */
  function find(filter: string, skip: number, limit: number) {
    const answer = opened().getFrames(filter, skip, limit);
    const found = take(answer.frames, (f) => ({
      number: f.number,
      columns: take(f.columns, (text) => text),
    }));
    return { matched: answer.matched, found };
  }

  function rows(filter: string, from: number | 'end', count: number): RowsAnswer {
    let first = from === 'end' ? 0 : from;
    let answer = find(filter, first, Math.max(count, 1));
    if (from === 'end' && answer.matched > count) {
      first = answer.matched - count;
      if (count > 0) answer = find(filter, first, count);
    }
    return {
      matched: answer.matched,
      from: first,
      rows: answer.found.slice(0, count).map(({ number, columns }) => ({
        number,
        source: columns[1] ?? '',
        destination: columns[2] ?? '',
        protocol: columns[3] ?? '',
        rssi: columns[4] ?? '',
        info: columns[5] ?? '',
        encrypted: Boolean(columns[ENCRYPTED]),
      })),
    };
  }

  /** Frame numbers of a column such as `4,5`, up to a limit. */
  const numbersIn = (cell: string | undefined, upTo: number) =>
    (cell ?? '')
      .split(',')
      .map(Number)
      .filter((n) => Number.isInteger(n) && n > 0 && n <= upTo);

  function origins(upTo: number): number[] {
    const taught = ['wpan.src64.origin', 'zbee.sec.key.origin']
      .map((field) => `(${field} && ${field} <= ${upTo})`)
      .join(' || ');
    const teaching = new Set(
      find(taught, 0, 0).found.flatMap(({ columns }) => [
        ...numbersIn(columns[ADDRESS_ORIGIN], upTo),
        ...numbersIn(columns[KEY_ORIGIN], upTo),
      ]),
    );
    if (teaching.size > 0) {
      const split = `6lowpan.fragment && frame.number in {${[...teaching].join(', ')}}`;
      for (const { columns } of find(split, 0, 0).found)
        for (const piece of numbersIn(columns[PIECES], upTo)) teaching.add(piece);
    }
    return [...teaching].sort((a, b) => a - b);
  }

  const toField = (field: WiregasmField): FrameField => ({
    label: field.label,
    start: field.start,
    length: field.length,
    view: field.data_source_idx,
    // Texts name other frames in many ways; the filter of such a field always ends in "== 6".
    reference:
      field.type === 'framenum' ? Number(/== (\d+)$/.exec(field.filter)?.[1] ?? 0) || null : null,
    filter: field.filter,
    children: take(field.tree, toField),
  });

  function frame(number: number): FrameDetail {
    const answer = opened().getFrame(number);
    answer.comments.delete();
    take(answer.follow, (list) => list.delete());
    const views = take(answer.data_sources, ({ name, data }) => ({
      name,
      bytes: Uint8Array.from(atob(data), (c) => c.charCodeAt(0)),
    }));
    const fields = take(answer.tree, toField);
    // Every key that did not fit leaves a view with its useless result. No field is in such a view.
    const used = new Set([0]);
    const eachField = (list: FrameField[], visit: (field: FrameField) => void) => {
      for (const field of list) {
        visit(field);
        eachField(field.children, visit);
      }
    };
    eachField(fields, (field) => used.add(field.view));
    const kept = views.flatMap((_, i) => (used.has(i) ? [i] : []));
    eachField(fields, (field) => {
      field.view = kept.indexOf(field.view);
    });
    return { number: answer.number, views: views.filter((_, i) => used.has(i)), fields };
  }

  function run(request: WorkerRequest): unknown {
    switch (request.op) {
      case 'start':
        return start(request);
      case 'replace':
        wiregasm.FS.writeFile(CAPTURE, request.file);
        return open();
      case 'append':
        wiregasm.FS.writeFile(CAPTURE, request.frames, { flags: 'a' });
        return open();
      case 'rows':
        return rows(request.filter, request.from, request.count);
      case 'checkFilter': {
        const { ok, error } = wiregasm.checkFilter(request.text);
        return ok ? null : error;
      }
      case 'origins':
        return origins(request.upTo);
      case 'frame':
        return frame(request.number);
    }
  }

  scope.onmessage = async ({ data }) => {
    try {
      scope.postMessage({ id: data.id, value: await run(data) });
    } catch (e) {
      scope.postMessage({ id: data.id, error: e instanceof Error ? e.message : String(e) });
    }
  };
}
