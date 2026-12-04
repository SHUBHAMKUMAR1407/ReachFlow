"""Offline contract tests: no AWS, Google, or SMTP connections."""
import ast
import io
from contextlib import redirect_stdout
import os
import smtplib
import ssl
import uuid
import json
import hashlib
import hmac
import http.client
import re
from html import escape, unescape
from urllib.parse import urlencode, urlsplit, parse_qs
from datetime import datetime, timezone
from typing import Dict, Any
from email.message import EmailMessage
from pathlib import Path
import unittest
from unittest.mock import MagicMock, patch

SOURCE = Path(__file__).resolve().parents[2] / 'lambda_processor' / 'handler.py'
TREE = ast.parse(SOURCE.read_text(encoding='utf-8'))
NAMESPACE = {'os': os, 'smtplib': smtplib, 'ssl': ssl, 'EmailMessage': EmailMessage, 'uuid': uuid, 'datetime': datetime, 'timezone': timezone, 'Dict': Dict, 'Any': Any,
             'json': json, 'hashlib': hashlib, 'hmac': hmac, 'http': http, 're': re, 'escape': escape, 'unescape': unescape, 'urlencode': urlencode, 'urlsplit': urlsplit}
for node in TREE.body:
    if isinstance(node, ast.FunctionDef) and node.name in ('process_durable_job', 'personalize_html', 'lambda_handler', 'is_suppressed', 'send_email_smtp', 'escape_sheet_name', 'process_campaign_job', 'tracking_signing_key', 'assert_tracking_configured', 'signed_tracking_url', 'inject_open_pixel', 'wrap_links_with_tracking', 'add_view_in_browser_link'):
        exec(compile(ast.Module(body=[node], type_ignores=[]), str(SOURCE), 'exec'), NAMESPACE)

class WorkerTests(unittest.TestCase):
    def test_personalization_keeps_backslashes_and_regex_keys_literal(self):
        value = r'C:\new\1'
        self.assertEqual(NAMESPACE['personalize_html']('{{first.name}}', {'first.name': value}), value)

    def setUp(self):
        # TLS negotiation is outside these offline transport-selection tests.
        context = patch.object(ssl, 'create_default_context', return_value=MagicMock())
        context.start()
        self.addCleanup(context.stop)

    def test_queued_suppression(self):
        self.assertTrue(NAMESPACE['is_suppressed']({'suppressed': 'TRUE'}, None, 'Sheet1'))

    def test_live_sheet_suppression(self):
        service = MagicMock()
        row = ['person@example.com'] + [''] * 13 + ['TRUE']
        service.spreadsheets().values().get().execute.return_value = {'values': [['email'], row]}
        NAMESPACE['get_sheets_service'] = lambda: service
        self.assertTrue(NAMESPACE['is_suppressed']({'email': 'person@example.com'}, 'sheet', 'Sheet1'))

    def test_confirmed_missing_row_is_suppressed(self):
        service = MagicMock()
        service.spreadsheets().values().get().execute.return_value = {'values': [['email']]}
        NAMESPACE['get_sheets_service'] = lambda: service
        self.assertTrue(NAMESPACE['is_suppressed']({'email': 'removed@example.com'}, 'sheet', 'Sheet1'))

    def test_missing_tracking_fails_closed(self):
        with self.assertRaises(ValueError):
            NAMESPACE['is_suppressed']({'email': 'person@example.com'}, None, 'Sheet1')

    def test_smtp_requires_server_environment(self):
        with patch.dict(os.environ, {}, clear=True), self.assertRaises(ValueError):
            NAMESPACE['send_email_smtp']('from@example.com', 'to@example.com', 'subject', 'html', 'id')

    def test_live_sheet_lookup_failure_stops_send(self):
        service = MagicMock()
        service.spreadsheets().values().get().execute.side_effect = RuntimeError('Sheets unavailable')
        NAMESPACE['get_sheets_service'] = lambda: service
        with self.assertRaises(RuntimeError):
            NAMESPACE['is_suppressed']({'email': 'person@example.com'}, 'sheet', 'Sheet1')

    def test_unsuppressed_recipient_can_proceed(self):
        service = MagicMock()
        row = ['person@example.com'] + [''] * 17
        service.spreadsheets().values().get().execute.return_value = {'values': [['email'], row]}
        NAMESPACE['get_sheets_service'] = lambda: service
        self.assertFalse(NAMESPACE['is_suppressed']({'email': 'person@example.com'}, 'sheet', 'Sheet1'))

    def test_smtp_uses_environment_with_starttls(self):
        environment = {'SMTP_HOST': 'smtp.example.com', 'SMTP_PORT': '587',
                       'SMTP_USER': 'sender@example.com', 'SMTP_PASS': 'test-only'}
        with patch.dict(os.environ, environment, clear=True), patch.object(smtplib, 'SMTP') as client:
            server = client.return_value.__enter__.return_value
            server.send_message.return_value = {}
            result = NAMESPACE['send_email_smtp']('from@example.com', 'to@example.com', 'subject', '<p>Hello</p>', 'id')
            client.assert_called_once_with('smtp.example.com', 587, timeout=30)
            server.starttls.assert_called_once()
            server.login.assert_called_once_with('sender@example.com', 'test-only')
            self.assertTrue(result['success'])

    def test_smtp_port_465_uses_implicit_tls(self):
        environment = {'SMTP_HOST': 'smtp.example.com', 'SMTP_PORT': '465',
                       'SMTP_USER': 'sender@example.com', 'SMTP_PASS': 'test-only'}
        with patch.dict(os.environ, environment, clear=True), patch.object(smtplib, 'SMTP_SSL') as client:
            server = client.return_value.__enter__.return_value
            server.send_message.return_value = {}
            self.assertTrue(NAMESPACE['send_email_smtp']('from@example.com', 'to@example.com', 'subject', 'html', 'id')['success'])
            server.starttls.assert_not_called()
            server.login.assert_called_once_with('sender@example.com', 'test-only')

    def test_smtp_exception_never_exposes_server_text(self):
        environment = {'SMTP_HOST': 'smtp.example.com', 'SMTP_PORT': '587',
                       'SMTP_USER': 'sender@example.com', 'SMTP_PASS': 'private-test-password'}
        output = io.StringIO()
        with patch.dict(os.environ, environment, clear=True), patch.object(smtplib, 'SMTP') as client, redirect_stdout(output):
            server = client.return_value.__enter__.return_value
            server.login.side_effect = smtplib.SMTPAuthenticationError(535, b'private-test-password sender@example.com')
            result = NAMESPACE['send_email_smtp']('from@example.com', 'to@example.com', 'subject', 'html', 'id')
        self.assertEqual(result, {'success': False, 'error': 'SMTP send failed'})
        self.assertEqual(output.getvalue(), 'SMTP send failed; sensitive details omitted.\n')

    def test_worker_does_not_read_queue_credentials(self):
        self.assertNotIn('smtpConfig', SOURCE.read_text(encoding='utf-8'))

class CampaignProcessingTests(unittest.TestCase):
    def setUp(self):
        env = patch.dict(os.environ, {'TRACKING_SIGNING_SECRET': '0123456789abcdef0123456789abcdef', 'NEXT_PUBLIC_BASE_URL': 'https://app.example.com'})
        env.start()
        self.addCleanup(env.stop)
        self.scope = patch.dict(NAMESPACE, {
            'is_suppressed': MagicMock(return_value=False),
            'inline_css': lambda html: html,
            'personalize_html': lambda html, recipient: html,
            'inject_open_pixel': lambda html, *args: html,
            'wrap_links_with_tracking': lambda html, *args: html,
            'add_view_in_browser_link': lambda html, *args: html,
            'set_email_id_by_email': MagicMock(return_value=True),
            'update_recipient_fields': MagicMock(return_value=True),
            'update_campaign_status': MagicMock(),
            'send_email_smtp': MagicMock(return_value={'success': True}),
            'send_email_ses': MagicMock(return_value={'success': True}),
        })
        self.scope.start()
        self.addCleanup(self.scope.stop)
        self.job = {'campaignId': 'test', 'subject': 'Test', 'htmlContent': 'Hello',
                    'emailProvider': 'smtp', 'fromAddress': 'sender@example.com',
                    'trackingSheetId': 'sheet',
                    'recipients': [{'email': 'first@example.com'}, {'email': 'second@example.com'}]}

    def test_preflight_failure_sends_nothing(self):
        NAMESPACE['is_suppressed'].side_effect = [False, RuntimeError('Lookup failed')]
        with self.assertRaises(RuntimeError):
            NAMESPACE['process_campaign_job'](self.job)
        NAMESPACE['send_email_smtp'].assert_not_called()
        NAMESPACE['set_email_id_by_email'].assert_not_called()

    def test_missing_signing_key_fails_before_any_work(self):
        with patch.dict(os.environ, {'TRACKING_SIGNING_SECRET': ''}), self.assertRaises(ValueError):
            NAMESPACE['process_campaign_job'](self.job)
        NAMESPACE['is_suppressed'].assert_not_called()
        NAMESPACE['send_email_smtp'].assert_not_called()
        NAMESPACE['send_email_ses'].assert_not_called()
        NAMESPACE['update_campaign_status'].assert_not_called()

    def test_smtp_acceptance_restores_followup_fields(self):
        result = NAMESPACE['process_campaign_job'](self.job)
        self.assertEqual(result['sent'], 2)
        for call in NAMESPACE['update_recipient_fields'].call_args_list:
            updates = call.args[2]
            self.assertTrue(updates['delivered'])
            self.assertTrue(updates['deliveredAt'].endswith('Z'))

    def test_ses_leaves_delivery_fields_to_sns(self):
        self.job['emailProvider'] = 'ses'
        NAMESPACE['process_campaign_job'](self.job)
        for call in NAMESPACE['update_recipient_fields'].call_args_list:
            self.assertEqual(call.args[2], {'status': 'Sent'})
        NAMESPACE['send_email_smtp'].assert_not_called()

    def test_suppression_change_after_preflight_skips_recipient(self):
        NAMESPACE['is_suppressed'].side_effect = [False, False, False, True]
        result = NAMESPACE['process_campaign_job'](self.job)
        self.assertEqual((result['sent'], result['suppressed']), (1, 1))
        NAMESPACE['send_email_smtp'].assert_called_once()

    def test_late_lookup_failure_does_not_replay_successful_prefix(self):
        NAMESPACE['is_suppressed'].side_effect = [False, False, False, RuntimeError('Lookup failed')]
        result = NAMESPACE['process_campaign_job'](self.job)
        self.assertEqual((result['sent'], result['failed']), (1, 1))
        NAMESPACE['send_email_smtp'].assert_called_once()

    def test_preflight_suppressed_recipient_is_skipped(self):
        NAMESPACE['is_suppressed'].side_effect = [True, False, False]
        result = NAMESPACE['process_campaign_job'](self.job)
        self.assertEqual((result['sent'], result['suppressed']), (1, 1))


class QueueTests(unittest.TestCase):
    def test_malformed_message_raises_for_retry_without_body_in_logs(self):
        output = io.StringIO()
        with redirect_stdout(output), self.assertRaises(ValueError):
            NAMESPACE['lambda_handler']({'Records': [{'body': 'private-invalid-json'}]}, None)
        self.assertNotIn('private-invalid-json', output.getvalue())

    def test_processing_failure_raises_for_retry(self):
        with patch.dict(NAMESPACE, {'process_campaign_job': MagicMock(side_effect=ValueError('private failure'))}), self.assertRaisesRegex(RuntimeError, '^Campaign processing failed$'):
            NAMESPACE['lambda_handler']({'Records': [{'body': '{}'}]}, None)


class DurableQueueTests(unittest.TestCase):
    def setUp(self):
        environment = patch.dict(os.environ, {'PERSISTENCE_MODE': 'postgres',
            'REACHFLOW_APP_URL': 'https://app.example.invalid', 'WORKER_SECRET_TOKEN': 'test-worker-secret'}, clear=True)
        environment.start()
        self.addCleanup(environment.stop)
        # Patch the actual transport for every test, including invalid-input tests.
        transport = patch.object(http.client, 'HTTPSConnection')
        self.transport = transport.start()
        self.addCleanup(transport.stop)
        tls = patch.object(ssl, 'create_default_context', return_value=MagicMock())
        tls.start()
        self.addCleanup(tls.stop)
        self.connection = self.transport.return_value
        self.response = self.connection.getresponse.return_value
        self.response.status = 200
        self.legacy = MagicMock()
        self.sheet_update = MagicMock()
        scope = patch.dict(NAMESPACE, {'process_campaign_job': self.legacy, 'update_campaign_status': self.sheet_update})
        scope.start()
        self.addCleanup(scope.stop)
        self.message = {'version': 2, 'jobId': str(uuid.uuid4())}

    def invoke(self, message=None):
        return NAMESPACE['lambda_handler']({'Records': [{'body': json.dumps(self.message if message is None else message)}]}, None)

    def test_v2_posts_only_id_with_auth_and_bounded_timeout(self):
        result = self.invoke()
        self.assertEqual(result['statusCode'], 200)
        json.loads(result['body'])
        self.transport.assert_called_once_with('app.example.invalid', port=None, timeout=30, context=unittest.mock.ANY)
        args, kwargs = self.connection.request.call_args
        self.assertEqual(args, ('POST', '/api/internal/email-jobs/process'))
        self.assertEqual(json.loads(kwargs['body']), self.message)
        self.assertEqual(kwargs['headers']['Authorization'], 'Bearer test-worker-secret')
        self.connection.close.assert_called_once()
        self.response.read.assert_not_called()
        self.legacy.assert_not_called()

    def test_non_200_and_redirects_retry_without_reading_or_logging_body(self):
        for status in (201, 204, 301, 302, 307, 308, 400, 401, 429, 500, 503):
            with self.subTest(status=status):
                self.response.status = status
                output = io.StringIO()
                with redirect_stdout(output), self.assertRaisesRegex(RuntimeError, '^Campaign processing failed$'):
                    self.invoke()
                self.assertNotIn('test-worker-secret', output.getvalue())
                self.response.read.assert_not_called()
                self.sheet_update.assert_not_called()
        self.assertEqual(self.transport.call_count, 11)

    def test_network_timeout_is_generic_and_closes_connection(self):
        self.connection.getresponse.side_effect = TimeoutError('private response secret')
        output = io.StringIO()
        with redirect_stdout(output), self.assertRaisesRegex(RuntimeError, '^Campaign processing failed$') as caught:
            self.invoke()
        self.assertNotIn('private', output.getvalue())
        self.assertTrue(caught.exception.__suppress_context__)
        self.connection.close.assert_called_once()

    def test_invalid_messages_never_connect(self):
        for message in ({'version': 2}, {'version': 2, 'jobId': 'not-a-uuid'},
                        {'version': 2, 'jobId': 123}, {'version': 2.0, 'jobId': self.message['jobId']},
                        {**self.message, 'smtpPassword': 'private'}, [], None):
            with self.subTest(message=message), self.assertRaises(RuntimeError):
                if message is None:
                    NAMESPACE['lambda_handler']({'Records': [{'body': 'null'}]}, None)
                else:
                    self.invoke(message)
        self.transport.assert_not_called()
        self.legacy.assert_not_called()

    def test_invalid_server_configuration_never_connects(self):
        for url in ('', 'http://app.example.invalid', 'https://user:pass@app.example.invalid',
                    'https://user@app.example.invalid', 'https://app.example.invalid/path',
                    'https://app.example.invalid?secret=x', 'https://app.example.invalid#fragment',
                    'https://app.example.invalid:bad', 'https://app.example.invalid\n',
                    'https://app.example.invalid\\other'):
            with self.subTest(url=url), patch.dict(os.environ, {'REACHFLOW_APP_URL': url}), self.assertRaises(RuntimeError):
                self.invoke()
        for secret in ('', 'secret\r\nInjected: value'):
            with patch.dict(os.environ, {'WORKER_SECRET_TOKEN': secret}), self.assertRaises(RuntimeError):
                self.invoke()
        self.transport.assert_not_called()

    def test_postgres_rejects_legacy_without_sheet_updates(self):
        for message in ({'campaignId': 'old', 'trackingSheetId': 'sheet'}, {'version': 1}, {}):
            with self.subTest(message=message), self.assertRaises(RuntimeError):
                self.invoke(message)
        self.legacy.assert_not_called()
        self.sheet_update.assert_not_called()
        self.transport.assert_not_called()

    def test_default_sheets_still_dispatches_legacy(self):
        with patch.dict(os.environ, {}, clear=True):
            self.assertEqual(self.invoke({'campaignId': 'old'})['statusCode'], 200)
        self.legacy.assert_called_once_with({'campaignId': 'old'})
        self.transport.assert_not_called()

    def test_v2_in_sheets_mode_never_falls_back_to_legacy(self):
        with patch.dict(os.environ, {'PERSISTENCE_MODE': 'sheets'}):
            self.invoke()
        self.legacy.assert_not_called()
        self.transport.assert_called_once()


class TrackingTests(unittest.TestCase):
    def setUp(self):
        env = patch.dict(os.environ, {'TRACKING_SIGNING_SECRET': '0123456789abcdef0123456789abcdef',
                                    'NEXT_PUBLIC_BASE_URL': 'https://app.example.com'})
        env.start()
        self.addCleanup(env.stop)

    def params(self, html, attribute='href'):
        value = re.search(attribute + r'="([^"]+)"', html).group(1)
        return parse_qs(urlsplit(unescape(value)).query)

    def test_known_node_signature_vector(self):
        url = NAMESPACE['signed_tracking_url']('click', 'email-123', 'sheet-456', 'Résumé & Sales',
                                             'https://example.com/a?x=%2F&name=Zoë')
        params = parse_qs(urlsplit(url).query)
        self.assertEqual(params['sig'], ['5b7459be00fc4677383578d5b611e1290c1f0674a10203984222dfa03a10bf73'])
        self.assertEqual(params['url'], ['https://example.com/a?x=%2F&name=Zoë'])

    def test_parent_shared_signature_vector(self):
        target = 'https://example.com/path?hello=world&other=%25'
        url = NAMESPACE['signed_tracking_url']('click', 'message-123', 'sheet_123456789', 'Outreach', target)
        params = parse_qs(urlsplit(url).query)
        self.assertEqual(params['sig'], ['453920a836ee93a5fdebfc2957e7ffd20bd2e8400bf92e204fd046140bfcd2ab'])
        self.assertEqual(params['url'], [target])

    def test_pixel_defaults_and_html_escaping(self):
        html = NAMESPACE['inject_open_pixel']('<body></body>', 'email&123')
        params = self.params(html, 'src')
        self.assertEqual(params['v'], ['1'])
        self.assertEqual(params['emailId'], ['email&123'])
        self.assertEqual(params['sheetName'], ['Sheet1'])
        self.assertNotIn('sheetId', params)
        self.assertIn('&amp;', html)

    def test_click_decodes_entities_but_preserves_percent_encoding(self):
        html = NAMESPACE['wrap_links_with_tracking']('<a href="https://example.com/?a=%2F&amp;b=Zoë">Go</a>', 'id')
        params = self.params(html)
        self.assertEqual(params['url'], ['https://example.com/?a=%2F&b=Zoë'])
        expected = NAMESPACE['signed_tracking_url']('click', 'id', target=params['url'][0])
        self.assertEqual(params['sig'], parse_qs(urlsplit(expected).query)['sig'])

    def test_unsafe_or_non_http_links_are_not_wrapped(self):
        for target in ('javascript:alert(1)', 'data:text/plain,hello', '//example.com', '/relative',
                       'https://user:pass@example.com', 'https://user@example.com', 'mailto:a@example.com', '#anchor'):
            html = f'<a href="{target}">Go</a>'
            with self.subTest(target=target):
                self.assertEqual(NAMESPACE['wrap_links_with_tracking'](html, 'id'), html)

    def test_view_link_signs_real_http_target(self):
        params = self.params(NAMESPACE['add_view_in_browser_link']('<body></body>', 'id'))
        self.assertEqual(params['url'], ['https://app.example.com'])
        self.assertEqual(params['sheetName'], ['Sheet1'])

    def test_key_length_counts_utf8_bytes(self):
        with patch.dict(os.environ, {'TRACKING_SIGNING_SECRET': 'é' * 16}):
            self.assertEqual(len(NAMESPACE['tracking_signing_key']()), 32)
        with patch.dict(os.environ, {'TRACKING_SIGNING_SECRET': 'x' * 31}), self.assertRaises(ValueError):
            NAMESPACE['tracking_signing_key']()

    def test_invalid_base_url_rejected(self):
        for base in ('', 'ftp://example.com', 'https://user:pass@example.com'):
            with self.subTest(base=base), patch.dict(os.environ, {'NEXT_PUBLIC_BASE_URL': base}), self.assertRaises(ValueError):
                NAMESPACE['signed_tracking_url']('open', 'id')


if __name__ == '__main__':
    unittest.main()
