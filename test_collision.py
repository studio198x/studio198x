"""Needs the tools in meteor.py --help, and EMU198X_SPECTRUM.

The ROM here is blank. The game never calls the ROM once it is in memory, so
these runs need no copyrighted file.
"""

import os
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest.mock import patch

import collision
import meteor


@unittest.skipUnless(os.getenv('EMU198X_SPECTRUM'), 'set EMU198X_SPECTRUM to run these')
class CollisionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory(prefix='studio collision ')
        cls.addClassCleanup(tmp.cleanup)
        cls.root = Path(tmp.name)
        cls.rom = cls.root / 'blank.rom'
        cls.rom.write_bytes(bytes(16384))
        checkout = Path(os.getenv('CODE_SAMPLES_PATH', 'code-samples'))
        cls.original = meteor.build(checkout, cls.root / 'out')
        sample = cls.root / meteor.SOURCE
        sample.mkdir(parents=True)
        for name in meteor.FILES:
            shutil.copyfile(checkout / meteor.SOURCE / name, sample / name)
        source = sample / 'meteor-storm.asm'
        text = source.read_text()
        rule = 'advance_meteors_absolute:\n cp 16\n'
        assert text.count(rule) == 1
        source.write_text(text.replace(rule, rule.replace('16', '17')))
        cls.edited = meteor.build(cls.root, cls.root / 'out', edited=True)

    def find(self, folder, *steer):
        return collision.find(collision.Build(folder), steer, str(self.rom))

    def test_hit(self):
        found = self.find(self.original)
        self.assertEqual((found['test'], found['distance'], found['ship_x'], found['object']['x']),
                         ('cp 16', 2, 116, 114))
        self.assertTrue(found['touched'])
        self.assertIn('ld (hull),a', [step['source'] for step in found['path']])
        self.assertEqual((found['hull'], found['hull_after']), (1, 0))

    def test_near_miss_is_repeatable(self):
        found = self.find(self.original, ('P', 18))
        self.assertEqual((found['distance'], found['ship_x'], found['object']['x']), (16, 130, 114))
        self.assertFalse(found['touched'])
        self.assertEqual((found['hull'], found['hull_after']), (1, 1))
        self.assertEqual(found, self.find(self.original, ('P', 18)))

    def test_one_edited_rule_turns_the_miss_into_a_hit(self):
        before, after = (self.find(folder, ('P', 18)) for folder in (self.original, self.edited))
        self.assertNotEqual(before['build'], after['build'])
        for name in ('distance', 'ship_x', 'object', 'score'):
            self.assertEqual(before[name], after[name])
        self.assertEqual((before['test'], after['test']), ('cp 16', 'cp 17'))
        self.assertEqual((before['touched'], after['touched']), (False, True))
        self.assertEqual((before['hull_after'], after['hull_after']), (1, 0))

    def test_stale_files_are_refused(self):
        for name in (collision.SOURCE, collision.SYMBOLS, collision.MEMORY):
            with self.subTest(name):
                folder = Path(tempfile.mkdtemp(dir=self.root))
                shutil.copytree(self.original, folder, dirs_exist_ok=True)
                with open(folder / name, 'ab') as file:
                    file.write(b'\n')
                with self.assertRaisesRegex(ValueError, f'{name}.*Build again'):
                    collision.Build(folder)

    def test_an_address_with_no_source_says_so(self):
        build = collision.Build(self.original)
        self.assertEqual(build.source(0x0038), '')

    def test_the_wait_is_bounded(self):
        with patch.object(collision, 'NEAR', 0), patch.object(collision, 'VISITS', 3):
            with self.assertRaisesRegex(ValueError, 'Nothing came close'):
                self.find(self.original)

    def test_emulator_problems_are_reported(self):
        with patch.dict(os.environ, EMU198X_SPECTRUM='/nowhere/emulator'):
            with self.assertRaisesRegex(ValueError, 'Missing emu198x-spectrum'):
                self.find(self.original)
        with patch.dict(os.environ, EMU198X_SPECTRUM=shutil.which('false')):
            with self.assertRaisesRegex(ValueError, 'The emulator stopped'):
                self.find(self.original)
        with collision.Emulator(collision.Build(self.original), str(self.rom)) as emulator:
            with self.assertRaisesRegex(ValueError, 'refused: unknown tool'):
                emulator.call('rewind')
