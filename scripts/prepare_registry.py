#!/usr/bin/env python3
"""Build local block and item registries from pinned upstream data."""
import json
from pathlib import Path
import urllib.request

ROOT=Path(__file__).resolve().parents[1]
REVISION='9b995542ab4a17837dee785439954e43d031b33e'
BASE_URL=f'https://raw.githubusercontent.com/PrismarineJS/minecraft-data/{REVISION}/data/pc/26.1/'


def load(name):
    with urllib.request.urlopen(BASE_URL+name+'.json',timeout=30) as response:
        return json.load(response)


def prepare():
    blocks=load('blocks')
    items=[{'name': item['name'], 'stackSize': item['stackSize']} for item in load('items')]
    result={}
    for block in blocks:
        offset=block['defaultState']-block['minStateId']
        defaults={};states={}
        for state in reversed(block.get('states',[])):
            values=state.get('values') or (['true','false'] if state['type']=='bool' else [str(i) for i in range(state['num_values'])])
            values=[str(value) for value in values]
            defaults[state['name']]=values[offset%len(values)]
            states[state['name']]=values
            offset//=len(values)
        result['minecraft:'+block['name']]={'default':defaults,'states':states}
    target=ROOT/'data/editor-blocks.json';target.parent.mkdir(exist_ok=True)
    target.write_text(json.dumps(result,separators=(',',':')))
    (target.parent/'editor-items.json').write_text(json.dumps(items,separators=(',',':')))
    print(f'Prepared {len(result)} block definitions and {len(items)} item stack sizes from minecraft-data {REVISION[:12]}')


if __name__=='__main__':
    prepare()
