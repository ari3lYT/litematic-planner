"""Exercise collection scopes through HTTP using an isolated temporary database."""
import json
import sys
import tempfile
import threading
import urllib.error
import urllib.request
from pathlib import Path

import app
from nbtlib import Compound, Int, List, String


with tempfile.TemporaryDirectory(prefix='litematic-prefill-check-') as folder:
    app.DB_PATH = Path(folder) / 'planner.sqlite3'
    app.SCHEMATIC_DIR = Path(folder) / 'schematics'
    app.SCHEMATIC_DIR.mkdir()
    app.init_db()
    vec = lambda x, y, z: Compound(dict(zip('xyz', map(Int, (x, y, z)))))
    item = lambda name, count, slot, **extra: Compound({'id': String(name), 'Count': Int(count), 'Slot': Int(slot), **extra})
    schematic = app.nbtlib.File({
        'Version': Int(6), 'MinecraftDataVersion': Int(3700), 'Metadata': Compound(),
        'Regions': Compound({'r': Compound({
            'Size': vec(11, 1, 1), 'Position': vec(0, 0, 0),
            'BlockStatePalette': List[Compound]([Compound({'Name': String('minecraft:stone')}), Compound({'Name': String('minecraft:chest')})]),
            'BlockStates': app.schematic_editor.encode(app.schematic_editor.np.array([0] * 10 + [1]), 2),
            'TileEntities': List[Compound]([Compound({'id': String('minecraft:chest'), 'x': Int(10), 'y': Int(0), 'z': Int(0), 'Items': List[Compound]([
                item('minecraft:stone', 4, 0), item('minecraft:stone', 6, 1),
                item('minecraft:potion', 1, 2, tag=Compound({'Potion': String('minecraft:healing'), 'Custom': Int(1)})),
                item('minecraft:potion', 2, 3, tag=Compound({'Potion': String('minecraft:strength')})),
                item('minecraft:potion', 1, 4, tag=Compound({'Custom': Int(1), 'Potion': String('minecraft:healing')})),
            ])})]),
        })}),
    })
    source = app.schematic_editor.write_schematic(schematic)
    shifted = app.schematic_editor.read_schematic(source)
    region = shifted['Regions']['r']
    region['Size'] = vec(-11, 1, 1)
    region['Position'] = vec(100, -7, 30)
    region['TileEntities'][0]['x'] = Int(3)
    region['BlockStates'] = app.schematic_editor.encode(app.schematic_editor.np.array([0] * 3 + [1] + [0] * 7), 2)
    shifted_preview = app.schematic_editor.preview(shifted, app.clean_name)
    assert shifted_preview['containers'][0]['schematic_position'] == [93, -7, 30]
    chest_palette = next(index for index, entry in enumerate(shifted_preview['palette']) if entry['id'] == 'minecraft:chest')
    assert next(voxel[:3] for voxel in shifted_preview['voxels'] if voxel[3] == chest_palette) == [93, -7, 30]
    app.schematic_editor.edit_schematic(shifted, {'rules': [{'source': 'minecraft:chest', 'target': 'minecraft:stone'}]})
    assert not shifted['Regions']['r']['TileEntities'], 'negative region sizes must remove replaced block entities at their container coordinates'
    (app.SCHEMATIC_DIR / 'check.litematic').write_bytes(source)
    with app.db() as conn:
        conn.execute("INSERT INTO projects(id,title,filename,total_blocks,created_at,key_hash,short_code) VALUES('check','Check','check.litematic',11,0,?,'CHECK')", (app.token_hash('fixturekeyfortest00000000'),))
        conn.executemany("INSERT INTO materials(project_id,block_id,label,category,required) VALUES('check',?,?,?,?)", [('minecraft:stone', 'Камень', 'Строительные блоки', 10), ('minecraft:chest', 'Сундук', 'Функциональные блоки', 1)])
        app.insert_schematic_containers(conn, 'check', app.schematic_editor.preview(schematic, app.clean_name))
    app.init_db()
    app.App.log_message = lambda *args: None
    server = app.PlannerServer(('127.0.0.1', 0), app.App)
    worker = threading.Thread(target=server.serve_forever, daemon=True)
    worker.start()
    base = f'http://127.0.0.1:{server.server_port}/api/'
    with urllib.request.urlopen(base.replace('/api/', '/assets/prefill-guide.js')) as response:
        assert 'javascript' in response.headers['Content-Type']
        assert b'const prefillGuide' in response.read(), 'the guide script must be served as JavaScript, not the HTML fallback'
    if '--serve-ui' in sys.argv:
        print(f'UI fixture on port {server.server_port}: /#p=check&k=fixturekeyfortest00000000', flush=True)
        threading.Event().wait()

    def request(path, data=None, status=200):
        req = urllib.request.Request(base + path, headers={'X-Collection-Key': 'fixturekeyfortest00000000', 'Content-Type': 'application/json'}, data=None if data is None else json.dumps(data).encode())
        try:
            response = urllib.request.urlopen(req)
        except urllib.error.HTTPError as error:
            response = error
        body = json.loads(response.read())
        assert response.code == status, (path, response.code, body)
        return body

    state = lambda: request('state?project=check')
    auth = {'project_id': 'check', **request('join', {'project_id': 'check', 'nickname': 'Check'})}
    initial = state()
    assert initial['project']['schematic_version']
    assert len(initial['materials']) == 2
    assert len(initial['prefill_materials']) == 3, 'NBT variants must remain distinct; key order must not create duplicates'
    assert all(m['stack_size'] == 1 for m in initial['prefill_materials'] if m['block_id'] == 'minecraft:potion')
    stone = next(m for m in initial['prefill_materials'] if m['block_id'] == 'minecraft:stone')
    build_stone = next(m for m in initial['materials'] if m['block_id'] == 'minecraft:stone')
    assert stone['id'] != build_stone['id'] and stone['required'] == 10
    mid = stone['id']
    prefill = lambda: next(m for m in state()['prefill_materials'] if m['id'] == mid)

    request('reserve', {**auth, 'material_id': mid, 'quantity': 6}, status=201)
    request('reserve', {**auth, 'material_id': mid, 'quantity': 5}, status=400)
    reserved = next(r for r in state()['reservations'] if r['material_id'] == mid and r['status'] == 'active')
    request('collect', {**auth, 'material_id': mid, 'quantity': 2})
    delivery = request('deliver', {**auth, 'reservation_id': reserved['id'], 'quantity': 3})
    assert (prefill()['delivered'], prefill()['reserved']) == (5, 3)
    assert all(m['delivered'] == 0 for m in state()['materials'])
    assert all(t['filled'] == 0 for t in state()['container_fill'])
    cancellation = request('cancel', {**auth, 'reservation_id': reserved['id']})
    assert prefill()['reserved'] == 0
    request('undo', {**auth, 'change_id': cancellation['change_id']})
    request('undo', {**auth, 'change_id': delivery['change_id']})
    assert (prefill()['delivered'], prefill()['reserved']) == (2, 6)
    fill_task = next(t for t in state()['container_fill'] if t['item_id'] == 'minecraft:stone')
    request('container-fill', {'project_id': 'check', 'task_id': fill_task['id'], 'filled': 1})
    assert prefill()['delivered'] == 2, 'placing and gathering must have separate progress'
    app.init_db()
    assert (prefill()['delivered'], prefill()['reserved']) == (2, 6), 'restart must preserve progress'

    rules = [{'source_id': build_stone['id'], 'target_block_id': 'minecraft:dirt', 'quantity': 2}]
    plan = request('replace-preview', {'project_id': 'check', 'rules': rules})
    assert plan['total_required'] == 11, 'schematic replacements must only count construction materials'
    request('replace-preview', {'project_id': 'check', 'rules': [{**rules[0], 'source_id': mid}]}, status=400)
    replacement = request('replace', {**auth, 'rules': rules, 'revision': plan['revision']})
    assert replacement['schematic_saved']
    assert state()['project']['schematic_version'] != initial['project']['schematic_version']
    assert prefill()['required'] == 10 and state()['project']['total_blocks'] == 11
    request('undo', {**auth, 'change_id': replacement['change_id']})
    assert (app.SCHEMATIC_DIR / 'check.litematic').read_bytes() == source
    assert next(t for t in state()['container_fill'] if t['id'] == fill_task['id'])['filled'] == 1

    chest = next(m for m in state()['materials'] if m['block_id'] == 'minecraft:chest')
    rules = [{'source_id': chest['id'], 'target_block_id': 'minecraft:stone', 'quantity': 1}]
    plan = request('replace-preview', {'project_id': 'check', 'rules': rules})
    replacement = request('replace', {**auth, 'rules': rules, 'revision': plan['revision']})
    assert prefill()['required'] == 0 and prefill()['reserved'] == 0 and prefill()['delivered'] == 2
    assert next(c for c in state()['changes'] if c['id'] == replacement['change_id'])['can_undo']
    request('undo', {**auth, 'change_id': replacement['change_id']})
    assert (prefill()['required'], prefill()['delivered'], prefill()['reserved']) == (10, 2, 6)
    assert next(t for t in state()['container_fill'] if t['id'] == fill_task['id'])['filled'] == 1
    request('close', {'project_id': 'check', 'is_closed': True})
    request('collect', {**auth, 'material_id': mid, 'quantity': 1}, status=403)
    request('reserve', {**auth, 'material_id': mid, 'quantity': 1}, status=403)
    server.shutdown()
    server.server_close()
    print('PASS: migration, NBT variants, separate scopes, reservations, partial delivery, cancellation, undo, persistence, schematic replacement/undo, closed collections')
