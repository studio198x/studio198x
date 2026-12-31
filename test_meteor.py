"""Run with python3 -m unittest -v after following meteor.py --help."""

import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import meteor


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix='studio m1 ')
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.output = self.root / 'builds here'
        self.sample = self.root / meteor.SOURCE
        self.sample.mkdir(parents=True)
        checkout = Path(os.getenv('CODE_SAMPLES_PATH', 'code-samples'))
        for name in meteor.FILES:
            shutil.copyfile(checkout / meteor.SOURCE / name, self.sample / name)

    def test_repeatable(self):
        first = meteor.build(self.root, self.output)
        second = meteor.build(self.root, self.output)
        self.assertNotEqual(first, second)
        for name in ('meteor-storm.tap', 'meteor-storm.sna', 'meteor-storm.debug198x', 'build.json'):
            self.assertEqual((first / name).read_bytes(), (second / name).read_bytes())
        self.assertEqual(meteor.digest(first / 'meteor-storm.tap'), meteor.REFERENCE)
        self.assertNotIn(str(self.root), (first / 'meteor-storm.debug198x').read_text())

    def test_failed_edits_preserve_last_success(self):
        good = meteor.build(self.root, self.output)
        source = self.sample / 'meteor-storm.asm'
        original = source.read_bytes()
        source.write_bytes(b' ld a,(\n' + original)
        with self.assertRaisesRegex(ValueError, 'differs'):
            meteor.build(self.root, self.output)
        with self.assertRaises(subprocess.CalledProcessError):
            meteor.build(self.root, self.output, edited=True)
        self.assertEqual(list(self.output.iterdir()), [good])
        self.assertEqual(meteor.digest(good / 'meteor-storm.tap'), meteor.REFERENCE)
        source.write_bytes(original.replace(b' cp 154', b' cp 155', 1))
        changed = meteor.build(self.root, self.output, edited=True)
        manifest = json.loads((changed / 'build.json').read_text())
        self.assertNotEqual(manifest['outputs']['meteor-storm.tap'], meteor.REFERENCE)
        self.assertEqual(manifest['inputs']['meteor-storm.asm'], meteor.digest(source))
        for name, expected in manifest['outputs'].items():
            self.assertEqual(meteor.digest(changed / name), expected)

    def test_snapshot_holds_what_the_tape_loads(self):
        made = meteor.build(self.root, self.output)
        data = (made / 'meteor-storm.sna').read_bytes()
        self.assertEqual(len(data), 27 + 0xC000)
        peek = lambda address, length: data[27 + address - 0x4000:][:length]
        stack = int.from_bytes(data[23:25], 'little')
        self.assertEqual(peek(stack, 2), b'\x00\x80')
        blocks, tape = [], (made / 'meteor-storm.tap').read_bytes()
        while tape:
            end = 2 + int.from_bytes(tape[:2], 'little')
            blocks.append(tape[3:end - 1])
            tape = tape[end:]
        for header, body in ((blocks[2], blocks[3]), (blocks[4], blocks[5])):
            self.assertEqual(peek(int.from_bytes(header[13:15], 'little'), len(body)), body)
        with self.assertRaisesRegex(ValueError, 'does not fit'):
            meteor.snapshot(b'', (made / 'storm').read_bytes()[:-1])

    def test_missing_include(self):
        (self.sample / 'assets.inc').unlink()
        with self.assertRaises(FileNotFoundError):
            meteor.build(self.root, self.output)
        self.assertFalse(list(self.output.iterdir()))

    def test_missing_tool(self):
        with patch('shutil.which', return_value=None):
            with self.assertRaisesRegex(ValueError, 'Missing asm198x'):
                meteor.build(self.root, self.output)
