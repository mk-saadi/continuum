"""Deterministic policy validation; no namespaces or host changes."""
import copy
import importlib.util
import json
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('owner', ROOT / 'src/main/experimental/network_owner.py')
owner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(owner)
POLICY = json.loads((ROOT / 'src/main/workspaceNetworkAddressPolicy.json').read_text())

class PolicyTests(unittest.TestCase):
    def test_policy_has_no_expiry(self):
        self.assertNotIn('reviewDue', POLICY)
        self.assertEqual(owner.validate_address_policy(POLICY), owner.SPECIAL4)
        # Historical review metadata cannot disable command startup.
        historical = {**POLICY, 'reviewed': '2000-01-01', 'reviewDue': '2000-01-31'}
        self.assertEqual(owner.validate_address_policy(historical), owner.SPECIAL4)
        without_dates = {k: v for k, v in POLICY.items() if k != 'reviewed'}
        self.assertEqual(owner.validate_address_policy(without_dates), owner.SPECIAL4)

    def test_invalid_and_broadened_policy(self):
        changes = [dict(version=True), dict(externalIpv6='allow'),
                   dict(deniedIpv4=[]),
                   dict(deniedIpv4=list(owner.SPECIAL4)[1:]),
                   dict(deniedIpv4=[*owner.SPECIAL4, '::ffff:127.0.0.1/128']),
                   dict(deniedIpv4=[*owner.SPECIAL4, '10.0.0.1/8']),
                   dict(deniedIpv4=[*owner.SPECIAL4, owner.SPECIAL4[0]])]
        for change in changes:
            with self.subTest(change=change), self.assertRaises(owner.NetworkError):
                owner.validate_address_policy({**copy.deepcopy(POLICY), **change})

    def test_conservative_addition(self):
        owner.validate_address_policy({**POLICY, 'deniedIpv4': [*owner.SPECIAL4, '8.8.8.0/24']})

if __name__ == '__main__':
    unittest.main(verbosity=2)
