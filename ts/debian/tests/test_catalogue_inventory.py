# Copyright 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT
"""Tests of catalogue-inventory.qr's comparison (its "compare" mode, which loads no catalogue).

Needs qore with this checkout's TypeScriptActionInterface on QORE_MODULE_DIR; QORE names another qore binary.
"""

import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent / 'catalogue-inventory.qr'
QORE = os.environ.get('QORE', 'qore')

INVENTORY = [{'app': 'Alpha'}, {'app': 'Alpha', 'action': 'create'}, {'app': 'Alpha', 'action': 'list'},
             {'app': 'Beta'}, {'app': 'Beta', 'action': 'new_item'}]


class CatalogueInventoryTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.dir = Path(directory.name)

    def write(self, name, data):
        path = self.dir / name
        path.write_text(data if isinstance(data, str) else json.dumps(data))
        return str(path)

    def run_script(self, *args):
        return subprocess.run([QORE, '--enable-debug', str(SCRIPT), *args], capture_output=True, text=True,
                              timeout=300, check=False)

    def compare(self, actual, expected):
        return self.run_script('compare', self.write('actual.json', actual), self.write('expected.json', expected))

    def test_equal_inventories_match(self):
        result = self.compare(INVENTORY, INVENTORY)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('matches', result.stdout)
        self.assertIn('5 identities', result.stdout)

    def test_an_identity_missing_from_the_record_is_named(self):
        result = self.compare(INVENTORY, INVENTORY[:2] + INVENTORY[3:])
        self.assertEqual(result.returncode, 1)
        self.assertIn('CATALOGUE-INVENTORY-MISMATCH', result.stderr)
        self.assertIn('  + Alpha/list\n', result.stderr)
        self.assertNotIn('  - ', result.stderr)
        self.assertIn(' write ', result.stderr)

    def test_an_identity_the_catalogue_lacks_is_named(self):
        result = self.compare(INVENTORY[:3], INVENTORY)
        self.assertEqual(result.returncode, 1)
        self.assertIn('  - Beta\n', result.stderr)
        self.assertIn('  - Beta/new_item\n', result.stderr)
        self.assertNotIn('  + ', result.stderr)

    def test_another_order_differs(self):
        # debian/tests/runtime compares the lists themselves
        result = self.compare(list(reversed(INVENTORY)), INVENTORY)
        self.assertEqual(result.returncode, 1)
        self.assertIn('the same identities in another order', result.stderr)

    def test_duplicates_differ(self):
        result = self.compare(INVENTORY + [INVENTORY[1]], INVENTORY)
        self.assertEqual(result.returncode, 1)
        self.assertIn('duplicate identities: 1 in the catalogue, 0 in', result.stderr)

    def test_malformed_records_are_refused(self):
        for expected in ({'app': 'Alpha'}, [{'action': 'create'}], [{'app': 'Alpha', 'extra': 'x'}],
                         [{'app': 'Alpha', 'action': 1}], [{'app': 'Alpha', 'action': 'a', 'other': 'b'}], ['Alpha'],
                         'not json'):
            with self.subTest(expected=expected):
                result = self.compare(INVENTORY, expected)
                self.assertNotIn(result.returncode, (0, 1))
                self.assertNotIn('matches', result.stdout)
                if expected != 'not json':
                    self.assertIn('CATALOGUE-INVENTORY-ERROR', result.stderr)

    def test_a_missing_file_is_an_error(self):
        result = self.run_script('compare', self.write('actual.json', INVENTORY), str(self.dir / 'missing.json'))
        self.assertNotIn(result.returncode, (0, 1))

    def test_usage(self):
        for args in ((), ('check',), ('write',), ('compare', 'one'), ('check', 'a', 'b'), ('other', 'a')):
            with self.subTest(args=args):
                result = self.run_script(*args)
                self.assertEqual(result.returncode, 2)
                self.assertIn('usage:', result.stderr)


if __name__ == '__main__':
    unittest.main()
