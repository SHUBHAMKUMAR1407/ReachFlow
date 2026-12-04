// Quick script to check available sheets in your Google Sheet


async function checkSheets() {
  const { google } = await import('googleapis');
  try {
    const auth = new google.auth.GoogleAuth({
      keyFile: process.env.GOOGLE_SERVICE_ACCOUNT_KEY_FILE,
      scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
    });

    const sheets = google.sheets({ version: 'v4', auth });
    const spreadsheetId = process.env.DEFAULT_TRACKING_SHEET_ID;
    if (!spreadsheetId || !process.env.GOOGLE_SERVICE_ACCOUNT_KEY_FILE) throw new Error('Configure the tracking sheet and service-account file');

    const response = await sheets.spreadsheets.get({
      spreadsheetId,
    });

    console.log('Available sheets:');
    response.data.sheets.forEach((sheet, index) => {
      console.log(`  ${index + 1}. "${sheet.properties.title}" (ID: ${sheet.properties.sheetId})`);
    });
  } catch {
    console.error('Unable to inspect spreadsheet; check server configuration.');
  }
}

checkSheets().catch(() => {
  console.error('Spreadsheet inspection could not start; check configuration.');
  process.exitCode = 1;
});

