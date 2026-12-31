"""Stop Meteor Storm at its collision test and show how the game decides.

    python3 meteor.py code-samples out --edited
    python3 collision.py out/build-NAME              # do not steer: a hit
    python3 collision.py out/build-NAME --steer P18  # hold P for 18 frames: a near miss

It starts the build in memory, launches a game, and steers by holding O or P.
Then it stops each time the game compares the distance between a meteor and the
ship, until one is hit or passes within 24 pixels. Each run starts afresh, so
the same build and steering always give the same result.

It needs emu198x-spectrum on PATH, or its path in
EMU198X_SPECTRUM, and your own 48K ROM in the emulator's folder or in --rom.
"""

import argparse
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import threading

from meteor import digest

SOURCE, SYMBOLS, MEMORY = 'meteor-storm.asm', 'meteor-storm.debug198x', 'meteor-storm.sna'
LABEL = 'advance_meteors_absolute'  # just before the test, once A is the distance
VISITS, NEAR, PATH = 60, 24, 6
STEPS = 2_000_000  # instructions to wait for each test: several seconds of play


class Build:
    """A finished build, with symbols that belong to it."""

    def __init__(self, folder):
        self.folder = folder
        manifest = json.loads((folder / 'build.json').read_text())
        for name in (SYMBOLS, MEMORY):
            if digest(folder / name) != manifest['outputs'].get(name):
                raise ValueError(f'{name} is not the one that this build made. Build again.')
        if digest(folder / SOURCE) != manifest['inputs'][SOURCE]:
            raise ValueError(f'{SOURCE} changed after the build. Build again.')
        self.id = manifest['outputs']['meteor-storm.tap'][:8]
        self.machine = manifest['machine']
        rows = [json.loads(line) for line in (folder / SYMBOLS).read_text().splitlines()]
        base = {row['id']: row['base'] for row in rows if row['t'] == 'section'}
        self.address = {row['name']: base[row['section']] + row['offset']
                        for row in rows if row['t'] == 'symbol' and 'offset' in row}
        self.lines = {base[row['section']] + row['offset']: row['line']
                      for row in rows if row['t'] == 'line' and row['file'] == SOURCE}
        self.text = (folder / SOURCE).read_text().splitlines()
        self.test = self.address[LABEL]
        if not re.match(r'cp\s', self.source(self.test)):
            raise ValueError(f'There is no comparison just after {LABEL}, so this cannot find the test')

    def source(self, address):
        """The source at an address, if any: the ROM and data have none."""
        line = self.lines.get(address)
        return self.text[line - 1].split(';')[0].strip() if line else ''


class Emulator:
    """The emulator with no window, taking one request at a time over MCP."""

    def __init__(self, build, rom=None):
        path = shutil.which(os.environ.get('EMU198X_SPECTRUM') or 'emu198x-spectrum')
        if not path:
            raise ValueError('Missing emu198x-spectrum on PATH. See collision.py --help')
        self.errors = tempfile.TemporaryFile('w+')
        self.process = subprocess.Popen(
            [path, '--mcp', '--machine', build.machine, *(['--rom', rom] if rom else [])],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self.errors, text=True)
        # Every wait below is bounded, so this is only for an emulator that hangs.
        self.limit = threading.Timer(60, self.process.kill)
        self.limit.start()
        self.count = 0

    def __enter__(self):
        try:
            self.request('initialize', protocolVersion='2025-06-18', capabilities={},
                         clientInfo={'name': 'studio198x', 'version': '0'})
        except BaseException:
            self.__exit__()
            raise
        return self

    def __exit__(self, *_):
        self.limit.cancel()
        self.process.kill()
        self.process.communicate()
        self.errors.close()

    def request(self, method, **params):
        self.count += 1
        message = {'jsonrpc': '2.0', 'id': self.count, 'method': method, 'params': params}
        try:
            self.process.stdin.write(json.dumps(message) + '\n')
            self.process.stdin.flush()
        except OSError:
            pass  # It has stopped. The reason is below.
        line = self.process.stdout.readline()
        if not line:
            self.process.wait()
            self.errors.seek(0)
            reason = self.errors.read().strip().splitlines() or ['it gave no reason']
            raise ValueError(f'The emulator stopped: {reason[-1]}')
        answer = json.loads(line)
        if 'error' in answer:
            raise ValueError(f"The emulator refused: {answer['error']['message']}")
        return answer['result']

    def call(self, tool, **arguments):
        result = self.request('tools/call', name=tool, arguments=arguments)
        text = result['content'][0]['text']
        if result.get('isError'):
            raise ValueError(f'The emulator could not {tool}: {text}')
        return json.loads(text)

    def read(self, address, length=1):
        return self.call('memory_read', addr=address, len=length)['bytes']


def find(build, steer=(), rom=None):
    """Play, stop at the first close test, and return what it saw and did."""
    with Emulator(build, rom) as emulator:
        emulator.call('load_snapshot', path=str((build.folder / MEMORY).resolve()))
        emulator.call('run_frames', frames=60)
        emulator.call('press_key', key='Space', hold_frames=6)
        for key, frames in steer:
            emulator.call('press_key', key=key, hold_frames=frames)
        for _ in range(VISITS):
            if not emulator.call('run_until_pc', addr=build.test, max_steps=STEPS)['reached']:
                break
            registers = emulator.call('query_cpu')['registers']
            distance = int(registers['a'][1:], 16)
            if distance < NEAR:
                return look(build, emulator, steer, registers, distance)
            emulator.call('step')
    raise ValueError('Nothing came close to the ship. Try steering differently.')


def look(build, emulator, steer, registers, distance):
    x, y, kind = emulator.read(int(registers['ix'][1:], 16), 3)
    found = {
        'build': build.id,
        'steer': [f'{key}{frames}' for key, frames in steer],
        'address': build.test,
        'line': build.lines[build.test],
        'test': build.source(build.test),
        'distance': distance,
        'ship_x': emulator.read(build.address['ship_x'])[0],
        'object': {'kind': 'star' if kind == 2 else 'meteor', 'x': x, 'y': y},
        'score': int.from_bytes(bytes(emulator.read(build.address['score'], 2)), 'little'),
        'hull': emulator.read(build.address['hull'])[0],
        'registers': registers,
    }
    # One at a time: the comparison, its jump, and where that leads.
    path = []
    for _ in range(PATH):
        step = emulator.call('step')
        path.append({'address': step['pc'], 'line': build.lines.get(step['pc']),
                     'source': build.source(step['pc']) or f"{step['next']} (no source)"})
    found['path'] = path
    found['touched'] = path[1]['address'] == build.test + 5  # past a two-byte test and a three-byte jump
    emulator.call('run_frames', frames=1)
    found['hull_after'] = emulator.read(build.address['hull'])[0]
    return found


def describe(found):
    ship, thing = found['ship_x'], found['object']
    return '\n'.join([
        f"Build {found['build']}, stopped at line {found['line']}: {found['test']}",
        f"The ship is at {ship} and the {thing['kind']} is at {thing['x']}, so A = {found['distance']}.",
        f"The {thing['kind']} {'touches' if found['touched'] else 'passes'} the ship. The game goes on to:",
        *(f"  {step['line'] or hex(step['address'])}: {step['source']}" for step in found['path']),
        f"A frame later, hull is {found['hull_after']}. It was {found['hull']}.",
    ])


def steering(text):
    match = re.fullmatch(r'([OPop])(\d{1,3})', text)
    if not match or not int(match[2]):
        raise argparse.ArgumentTypeError('use O or P and a number of frames, such as P18')
    return match[1].upper(), int(match[2])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('build', type=Path)
    parser.add_argument('--steer', type=steering, action='append', default=[], metavar='P18')
    parser.add_argument('--rom')
    parser.add_argument('--json', action='store_true', help='print everything that was read')
    args = parser.parse_args()
    try:
        found = find(Build(args.build), args.steer, args.rom)
        print(json.dumps(found, indent=2) if args.json else describe(found))
    except (OSError, KeyError, ValueError, subprocess.SubprocessError) as error:
        sys.exit(f'collision.py: {error}')
