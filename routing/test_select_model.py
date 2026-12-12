"""Focused contract tests for deterministic task-start routing advice."""

import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


SOURCE = Path(__file__).with_name('select_model.py')
SPEC = importlib.util.spec_from_file_location('select_model', SOURCE)
router = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(router)


def task(kind='simple_code'):
    return {
        'kind': kind,
        'description': 'Change one local utility with a known acceptance check.',
        'data_class': 'synthetic', 'failure_count': 0, 'uncertainty': 'low',
        'scope': 'local', 'effects_known': True,
    }


class RouterTests(unittest.TestCase):
    def test_core_is_fixed_high_without_external_selector(self):
        result = router.select(task('core_implementation'), runner=lambda *_args, **_kwargs: self.fail('external selector called'))
        self.assertEqual((result['model'], result['effort'], result['mode'], result['role']),
                         ('gpt-6.2-sol', 'high', 'deterministic', 'worker'))
        self.assertEqual(result['reason'], 'core_fixed_high')

    def test_bounded_tasks_use_sol_adaptive_without_external_selector_or_prices(self):
        for kind, role in [('simple_code', 'simple_worker_adaptive'),
                           ('execution', 'executor_adaptive')]:
            with self.subTest(kind=kind):
                result = router.select(
                    task(kind), mock_response='/does/not/exist',
                    runner=lambda *_args, **_kwargs: self.fail('external selector called'))
                self.assertEqual((result['model'], result['effort'], result['ares_model_alias']),
                                 ('gpt-6.2-sol', 'medium', 'Sol-6.2-Jev'))
                self.assertEqual((result['status'], result['role'], result['request_attempts']),
                                 ('ok', role, 0))
                self.assertFalse(result['live_attempted'])
                self.assertIsNone(result['cost'])

    def test_uncertain_or_offline_work_returns_plain_sol_high(self):
        for change, reason in [({'failure_count': 1}, 'prior_failure_requires_root'),
                               ({'scope': 'cross_module'}, 'uncertain_scope_requires_root'),
                               ({'uncertainty': 'high'}, 'uncertain_scope_requires_root'),
                               ({'effects_known': False}, 'uncertain_scope_requires_root')]:
            with self.subTest(change=change):
                result = router.select({**task(), **change})
                self.assertEqual((result['model'], result['effort'], result['ares_model_alias']),
                                 ('gpt-6.2-sol', 'high', None))
                self.assertEqual(result['reason'], reason)
        self.assertEqual(router.select(task(), offline=True)['reason'], 'offline_selected')

    def test_invalid_task_and_cli_contract(self):
        invalid = task()
        del invalid['description']
        self.assertEqual(router.select(invalid)['reason'], 'task_fields')
        invalid = {**task(), 'data_class': 'project_authorized'}
        self.assertEqual(router.select(invalid)['reason'], 'data_class')
        with tempfile.TemporaryDirectory() as directory:
            request = Path(directory) / 'task.json'
            request.write_text(json.dumps(task()), encoding='utf-8')
            completed = subprocess.run([sys.executable, str(SOURCE), str(request)],
                                       capture_output=True, text=True, check=True)
            self.assertEqual(json.loads(completed.stdout)['ares_model_alias'], 'Sol-6.2-Jev')


if __name__ == '__main__':
    unittest.main()
