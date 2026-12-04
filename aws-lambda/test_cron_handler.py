"""Offline cron handler contracts. All outbound HTTP is mocked."""
import importlib.util
import json
import os
from pathlib import Path
import unittest
from unittest.mock import MagicMock, patch

spec = importlib.util.spec_from_file_location('cron_handler', Path(__file__).with_name('cron-handler.py'))
handler = importlib.util.module_from_spec(spec)
spec.loader.exec_module(handler)


class CronTests(unittest.TestCase):
    def test_missing_config_does_not_call_http(self):
        with patch.dict(os.environ, {}, clear=True), patch.object(handler.urllib.request, 'urlopen') as request:
            self.assertEqual(handler.lambda_handler({}, None)['statusCode'], 500)
            request.assert_not_called()

    def test_invalid_endpoint_does_not_call_http(self):
        with patch.dict(os.environ, {'VERCEL_APP_URL': 'app.example.com', 'CRON_SECRET_TOKEN': 'test-only'}), patch.object(handler.urllib.request, 'urlopen') as request:
            self.assertEqual(handler.lambda_handler({'endpoint': '../other'}, None)['statusCode'], 400)
            request.assert_not_called()

    def test_bearer_token_is_header_only(self):
        response = MagicMock()
        response.getcode.return_value = 200
        response.read.return_value = b'{"success":true}'
        with patch.object(handler.urllib.request, 'urlopen') as request:
            request.return_value.__enter__.return_value = response
            result = handler.call_vercel_api('https://app.example.com/api/cron/followups', 'test-only')
            sent_request = request.call_args.args[0]
            self.assertEqual(sent_request.get_header('Authorization'), 'Bearer test-only')
            self.assertNotIn('test-only', sent_request.full_url)
            self.assertTrue(result['success'])

    def test_eventbridge_endpoint_selection(self):
        self.assertEqual(handler.determine_endpoint({'resources': ['arn:aws:events:region:account:rule/reachflow-followups']}), 'followups')
        self.assertEqual(handler.determine_endpoint({}), 'check-replies')


if __name__ == '__main__':
    unittest.main()
