"""
Lambda function to process campaign email sending jobs from SQS queue.
Receives campaign job messages, sends emails to recipients, and updates Google Sheets with progress.
"""

import json
import os
import uuid
import smtplib
import ssl
import hashlib
import hmac
import http.client
from html import escape, unescape
from email.message import EmailMessage
import re
from typing import Dict, Any
from datetime import datetime, timezone
from urllib.parse import urlencode, urlsplit
import boto3
from botocore.exceptions import ClientError
from google.oauth2 import service_account
from googleapiclient.discovery import build

# Initialize AWS clients
ses_client = boto3.client('ses', region_name=os.environ.get('AWS_SES_REGION', 'us-east-1'))

# Google Sheets setup
SCOPES = ['https://www.googleapis.com/auth/spreadsheets']

def get_sheets_service():
    """Initialize Google Sheets API client from service account credentials."""
    creds_json = os.environ.get('GOOGLE_SERVICE_ACCOUNT_KEY')
    if not creds_json:
        raise ValueError('GOOGLE_SERVICE_ACCOUNT_KEY environment variable not set')
    
    creds_dict = json.loads(creds_json)
    # Normalize private_key newlines
    if 'private_key' in creds_dict and isinstance(creds_dict['private_key'], str):
        creds_dict['private_key'] = creds_dict['private_key'].replace('\\n', '\n')
    
    credentials = service_account.Credentials.from_service_account_info(
        creds_dict, scopes=SCOPES
    )
    service = build('sheets', 'v4', credentials=credentials)
    return service

def update_campaign_status(spreadsheet_id: str, campaign_id: str, updates: Dict[str, Any]):
    """Update campaign job status in Google Sheets."""
    try:
        service = get_sheets_service()
        sheet = service.spreadsheets()
        
        # Find the campaign row
        result = sheet.values().get(
            spreadsheetId=spreadsheet_id,
            range='CampaignJobs!A:A'
        ).execute()
        
        rows = result.get('values', [])
        row_num = None
        for idx, row in enumerate(rows):
            if row and row[0] == campaign_id:
                row_num = idx + 1
                break
        
        if not row_num:
            return
        
        # Prepare batch update data
        data = []
        if 'sentCount' in updates:
            data.append({
                'range': f'CampaignJobs!D{row_num}',
                'values': [[updates['sentCount']]]
            })
        if 'failedCount' in updates:
            data.append({
                'range': f'CampaignJobs!E{row_num}',
                'values': [[updates['failedCount']]]
            })
        if 'status' in updates:
            data.append({
                'range': f'CampaignJobs!F{row_num}',
                'values': [[updates['status']]]
            })
        if 'completedAt' in updates:
            data.append({
                'range': f'CampaignJobs!H{row_num}',
                'values': [[updates['completedAt']]]
            })
        if 'error' in updates:
            data.append({
                'range': f'CampaignJobs!I{row_num}',
                'values': [[updates['error']]]
            })
        
        if data:
            sheet.values().batchUpdate(
                spreadsheetId=spreadsheet_id,
                body={
                    'valueInputOption': 'RAW',
                    'data': data
                }
            ).execute()
    
    except Exception as e:
        print("Operation failed or could not be completed; sensitive details omitted.")

def escape_sheet_name(sheet_name: str) -> str:
    """Escape sheet name for use in A1 notation (single quotes if contains special chars)."""
    if not sheet_name:
        return 'Sheet1'  # Default
    
    # If sheet name contains single quote, double them and wrap
    if "'" in sheet_name:
        escaped = sheet_name.replace("'", "''")
        return f"'{escaped}'"
    
    # If sheet name contains spaces or special chars, wrap in single quotes
    # Note: '!' is used in A1 notation (Sheet1!A1), so don't treat it as special
    special_chars = ['@', '#', '$', '%', '^', '&', '*', '(', ')', '+', '=', '[', ']', '{', '}', '|', '\\', ':', ';', '"', '<', '>', ',', '.', '?', '/']
    if ' ' in sheet_name or '-' in sheet_name or any(c in sheet_name for c in special_chars):
        return f"'{sheet_name}'"
    
    # Simple sheet names like "Sheet1" don't need quotes
    return sheet_name

def find_row_by_email(spreadsheet_id: str, email: str, sheet_name: str = 'Sheet1'):
    """Find row number (1-indexed) by email address in column A."""
    try:
        service = get_sheets_service()
        sheet = service.spreadsheets()
        
        # First, get the actual sheet names to verify and use correct one
        actual_sheet_name = sheet_name
        try:
            spreadsheet_meta = sheet.get(spreadsheetId=spreadsheet_id).execute()
            available_sheets = [s['properties']['title'] for s in spreadsheet_meta.get('sheets', [])]
            
            # If the requested sheet name doesn't exist, use the first available sheet
            if sheet_name not in available_sheets and available_sheets:
                print("Operation failed or could not be completed; sensitive details omitted.")
                actual_sheet_name = available_sheets[0]
            else:
                actual_sheet_name = sheet_name
        except Exception as meta_error:
            print("Operation failed or could not be completed; sensitive details omitted.")
            # Continue with provided sheet_name
        
        # Build range - use simple format for standard sheet names
        # Google Sheets API expects: "Sheet1!A:A" (no quotes for simple names)
        range_str = f'{actual_sheet_name}!A:A'
        
        try:
            result = sheet.values().get(
                spreadsheetId=spreadsheet_id,
                range=range_str
            ).execute()
        except Exception as range_error:
            # If range fails, try with escaped sheet name
            if 'Unable to parse range' in str(range_error) or '400' in str(range_error):
                print("Operation failed or could not be completed; sensitive details omitted.")
                escaped = escape_sheet_name(actual_sheet_name)
                range_str = f'{escaped}!A:A'
                result = sheet.values().get(
                    spreadsheetId=spreadsheet_id,
                    range=range_str
                ).execute()
            else:
                raise
        
        rows = result.get('values', [])

        # Search for email (case-insensitive)
        search_email = email.strip().lower()
        for idx, row in enumerate(rows):
            if row and len(row) > 0:
                row_email = row[0].strip().lower() if row[0] else ''
                if row_email == search_email:
                    return idx + 1
        
        return None
    except Exception as e:
        print("Operation failed or could not be completed; sensitive details omitted.")
        return None

def update_recipient_fields(spreadsheet_id: str, email: str, updates: Dict[str, Any], sheet_name: str = 'Sheet1'):
    """Update multiple fields for a recipient by email address.
    
    Updates are a dict mapping column names to values:
    - emailId -> Column E
    - status -> Column R
    - delivered -> Column F
    - deliveredAt -> Column G
    - seen -> Column H
    - seenAt -> Column I
    - replied -> Column J
    - repliedAt -> Column K
    - bounced -> Column L
    - bounceReason -> Column M
    - complaint -> Column N
    - suppressed -> Column O
    - followUpCount -> Column P
    - lastFollowUpAt -> Column Q
    """
    try:
        service = get_sheets_service()
        sheet = service.spreadsheets()
        
        # First, get the actual sheet names to verify and use correct one
        actual_sheet_name = sheet_name
        try:
            spreadsheet_meta = sheet.get(spreadsheetId=spreadsheet_id).execute()
            available_sheets = [s['properties']['title'] for s in spreadsheet_meta.get('sheets', [])]
            
            # If the requested sheet name doesn't exist, use the first available sheet
            if sheet_name not in available_sheets and available_sheets:
                print("Operation failed or could not be completed; sensitive details omitted.")
                actual_sheet_name = available_sheets[0]
            else:
                actual_sheet_name = sheet_name
        except Exception as meta_error:
            print("Operation failed or could not be completed; sensitive details omitted.")
            # Continue with provided sheet_name
        
        # Now find the row using the actual sheet name
        row_num = find_row_by_email(spreadsheet_id, email, actual_sheet_name)
        if not row_num:
            print("Operation failed or could not be completed; sensitive details omitted.")
            return False

        # Column mapping (matching TypeScript SHEET_COLUMNS)
        column_map = {
            'email': 'A',
            'firstName': 'B',
            'productName': 'C',
            'discountCode': 'D',
            'emailId': 'E',
            'delivered': 'F',
            'deliveredAt': 'G',
            'seen': 'H',
            'seenAt': 'I',
            'replied': 'J',
            'repliedAt': 'K',
            'bounced': 'L',
            'bounceReason': 'M',
            'complaint': 'N',
            'suppressed': 'O',
            'followUpCount': 'P',
            'lastFollowUpAt': 'Q',
            'status': 'R'
        }
        
        # Prepare batch update data using the actual sheet name
        data = []
        for field, value in updates.items():
            if field in column_map:
                col_letter = column_map[field]
                # Convert boolean to uppercase string for Google Sheets
                if isinstance(value, bool):
                    value = 'TRUE' if value else 'FALSE'
                
                # Use simple range format - Google Sheets handles "Sheet1!A1" correctly
                # Only escape if sheet name has special characters
                if ' ' in actual_sheet_name or "'" in actual_sheet_name or any(c in actual_sheet_name for c in ['@', '#', '$', '%', '^', '&', '*', '(', ')', '+', '=', '[', ']', '{', '}', '|', '\\', ':', ';', '"', '<', '>', ',', '.', '?', '/', '-']):
                    escaped = escape_sheet_name(actual_sheet_name)
                    range_str = f'{escaped}!{col_letter}{row_num}'
                else:
                    range_str = f'{actual_sheet_name}!{col_letter}{row_num}'
                
                data.append({
                    'range': range_str,
                    'values': [[str(value)]]
                })
        
        if data:
            try:
                response = sheet.values().batchUpdate(
                    spreadsheetId=spreadsheet_id,
                    body={
                        'valueInputOption': 'RAW',
                        'data': data
                    }
                ).execute()
                return True
            except Exception as update_error:
                print("Operation failed or could not be completed; sensitive details omitted.")
                return False
        else:
            print("Operation failed or could not be completed; sensitive details omitted.")
            return False
    
    except Exception as e:
        print("Operation failed or could not be completed; sensitive details omitted.")
        return False

def column_index_to_letter(index: int) -> str:
    """Convert column index (0-based) to Google Sheets column letter (A, B, ..., Z, AA, AB, ...)."""
    result = ''
    index += 1  # Convert to 1-based
    while index > 0:
        index -= 1
        result = chr(65 + (index % 26)) + result
        index //= 26
    return result

def update_master_sheet_status(
    master_spreadsheet_id: str,
    master_sheet_name: str,
    campaign_spreadsheet_id: str,
    updates: Dict[str, Any]
):
    """Update master spreadsheet status for a campaign.
    
    Finds the row in master spreadsheet by matching campaign_spreadsheet_id,
    then updates 'Last Processed' and 'Error' columns.
    """
    try:
        service = get_sheets_service()
        sheet = service.spreadsheets()
        
        # Get available sheets
        spreadsheet_meta = sheet.get(spreadsheetId=master_spreadsheet_id).execute()
        available_sheets = [s['properties']['title'] for s in spreadsheet_meta.get('sheets', [])]
        
        # Use provided sheet name or first available
        actual_sheet_name = master_sheet_name
        if master_sheet_name not in available_sheets and available_sheets:
            print("Operation failed or could not be completed; sensitive details omitted.")
            actual_sheet_name = available_sheets[0]
        
        # Read headers to find column indices
        header_range = f'{actual_sheet_name}!1:1'
        header_result = sheet.values().get(
            spreadsheetId=master_spreadsheet_id,
            range=header_range
        ).execute()
        
        headers = header_result.get('values', [[]])[0] if header_result.get('values') else []
        
        # Find column indices (case-insensitive)
        def find_col_index(name: str) -> int:
            name_lower = name.lower().strip()
            for idx, header in enumerate(headers):
                if header and header.lower().strip() == name_lower:
                    return idx
            return -1
        
        # Find "Spreadsheet ID" or "spreadsheetId" column (where we'll search for the campaign)
        spreadsheet_id_col = find_col_index('spreadsheet id')
        if spreadsheet_id_col == -1:
            spreadsheet_id_col = find_col_index('spreadsheetid')
        
        if spreadsheet_id_col == -1:
            print(f"ERROR: Could not find 'Spreadsheet ID' column in master sheet")
            return False
        
        # Find "Last Processed" column
        last_processed_col = find_col_index('last processed')
        if last_processed_col == -1:
            last_processed_col = find_col_index('lastprocessed')
        
        # Find "Error" column
        error_col = find_col_index('error')
        
        # Read all rows to find the matching spreadsheet ID
        data_range = f'{actual_sheet_name}!A:ZZ'
        data_result = sheet.values().get(
            spreadsheetId=master_spreadsheet_id,
            range=data_range
        ).execute()
        
        rows = data_result.get('values', [])
        row_num = None
        
        # Search for matching spreadsheet ID (skip header row)
        for idx, row in enumerate(rows[1:], start=2):  # Start from row 2 (skip header)
            if len(row) > spreadsheet_id_col and row[spreadsheet_id_col]:
                if str(row[spreadsheet_id_col]).strip() == str(campaign_spreadsheet_id).strip():
                    row_num = idx
                    break
        
        if not row_num:
            print("Operation failed or could not be completed; sensitive details omitted.")
            return False
        
        # Prepare batch update data
        data = []
        
        if 'lastProcessed' in updates and last_processed_col >= 0:
            col_letter = column_index_to_letter(last_processed_col)
            range_str = f'{actual_sheet_name}!{col_letter}{row_num}'
            data.append({
                'range': range_str,
                'values': [[updates['lastProcessed']]]
            })
        
        if 'error' in updates and error_col >= 0:
            col_letter = column_index_to_letter(error_col)
            range_str = f'{actual_sheet_name}!{col_letter}{row_num}'
            data.append({
                'range': range_str,
                'values': [[updates['error']]]
            })
            print("Operation failed or could not be completed; sensitive details omitted.")
        
        if data:
            sheet.values().batchUpdate(
                spreadsheetId=master_spreadsheet_id,
                body={
                    'valueInputOption': 'RAW',
                    'data': data
                }
            ).execute()
            return True
        else:
            print("Operation failed or could not be completed; sensitive details omitted.")
            return False
            
    except Exception as e:
        print("Operation failed or could not be completed; sensitive details omitted.")
        return False

def set_email_id_by_email(spreadsheet_id: str, email: str, email_id: str, sheet_name: str = 'Sheet1'):
    """Set emailId in column E for a given email address in column A."""
    result = update_recipient_fields(spreadsheet_id, email, {'emailId': email_id}, sheet_name)
    if not result:
        print("Operation failed or could not be completed; sensitive details omitted.")
    return result

def personalize_html(html: str, recipient: Dict[str, str]) -> str:
    """Replace {{placeholder}} with recipient data."""
    result = html
    for key, value in recipient.items():
        pattern = re.compile(r'\{\{' + re.escape(key) + r'\}\}', re.IGNORECASE)
        result = pattern.sub(lambda _: value or '', result)
    return result

def tracking_signing_key():
    key = os.environ.get('TRACKING_SIGNING_SECRET', '').encode('utf-8')
    if len(key) < 32:
        raise ValueError('TRACKING_SIGNING_SECRET must contain at least 32 UTF-8 bytes')
    return key


def assert_tracking_configured():
    tracking_signing_key()
    base = urlsplit(os.environ.get('NEXT_PUBLIC_BASE_URL', ''))
    if base.scheme not in ('http', 'https') or not base.hostname or base.username is not None or base.password is not None:
        raise ValueError('NEXT_PUBLIC_BASE_URL must be an HTTP(S) application URL without credentials')


def signed_tracking_url(action, email_id, spreadsheet_id=None, sheet_name=None, target=''):
    assert_tracking_configured()
    sheet_name = sheet_name or 'Sheet1'
    payload = json.dumps([1, action, email_id, spreadsheet_id or '', sheet_name, target or ''],
                         ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    signature = hmac.new(tracking_signing_key(), payload, hashlib.sha256).hexdigest()
    params = {'v': '1', 'emailId': email_id, 'sheetName': sheet_name}
    if spreadsheet_id:
        params['sheetId'] = spreadsheet_id
    if target:
        params['url'] = target
    params['sig'] = signature
    base_url = os.environ.get('NEXT_PUBLIC_BASE_URL', '').rstrip('/')
    return f'{base_url}/api/trk/{action}?{urlencode(params)}'


def inject_open_pixel(html: str, email_id: str, spreadsheet_id: str = None, sheet_name: str = None) -> str:
    """Inject tracking pixel into HTML.
    
    Gmail-friendly approach: Use a visible spacer image that looks legitimate
    instead of hidden tracking pixel (which Gmail blocks).
    """
    pixel_url = escape(signed_tracking_url('open', email_id, spreadsheet_id, sheet_name), quote=True)
    # Gmail-friendly: visible spacer image that looks legitimate
    pixel_tag = f'''
    <!-- Email spacer for layout -->
    <table border="0" cellpadding="0" cellspacing="0" width="100%" style="margin-top: 20px;">
      <tr>
        <td align="center" style="padding: 0;">
          <img src="{pixel_url}" alt=" " width="1" height="1" style="display: block; width: 1px; height: 1px; border: 0;" />
        </td>
      </tr>
    </table>
    '''
    
    # Insert before closing body tag or append
    if '</body>' in html:
        return html.replace('</body>', f'{pixel_tag}</body>')
    return html + pixel_tag

def inline_css(html: str) -> str:
    """Inline CSS styles (simple version - for production use premailer or similar)."""
    # For now, just return as-is. In production, use a library like premailer
    # or call an external service to inline CSS
    return html

def wrap_links_with_tracking(html: str, email_id: str, spreadsheet_id: str = None, sheet_name: str = None) -> str:
    """Wrap all links in HTML with click tracking that also marks email as seen.
    
    This works even when Gmail blocks pixel tracking.
    """
    tracking_signing_key()
    
    # Regex to match <a href="..."> tags
    # Pattern: <a followed by optional attributes, then href="..." or href='...', then optional attributes, then >
    link_pattern = re.compile(
        r'<a\s+([^>]*\s+)?href=["\']([^"\']+)["\']([^>]*)>',
        re.IGNORECASE
    )
    
    def replace_link(match):
        before = match.group(1) or ''
        url = unescape(match.group(2))
        after = match.group(3) or ''
        
        # Skip if it's already a tracking link or mailto/tel/anchor links
        if '/api/trk/' in url or url.startswith('mailto:') or url.startswith('tel:') or url.startswith('#'):
            return match.group(0)
        try:
            parsed = urlsplit(url)
            if parsed.scheme.lower() not in ('http', 'https') or not parsed.hostname or parsed.username is not None or parsed.password is not None:
                return match.group(0)
        except ValueError:
            return match.group(0)
        
        # Create tracking URL
        tracked_url = escape(signed_tracking_url('click', email_id, spreadsheet_id, sheet_name, url), quote=True)
        
        # Replace href with tracked URL
        return f'<a {before}href="{tracked_url}"{after}>'
    
    return link_pattern.sub(replace_link, html)

def add_view_in_browser_link(html: str, email_id: str, spreadsheet_id: str = None, sheet_name: str = None) -> str:
    """Add "View in browser" link that marks email as seen.
    
    This works even when Gmail blocks pixel tracking.
    """
    base = urlsplit(os.environ.get('NEXT_PUBLIC_BASE_URL', ''))
    target = f'{base.scheme}://{base.netloc}'
    view_url = escape(signed_tracking_url('click', email_id, spreadsheet_id, sheet_name, target), quote=True)
    
    view_link = f'''
    <div style="margin-top: 20px; padding-top: 20px; border-top: 1px solid #e0e0e0; text-align: center; font-size: 12px; color: #999;">
      <a href="{view_url}" style="color: #999; text-decoration: none;">View in browser</a>
    </div>
    '''
    
    # Insert before closing body tag or append
    if '</body>' in html:
        return html.replace('</body>', f'{view_link}</body>')
    return html + view_link

def send_email_ses(
    from_address: str,
    to: str,
    subject: str,
    html: str,
    email_id: str,
    spreadsheet_id: str = None,
    sheet_name: str = None,
    configuration_set: str = None
) -> Dict[str, Any]:
    """Send email via AWS SES."""
    try:
        params = {
            'Source': from_address,
            'Destination': {'ToAddresses': [to]},
            'Message': {
                'Subject': {'Data': subject, 'Charset': 'UTF-8'},
                'Body': {'Html': {'Data': html, 'Charset': 'UTF-8'}}
            },
            'Tags': [
                {'Name': 'emailId', 'Value': email_id}
            ]
        }
        
        # Add tracking headers
        if spreadsheet_id:
            params['Tags'].append({'Name': 'sheetId', 'Value': spreadsheet_id})
        if sheet_name:
            params['Tags'].append({'Name': 'sheetName', 'Value': sheet_name})
        
        # Add configuration set for event tracking
        if configuration_set:
            params['ConfigurationSetName'] = configuration_set
        
        response = ses_client.send_email(**params)
        
        return {
            'success': True,
            'messageId': response['MessageId']
        }
    
    except ClientError as e:
        error_msg = 'SES send failed'
        print("Operation failed or could not be completed; sensitive details omitted.")
        return {
            'success': False,
            'error': error_msg
        }
    except Exception as e:
        print("Operation failed or could not be completed; sensitive details omitted.")
        return {
            'success': False,
            'error': 'Email send failed'
        }

def is_suppressed(recipient, spreadsheet_id, sheet_name):
    """Check queued flags and current sheet; lookup failures stop sending."""
    def blocked(values):
        return any(str(values.get(key, '')).strip().lower() in
                   {'true', 'yes', 'y', '1', 'suppressed', 'unsubscribed', 'bounced', 'complaint'}
                   for key in ('suppressed', 'bounced', 'complaint', 'unsubscribed', 'status'))
    if blocked(recipient):
        return True
    if not spreadsheet_id:
        raise ValueError('Tracking spreadsheet required for suppression checks')
    rows = get_sheets_service().spreadsheets().values().get(
        spreadsheetId=spreadsheet_id,
        range=f'{escape_sheet_name(sheet_name)}!A:R').execute().get('values', [])
    for row in rows[1:]:
        if row and row[0].strip().lower() == recipient['email'].strip().lower():
            values = dict(zip(('bounced', 'bounceReason', 'complaint', 'suppressed'), row[11:15]))
            values['status'] = row[17] if len(row) > 17 else ''
            return blocked(values)
    # A successful lookup with no matching row means the recipient was removed.
    return True


def send_email_smtp(from_address, to, subject, html, email_id, **kwargs):
    """SMTP credentials come exclusively from the Lambda environment."""
    host, port, user, password = (os.environ.get(key) for key in
                                 ('SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS'))
    if not all((host, port, user, password)):
        raise ValueError('SMTP_HOST/PORT/USER/PASS must be configured on the worker')
    try:
        port = int(port)
        message = EmailMessage()
        message['From'], message['To'], message['Subject'] = from_address, to, subject
        message['Message-ID'] = f'<{email_id}@{user.split("@")[-1]}>'
        message.set_content('Please view the HTML version of this message.')
        message.add_alternative(html, subtype='html')
        context = ssl.create_default_context()
        client = smtplib.SMTP_SSL if port == 465 else smtplib.SMTP
        with client(host, port, timeout=30, **({'context': context} if port == 465 else {})) as server:
            if port != 465:
                server.starttls(context=context)
            server.login(user, password)
            if server.send_message(message):
                return {'success': False, 'error': 'SMTP recipient refused'}
        return {'success': True, 'messageId': message['Message-ID']}
    except Exception:
        print("SMTP send failed; sensitive details omitted.")
        return {'success': False, 'error': 'SMTP send failed'}


def process_campaign_job(job: Dict[str, Any]) -> Dict[str, Any]:
    """Process a single campaign job from SQS."""
    assert_tracking_configured()
    campaign_id = job['campaignId']
    subject = job['subject']
    html_content = job['htmlContent']
    recipients = job['recipients']
    default_spreadsheet_id = job.get('trackingSheetId')  # Fallback if recipient doesn't have one
    default_sheet_name = job.get('trackingSheetName', 'Sheet1')
    from_address = job['fromAddress']
    master_spreadsheet_id = job.get('masterSpreadsheetId')
    master_sheet_name = job.get('masterSheetName', 'Sheet1')
    configuration_set = os.environ.get('AWS_SES_CONFIGURATION_SET')
    provider = job.get('emailProvider', os.environ.get('EMAIL_PROVIDER', 'ses'))
    if provider not in ('ses', 'smtp'):
        raise ValueError('Unsupported email provider')

    # Resolve every suppression lookup before the first send. Transient failures
    # here can safely retry the whole SQS message without a successful prefix.
    preflight_suppressed = []
    for recipient in recipients:
        if not recipient.get('email', '').strip():
            preflight_suppressed.append(False)
            continue
        preflight_suppressed.append(is_suppressed(
            recipient,
            recipient.get('_campaignSpreadsheetId') or default_spreadsheet_id,
            recipient.get('_campaignSheetName') or default_sheet_name))

    # Update status to processing (use first recipient's spreadsheet or default)
    first_recipient_spreadsheet = None
    if recipients and len(recipients) > 0:
        first_recipient = recipients[0]
        first_recipient_spreadsheet = first_recipient.get('_campaignSpreadsheetId') or default_spreadsheet_id
    
    if first_recipient_spreadsheet:
        update_campaign_status(first_recipient_spreadsheet, campaign_id, {
            'status': 'processing'
        })
    
    results = {
        'sent': 0,
        'failed': 0,
        'suppressed': 0,
        'errors': []
    }
    
    # Inline CSS once for all recipients
    html_inlined = inline_css(html_content)
    
    for recipient_index, recipient in enumerate(recipients):
        email = recipient.get('email', '').strip()
        if not email:
            results['failed'] += 1
            results['errors'].append('Missing email address')
            continue
        
        # Use recipient's campaign spreadsheet if available (from master sheet), otherwise use default
        recipient_spreadsheet_id = recipient.get('_campaignSpreadsheetId') or default_spreadsheet_id
        recipient_sheet_name = recipient.get('_campaignSheetName') or default_sheet_name

        if preflight_suppressed[recipient_index]:
            results['suppressed'] += 1
            continue
        # Recheck for suppression changes since preflight. Do not replay an
        # already-sent prefix when a late lookup fails; skip this recipient.
        try:
            suppressed_now = is_suppressed(recipient, recipient_spreadsheet_id, recipient_sheet_name)
        except Exception:
            results['failed'] += 1
            results['errors'].append('Suppression recheck failed; recipient not sent')
            print("Suppression recheck failed; recipient not sent.")
            continue
        if suppressed_now:
            results['suppressed'] += 1
            continue

        # Generate unique email ID
        email_id = str(uuid.uuid4())
        
        # Personalize HTML
        html_personalized = personalize_html(html_inlined, recipient)
        
        # Add multiple tracking methods:
        # 1. Pixel tracking (works for non-Gmail clients)
        # 2. Link click tracking (works for Gmail - marks as seen when any link is clicked)
        # 3. "View in browser" link (works for Gmail - marks as seen when clicked)
        html_with_tracking = inject_open_pixel(html_personalized, email_id, recipient_spreadsheet_id, recipient_sheet_name)
        html_with_tracking = wrap_links_with_tracking(html_with_tracking, email_id, recipient_spreadsheet_id, recipient_sheet_name)
        html_with_tracking = add_view_in_browser_link(html_with_tracking, email_id, recipient_spreadsheet_id, recipient_sheet_name)
        
        # Set emailId in recipient's campaign spreadsheet before sending
        if recipient_spreadsheet_id:
            email_id_set = set_email_id_by_email(recipient_spreadsheet_id, email, email_id, recipient_sheet_name)
            if not email_id_set:
                print("Operation failed or could not be completed; sensitive details omitted.")
        else:
            print("Operation failed or could not be completed; sensitive details omitted.")
        
        # Send email
        result = (send_email_smtp if provider == 'smtp' else send_email_ses)(
            from_address=from_address,
            to=email,
            subject=subject,
            html=html_with_tracking,
            email_id=email_id,
            spreadsheet_id=recipient_spreadsheet_id,
            sheet_name=recipient_sheet_name,
            configuration_set=configuration_set
        )
        
        if result['success']:
            results['sent'] += 1
            # Update multiple fields immediately after successful send in recipient's campaign spreadsheet
            if recipient_spreadsheet_id:
                sent_updates = {'status': 'Sent'}
                if provider == 'smtp':
                    # Legacy follow-up eligibility uses SMTP acceptance as delivery.
                    # This is not confirmation of recipient inbox delivery.
                    sent_updates.update({
                        'delivered': True,
                        'deliveredAt': datetime.now(timezone.utc).isoformat().replace('+00:00', 'Z')
                    })
                # SES delivery fields remain owned by SNS delivery events.
                update_success = update_recipient_fields(
                    recipient_spreadsheet_id, email, sent_updates, recipient_sheet_name)
                if not update_success:
                    print("Operation failed or could not be completed; sensitive details omitted.")
            else:
                print("Operation failed or could not be completed; sensitive details omitted.")
        else:
            results['failed'] += 1
            error_msg = result.get('error', 'Unknown error')
            results['errors'].append('Email send failed')
            print("Operation failed or could not be completed; sensitive details omitted.")
            # Update status to "Failed" if send fails in recipient's campaign spreadsheet
            if recipient_spreadsheet_id:
                print("Operation failed or could not be completed; sensitive details omitted.")
                update_recipient_fields(recipient_spreadsheet_id, email, {
                    'status': 'Failed'
                }, recipient_sheet_name)
        
        # Update progress periodically (every 10 emails) - use first recipient's spreadsheet or default
        if first_recipient_spreadsheet and (results['sent'] + results['failed']) % 10 == 0:
            update_campaign_status(first_recipient_spreadsheet, campaign_id, {
                'sentCount': results['sent'],
                'failedCount': results['failed']
            })
    
    # Final status update in first recipient's spreadsheet or default
    if first_recipient_spreadsheet:
        update_campaign_status(first_recipient_spreadsheet, campaign_id, {
            'sentCount': results['sent'],
            'failedCount': results['failed'],
            'status': 'completed' if results['failed'] == 0 else 'completed',
            'completedAt': datetime.now(timezone.utc).isoformat().replace('+00:00', 'Z')
        })
    
    # Update master spreadsheet status if provided
    if master_spreadsheet_id:
        try:
            
            # Collect all unique campaign spreadsheet IDs that were processed
            processed_campaigns = set()
            for recipient in recipients:
                campaign_id = recipient.get('_campaignSpreadsheetId')
                if campaign_id:
                    processed_campaigns.add(campaign_id)
            
            # Also add default spreadsheet if it was used
            if default_spreadsheet_id:
                processed_campaigns.add(default_spreadsheet_id)

            # Update each campaign's row in master spreadsheet
            for campaign_spreadsheet_id in processed_campaigns:
                update_master_sheet_status(
                    master_spreadsheet_id,
                    master_sheet_name,
                    campaign_spreadsheet_id,
                    {
                        'lastProcessed': datetime.now(timezone.utc).isoformat().replace('+00:00', 'Z'),
                        'error': '' if results['failed'] == 0 else f"{results['failed']} emails failed"
                    }
                )
            
        except Exception as e:
            print("Operation failed or could not be completed; sensitive details omitted.")
    
    print(f"Campaign completed: {results['sent']} sent, {results['failed']} failed, {results['suppressed']} suppressed")
    return results

def process_durable_job(message):
    """Dispatch IDs only. HTTPSConnection never follows HTTP redirects."""
    if (not isinstance(message, dict) or set(message) != {'version', 'jobId'}
            or type(message.get('version')) is not int or message['version'] != 2
            or not isinstance(message.get('jobId'), str)
            or not re.fullmatch(r'[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}', message['jobId'])):
        raise ValueError('Invalid durable job message')
    raw_url = os.environ.get('REACHFLOW_APP_URL', '')
    secret = os.environ.get('WORKER_SECRET_TOKEN', '')
    try:
        base = urlsplit(raw_url)
        port = base.port
        if (base.scheme != 'https' or not base.hostname or base.username is not None
                or base.password is not None or base.path not in ('', '/')
                or base.query or base.fragment or '?' in raw_url or '#' in raw_url
                or any(character.isspace() or ord(character) < 32 for character in raw_url)
                or '\\' in raw_url or not secret
                or any(ord(character) < 33 or ord(character) > 126 for character in secret)):
            raise ValueError()
    except ValueError:
        raise ValueError('Invalid durable worker configuration') from None
    connection = None
    try:
        connection = http.client.HTTPSConnection(base.hostname, port=port, timeout=30,
                                                 context=ssl.create_default_context())
        connection.request('POST', '/api/internal/email-jobs/process',
                           body=json.dumps({'version': 2, 'jobId': message['jobId']}, separators=(',', ':')).encode('utf-8'),
                           headers={'Content-Type': 'application/json', 'Authorization': 'Bearer ' + secret})
        response = connection.getresponse()
        # Never read or log a response body, including provider error details.
        if response.status != 200:
            raise RuntimeError()
        return {'status': 'ok'}
    except Exception:
        raise RuntimeError('Durable job processing failed') from None
    finally:
        if connection is not None:
            try:
                connection.close()
            except Exception:
                pass


def lambda_handler(event, context):
    """
    AWS Lambda handler for SQS trigger.
    Processes campaign jobs from SQS queue.
    """
    print(f"=== Lambda Invocation Started ===")
    
    if not event.get('Records'):
        print("WARNING: No records in event")
        return {
            'statusCode': 200,
            'body': json.dumps('No records to process')
        }
    
    for idx, record in enumerate(event.get('Records', [])):
        message_body = None
        try:
            
            # Parse SQS message
            message_body = json.loads(record['body'])
            
            mode = os.environ.get('PERSISTENCE_MODE', 'sheets')
            if mode not in ('sheets', 'postgres'):
                raise ValueError('Invalid persistence mode')
            if not isinstance(message_body, dict):
                raise ValueError('Invalid campaign message')
            if message_body.get('version') == 2:
                process_durable_job(message_body)
            elif mode == 'postgres':
                # Drain legacy queues before cutover; v1 must reach the DLQ.
                raise ValueError('Legacy jobs disabled in postgres mode')
            elif 'version' in message_body and (type(message_body['version']) is not int or message_body['version'] != 1):
                raise ValueError('Unsupported campaign message version')
            else:
                process_campaign_job(message_body)

        except json.JSONDecodeError as e:
            error_msg = 'Invalid campaign message JSON'
            print("Operation failed or could not be completed; sensitive details omitted.")
            # Malformed messages must reach the DLQ without exposing their body.
            raise ValueError("Invalid campaign message JSON") from None
            
        except Exception as e:
            error_msg = 'Campaign processing failed'
            print("Operation failed or could not be completed; sensitive details omitted.")
            
            # Update campaign status to failed
            if (isinstance(message_body, dict) and message_body
                    and os.environ.get('PERSISTENCE_MODE', 'sheets') == 'sheets'
                    and message_body.get('version', 1) == 1):
                try:
                    spreadsheet_id = message_body.get('trackingSheetId')
                    campaign_id = message_body.get('campaignId')
                    if spreadsheet_id and campaign_id:
                        print("Operation failed or could not be completed; sensitive details omitted.")
                        update_campaign_status(
                            spreadsheet_id,
                            campaign_id,
                            {
                                'status': 'failed',
                                'error': error_msg[:500]  # Limit error length
                            }
                        )
                except Exception as update_error:
                    print("Operation failed or could not be completed; sensitive details omitted.")
            
            # Trigger SQS retry/DLQ without logging the original exception.
            raise RuntimeError("Campaign processing failed") from None
    
    print(f"=== Lambda Invocation Completed ===")
    return {
        'statusCode': 200,
        'body': json.dumps('Processed successfully')
    }
