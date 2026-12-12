#!/usr/bin/env python3
"""Deterministic task-start routing advice; never starts an agent or command."""

import argparse
import json
from pathlib import Path
import sys


KINDS = {'core_implementation', 'simple_code', 'execution'}
SOL = 'gpt-6.2-sol'
SOL_ALIAS = 'Sol-6.2-Jev'


def fallback(reason, *, kind=None, mode='deterministic', telemetry=None):
    telemetry = telemetry or {}
    role = ('simple_worker' if kind == 'simple_code' else
            'executor' if kind == 'execution' else 'worker')
    return {
        'status': 'fallback', 'reason': reason, 'model': SOL,
        'effort': 'high', 'ares_model_alias': None,
        'role': role,
        'confidence': None, 'mode': mode,
        'usage': telemetry.get('usage'), 'cost': telemetry.get('cost'),
        'cost_source': telemetry.get('cost_source') or 'unknown',
        'request_attempts': telemetry.get('request_attempts', 0),
        'live_attempted': telemetry.get('live_attempted', False),
        'advisory_only': True,
    }


def validate_task(task):
    required = {'kind', 'description', 'data_class', 'failure_count',
                'uncertainty', 'scope', 'effects_known'}
    if not isinstance(task, dict) or set(task) != required:
        raise ValueError('task_fields')
    if task['kind'] not in KINDS:
        raise ValueError('task_scope')
    description = task['description']
    if (not isinstance(description, str) or not 1 <= len(description.strip()) <= 400
            or '\n' in description or '\r' in description or '```' in description):
        raise ValueError('description_contract')
    if task['data_class'] not in {'public', 'synthetic'}:
        raise ValueError('data_class')
    if type(task['failure_count']) is not int or not 0 <= task['failure_count'] <= 100:
        raise ValueError('failure_count')
    if task['uncertainty'] not in {'low', 'moderate', 'high'}:
        raise ValueError('uncertainty')
    if task['scope'] not in {'local', 'cross_module', 'core'}:
        raise ValueError('scope')
    if type(task['effects_known']) is not bool:
        raise ValueError('effects_known')
    return task


def select(task, *, offline=False, mock_response=None, runner=None):
    try:
        task = validate_task(task)
    except (ValueError, TypeError) as error:
        return fallback(str(error))
    if task['kind'] == 'core_implementation' or task['scope'] == 'core':
        result = fallback('core_fixed_high')
        result['status'] = 'ok'
        return result
    if task['failure_count'] > 0:
        return fallback('prior_failure_requires_root', kind=task['kind'])
    if task['uncertainty'] == 'high' or task['scope'] == 'cross_module' or not task['effects_known']:
        return fallback('uncertain_scope_requires_root', kind=task['kind'])
    if offline:
        return fallback('offline_selected', kind=task['kind'], mode='offline')
    # Legacy mock_response and runner arguments are accepted for callers of
    # the earlier selector API. Neither is used for active 6.2 routing.
    return {
        'status': 'ok', 'reason': 'sol_adaptive', 'model': SOL,
        'effort': 'medium', 'ares_model_alias': SOL_ALIAS,
        'role': 'simple_worker_adaptive' if task['kind'] == 'simple_code' else 'executor_adaptive',
        'confidence': None, 'mode': 'deterministic',
        'usage': None, 'cost': None, 'cost_source': 'unknown',
        'request_attempts': 0, 'live_attempted': False,
        'advisory_only': True,
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('request', nargs='?', help='task JSON file, default stdin')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--offline', action='store_true')
    mode.add_argument('--mock-response', help='legacy option; ignored for deterministic routing')
    args = parser.parse_args(argv)
    try:
        raw = Path(args.request).read_bytes() if args.request else sys.stdin.buffer.read(4097)
        if len(raw) > 4096:
            raise ValueError('task_too_large')
        task = json.loads(raw.decode('utf-8'))
    except (OSError, UnicodeError, ValueError):
        print(json.dumps(fallback('invalid_task_json')))
        return 2
    result = select(task, offline=args.offline, mock_response=args.mock_response)
    print(json.dumps(result, ensure_ascii=False))
    return 0 if result['status'] == 'ok' or result['reason'] not in {
        'task_fields', 'task_scope', 'description_contract', 'data_class', 'failure_count',
        'uncertainty', 'scope', 'effects_known'} else 2


if __name__ == '__main__':
    sys.exit(main())
