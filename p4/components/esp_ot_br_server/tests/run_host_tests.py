#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
# SPDX-License-Identifier: Apache-2.0
"""Exercise the ESP-native C REST sections with deterministic SDK stubs."""
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
IDF = Path(os.environ['IDF_PATH'])
OT = IDF / 'components/openthread/openthread/include'


def run(args, **kwargs):
    subprocess.run([str(arg) for arg in args], check=True, **kwargs)


def functions(node, result):
    if node.get('kind') == 'FunctionDecl' and node.get('name', '').startswith('ot'):
        result[node['name']] = node
    for child in node.get('inner', []):
        functions(child, result)


def use_cjson(path):
    print(f'Using cJSON sources: {path}', flush=True)
    return path


def cjson_dir():
    candidates = [IDF / 'components/json/cJSON']
    managed = ROOT.parents[1] / 'examples/basic_thread_border_router/managed_components'
    candidates.extend(sorted(managed.glob('*cjson/cJSON')))
    if os.environ.get('CJSON_PATH'):
        candidates.append(Path(os.environ['CJSON_PATH']))
    for path in candidates:
        if (path / 'cJSON.c').is_file():
            return use_cjson(path)
    raise SystemExit(
        'cJSON sources not found. Use ESP-IDF components/json/cJSON, build '
        'examples/basic_thread_border_router so managed_components is populated, or set '
        'CJSON_PATH to the directory that contains cJSON.c.'
    )


def main():
    api = (ROOT / 'src/esp_br_web_api.c').read_text()
    web = (ROOT / 'src/esp_br_web.c').read_text()
    web_full = web
    base = (ROOT / 'src/esp_br_web_base.c').read_text()
    header = (ROOT / 'private_include/esp_br_web_api.h').read_text()
    state = api[api.index('static const char s_ot_state'):api.index('/*------', api.index('static const char s_ot_state'))]
    epskc = api[api.index('static const char *epskc_state_to_string'):api.index('/**', api.index('static const char *epskc_state_to_string'))]
    # The /topology collector too (patch 17): the TLV-1 guard of its answer callback is tested through it.
    collector = api[api.index('static thread_diagnosticTlv_set_t *s_diagnosticTlv_set'):api.index('static thread_node_information_t get_openthread_node_information')]
    collect_start = api.index('thread_diagnosticTlv_set_t *handle_ot_resource_network_diagnostics_collect(void)')
    collector += api[collect_start:api.index('/*------', collect_start)]
    api = state + epskc + 'static SemaphoreHandle_t s_diagnostic_semaphore;\n' + collector + api[api.index('#define THREAD_REST_COLLECTION_LIMIT'):]
    web = web[web.index('#define THREAD_REST_MAX_BODY'):web.index('/*-----------------------------------------------------\nNote: Http Server WEB-GUI API')]
    topology_base = base[base.index('esp_err_t initialize_thread_diagnosticTlv_list'):base.index('cJSON *Timestamp2Json')]
    base = base[base.index('cJSON *Timestamp2Json'):base.index('                       Set Thread dataset')]
    base = base[:base.rfind('/*------')]
    header = header[header.index('/** Internal Thread REST contract'):header.index('/*---------------------------------------------------------------------\n            ESP Thread Border Router Wer Server REST API')]
    base_header = (ROOT / 'private_include/esp_br_web_base.h').read_text()
    topology_types = '#define RLOC_STRING_MAX_SIZE 7\n' + base_header[base_header.index('typedef struct thread_diagnosticTlv_list {'):base_header.index('} thread_node_information_t;') + len('} thread_node_information_t;')]
    headers = set(re.findall(r'#include [<"](openthread/[^">]+)[">]', (ROOT / 'tests/host_platform.h').read_text()))
    with tempfile.TemporaryDirectory(prefix='esp-native-rest-tests-') as directory:
        directory = Path(directory)
        declarations = directory / 'declarations.cpp'
        declarations.write_text(''.join(f'#include <{h}>\n' for h in sorted(headers)))
        ast_path = directory / 'ast.json'
        with ast_path.open('w') as output:
            run(['clang++', '-I', OT, '-Xclang', '-ast-dump=json', '-fsyntax-only', declarations], stdout=output)
        table = {}
        functions(json.loads(ast_path.read_text()), table)
        # host_platform.c too: its netdiag_mux_send_get stub (patch 17) forwards to the mocked otThreadSendDiagnosticGet.
        platform = (ROOT / 'tests/host_platform.c').read_text()
        used = set(re.findall(r'\bot[A-Z]\w*\b', api + web + base + topology_base + platform))
        mocks = '#include "host_platform.h"\n#include <string.h>\n'
        mocks += (ROOT / 'tests/openthread_mock.inc').read_text()
        custom = json.loads((ROOT / 'tests/mock_functions.json').read_text())
        for name in sorted(used & table.keys()):
            node = table[name]
            result = node['type']['qualType'].split('(', 1)[0].strip()
            params = [c for c in node.get('inner', []) if c.get('kind') == 'ParmVarDecl']  # codespell:ignore ParmVarDecl
            signature = ', '.join(f'{p["type"]["qualType"]} p{i}' for i, p in enumerate(params))
            if name in custom:
                body = custom[name]
            elif result == 'void':
                body = ''
            elif result == 'otError':
                body = 'return OT_ERROR_NOT_FOUND;'
            elif '*' in result:
                pointee = result.replace('*', '').replace('const', '').strip()
                body = 'return NULL;' if pointee.startswith('otMeshDiag') or pointee in {'otMessage', 'otInstance'} else f'static {pointee} value; return &value;'
            else:
                body = 'return 0;'
            mocks += f'{result} {name}({signature}) {{ {body} }}\n'
        (directory / 'openthread_mock.c').write_text(mocks)
        (directory / 'rest_api.inc').write_text(header + '\n' + topology_types + '\n' + topology_base + '\n' + base + '\n' + api)
        # Definitions the slice needs from before it (route slot counts, the patch 12 gate macro) are taken from the source.
        slot_defines = re.findall(r'^#define REST_(?:PATH_COUNT|METHOD_COUNT|ROUTE_SLOTS)\b.*$', web_full, re.M)
        gate = re.search(r'#define NETCFG_GATE\(.*?while \(0\)', web_full, re.S).group(0)
        # The server's close hook (patch 61) stands before the slice too.
        close_hook = re.search(r'static void close_socket\(.*?^}', web_full, re.M | re.S).group(0)
        # The sender of /topology and /diagnostics stands behind it.
        stream = re.search(r'static esp_err_t stream_diagnostic_set\(.*?^}', web_full, re.M | re.S).group(0)
        (directory / 'rest_web.inc').write_text('\n'.join([*slot_defines, gate, close_hook, web, stream]))
        cjson = cjson_dir()
        flags = ['-std=gnu11', '-O1', '-g', '-fsanitize=address,undefined', '-fno-omit-frame-pointer',
                 '-I', ROOT / 'tests', '-I', directory, '-I', OT, '-I', cjson,
                 '-I', ROOT / 'private_include', '-I', ROOT.parent / 'br_core/include']
        binary = directory / 'test_rest'
        run(['gcc', *flags, ROOT / 'tests/test_rest.c', ROOT / 'tests/host_platform.c',
             directory / 'openthread_mock.c', ROOT / 'src/esp_br_guard.c', cjson / 'cJSON.c', '-lm', '-o', binary])
        run([binary])


if __name__ == '__main__':
    main()
