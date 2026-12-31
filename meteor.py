"""Build the ZX Spectrum 48K Meteor Storm release (unit 36) with Python 3.10+.

    git clone --filter=blob:none --sparse https://github.com/code198x/code-samples.git
    git -C code-samples sparse-checkout set sinclair-zx-spectrum/assembly/meteor-storm/checkpoints/loading-screen
    git -C code-samples checkout 208f5cfd1b65ae53396c01a2c930cf4325487961
    python3 meteor.py code-samples out

Use asm198x v0.0.123 and build198x 0.15.0 on PATH, or give their paths in
ASM198X and BUILD198X. The MIT sample stays in
its own checkout. Keep its licence with redistributed copies. No ROM needed
for assembly. Use --edited for trusted local changes to the game or artwork.
Each build has a tape, and a snapshot that starts the same game with no loading.
Each successful invocation prints a new build directory. Never infer success
from the existence of an earlier run. Debug paths resolve inside that build.
"""

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import tempfile

REVISION = '208f5cfd1b65ae53396c01a2c930cf4325487961'
SOURCE = Path('sinclair-zx-spectrum/assembly/meteor-storm/checkpoints/loading-screen')
# https://code198x.com/code-samples/sinclair-zx-spectrum/assembly/meteor-storm/unit-36/meteor-storm.tap
REFERENCE = '31420966522468be267830cf1b0ce5fe31087b987dfe293d879512a67de4933d'
FILES = {
    'meteor-storm.asm': '0ce6a2bb21a8304582b4175fa94dc2b956c00218f8ef6cf9e4ddba41af24b073',
    'assets.inc': '3829130674d64ce81ba26e7f3d4c9108b6a5c463eafe43e999544d254d72812f',
    'loader.bas': '18d3235c3508ebb83feac57f34759e6277ef6aceab87b8493400ff5466fa41e2',
    'screen.asm': 'b0361768f088026ebfc6cffa31530767cdef52ee82a58271894f12f318b3d81f',
    'meteor-storm.scr': '1325b44c95fab8934ad257c290170e4cfacda56118baf6b94d08cfb3c3514843',
}


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def snapshot(screen, block):
    """The 48K machine as the loader leaves it, as an SNA file.

    `block` is the game's CODE on tape: a header, then its bytes. Each has a
    two-byte length and a flag before it, and a checksum after it. The game
    starts at its first byte.
    """
    length, start = (int.from_bytes(block[n:n + 2], 'little') for n in (14, 16))
    code = block[24:-1]
    if len(code) != length or start < 0x8000 or start + length > 0x10000:
        raise ValueError('The game does not fit above the BASIC loader')
    ram = bytearray(0xC000)
    ram[:len(screen)] = screen
    ram[start - 0x4000:start - 0x4000 + length] = code
    # SNA keeps the program counter on the stack, which here is below the game.
    stack = 0x7FFE
    ram[stack - 0x4000:stack - 0x4000 + 2] = start.to_bytes(2, 'little')
    registers = bytearray(27)
    registers[0] = 0x3F  # I, as the ROM sets it
    registers[23:25] = stack.to_bytes(2, 'little')
    registers[25] = 1  # interrupt mode
    return bytes(registers + ram)


def build(samples, output, edited=False, finishing=lambda: None):
    tools = {}
    for name in ('asm198x', 'build198x'):
        location = shutil.which(os.environ.get(name.upper()) or name)
        if not location:
            raise ValueError(f'Missing {name} on PATH. See meteor.py --help')
        tools[name] = str(Path(location).resolve())
    versions = {name: subprocess.check_output([exe, '--version'], text=True,
                                              stderr=subprocess.STDOUT, timeout=10).strip()
                for name, exe in tools.items()}
    output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output) as tmp:
        work = Path(tmp)
        inputs = {}
        for name, expected in FILES.items():
            shutil.copyfile(samples / SOURCE / name, work / name)
            inputs[name] = digest(work / name)
            if inputs[name] != expected and not (edited and name in ('meteor-storm.asm', 'assets.inc')):
                raise ValueError(f'{name} differs from the pinned unit 36 fixture')

        def run(tool, *args):
            subprocess.run([tools[tool], *args], cwd=work, check=True, timeout=60,
                           stdout=subprocess.PIPE, text=True)

        run('build198x', 'basic', 'loader.bas', '--machine', 'sinclair-zx-spectrum',
            '-o', 'meteor.tap', '--name', 'meteor')
        flags = ('--dialect', 'pasmonext', '--cpu', 'z80', '--no-save', '--tap')
        run('asm198x', *flags, 'screen.asm', '-o', 'screen')
        debug = 'meteor-storm.debug198x'
        run('asm198x', *flags, '--debug=' + debug, 'meteor-storm.asm', '-o', 'storm')
        tape = work / 'meteor-storm.tap'
        tape.write_bytes(b''.join((work / n).read_bytes() for n in ('meteor.tap', 'screen', 'storm')))
        memory = work / 'meteor-storm.sna'
        memory.write_bytes(snapshot((work / 'meteor-storm.scr').read_bytes(),
                                    (work / 'storm').read_bytes()))
        rows = [json.loads(line) for line in (work / debug).read_text().splitlines()]
        if not rows or rows[0].get('format') != 'debug198x':
            raise ValueError('Missing Debug198x header')
        # The assembler resolves includes to absolute paths in the staging directory.
        for row in rows:
            if 'sources' in row:
                row['sources'] = [Path(p).name for p in row['sources']]
            if 'file' in row and isinstance(row['file'], str):
                row['file'] = Path(row['file']).name
        if inputs == FILES:
            if digest(tape) != REFERENCE:
                raise ValueError('Release tape differs from Code198x')
            branch = {'t': 'line', 'file': 'meteor-storm.asm', 'line': 396,
                      'section': 0, 'offset': 728, 'length': 2}
            if not any(branch.items() <= row.items() for row in rows):
                raise ValueError('Missing collision branch mapping')
        (work / debug).write_bytes(b''.join((json.dumps(row, sort_keys=True) + '\n').encode()
                                            for row in rows))
        manifest = dict(base_revision=REVISION, inputs=inputs, tools=versions,
                        outputs={n: digest(work / n) for n in (tape.name, memory.name, debug)},
                        machine='spectrum_issue3_48k', dialect='pasmonext', cpu='z80')
        (work / 'build.json').write_text(json.dumps(manifest, indent=2, sort_keys=True) + '\n')
        target = output / ('build-' + work.name)
        finishing()
        work.rename(target)
        return target


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('samples', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--edited', action='store_true')
    args = parser.parse_args()
    try:
        # Once a build has its name, an interrupt must not lose it: finish, and print it.
        print(build(args.samples, args.output, args.edited,
                    lambda: signal.signal(signal.SIGINT, signal.SIG_IGN)))
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        parser.exit(1, f'{error}\n')
    except KeyboardInterrupt:
        parser.exit(130, 'Cancelled\n')
