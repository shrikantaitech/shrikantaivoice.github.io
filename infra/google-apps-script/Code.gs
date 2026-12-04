/**
 * FREE Google Apps Script Lead Receiver for Aditi AI Receptionist (₹0/month).
 * Paste into https://script.google.com attached to a Google Sheet, then deploy as Web App (Access: Anyone).
 */
function doPost(e) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(['Timestamp', 'Clinic', 'Patient Name', 'Mobile', 'Reason', 'Preferred Slot', 'Urgent', 'Language']);
  }

  var data = JSON.parse(e.postData.contents);
  sheet.appendRow([
    new Date(),
    data.clinicName || '',
    data.patientName || '',
    data.mobile || '',
    data.reason || '',
    data.preferredSlot || '',
    data.urgent ? 'URGENT' : 'Normal',
    data.language || 'en'
  ]);

  return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
}
