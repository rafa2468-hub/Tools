// Lift Log backup. Runs inside your own Google account and keeps dated copies of your workouts
// in a Drive folder called "Lift Log Backups". Nothing goes anywhere else.
//
// Setup: paste this into a new project at https://script.new and save. Click Deploy, New deployment,
// the gear, Web app. Set Execute as: Me and Who has access: Anyone, then Deploy and allow the permissions.
// Open the Web app URL once: it emails you your backup link. Paste that link into Lift Log, Settings.
var FOLDER_NAME = 'Lift Log Backups', KEEP = 30, MAX_CHARS = 20000000, EMAIL_GAP = 24 * 3600 * 1000;

function reply(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function words(t) { return ContentService.createTextOutput(t).setMimeType(ContentService.MimeType.TEXT); }
function props() { return PropertiesService.getScriptProperties(); }
function secret() {
  var p = props(), s = p.getProperty('key');
  if (!s) { s = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''); p.setProperty('key', s); }
  return s;
}
function folder() {
  var p = props(), id = p.getProperty('folder');
  if (id) { try { var f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) { } }
  var made = DriveApp.createFolder(FOLDER_NAME); p.setProperty('folder', made.getId()); return made;
}
// Newest first. The file name carries the time and the workout count, so there's nothing else to keep in step.
function backups() {
  var it = folder().getFiles(), out = [];
  while (it.hasNext()) {
    var f = it.next(), m = f.getName().match(/^lift-log-(\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d-\d{3})-(\d+)w\.json$/);
    if (m) out.push({ file: f, stamp: m[1], workouts: +m[2] });
  }
  out.sort(function (a, b) { return a.stamp < b.stamp ? 1 : a.stamp > b.stamp ? -1 : 0; });
  return out;
}
// Opening the plain address emails the link to the account owner only, at most once a day.
function emailLink() {
  var url = ScriptApp.getService().getUrl();
  if (!/\/exec$/.test(url || '')) return words('Deploy this as a web app first, then open the Web app URL.');
  var p = props(), last = +(p.getProperty('mailed') || 0);
  if (Date.now() - last < EMAIL_GAP) return words('Your Lift Log backup link was already emailed to you. Search your Gmail for "Lift Log backup link".');
  folder();
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), 'Lift Log backup link',
    'This is your Lift Log backup link. Copy all of it, then paste it into Lift Log under Settings, Google backup:\n\n' +
    url + '?key=' + secret() + '\n\nKeep this email. On a new phone, install Lift Log, paste this link in the same place, and your workouts come back.\n\n' +
    "Anyone with this link can read your workouts, so don't share it.");
  p.setProperty('mailed', String(Date.now()));
  return words('Done. Check your Gmail for "Lift Log backup link".');
}
function doGet(e) {
  var q = (e && e.parameter) || {};
  if (!q.key) return emailLink();
  if (q.key !== secret()) return reply({ ok: false, code: 'key' });
  if (q.action !== 'info' && q.action !== 'latest') return words('This is your Lift Log backup link. Copy it and paste it into Lift Log under Settings, Google backup.');
  var list = backups();
  if (!list.length) return reply({ ok: true, empty: true });
  var b = list[0], r = { ok: true, at: b.file.getDateCreated().getTime(), workouts: b.workouts };
  if (q.action === 'latest') r.text = b.file.getBlob().getDataAsString();
  return reply(r);
}
function doPost(e) {
  var b, parsed;
  try { b = JSON.parse(e.postData.contents); } catch (x) { return reply({ ok: false, code: 'bad' }); }
  if (!b || b.key !== secret()) return reply({ ok: false, code: 'key' });
  if (b.action !== 'save' || typeof b.text !== 'string' || b.text.length > MAX_CHARS || !(b.workouts >= 0)) return reply({ ok: false, code: 'bad' });
  try { parsed = JSON.parse(b.text); } catch (x) { return reply({ ok: false, code: 'bad' }); }
  if (!parsed || parsed.app !== 'liftlog') return reply({ ok: false, code: 'bad' });
  var lock = LockService.getScriptLock();
  try { lock.waitLock(20000); } catch (x) { return reply({ ok: false, code: 'busy' }); }
  try {
    var list = backups();
    if (list.length && b.workouts < list[0].workouts && !b.force) return reply({ ok: false, code: 'smaller', have: list[0].workouts, sent: b.workouts });
    var now = new Date(), name = 'lift-log-' + Utilities.formatDate(now, 'UTC', 'yyyy-MM-dd_HH-mm-ss-SSS') + '-' + b.workouts + 'w.json';
    folder().createFile(name, b.text, 'application/json');
    backups().slice(KEEP).forEach(function (x) { x.file.setTrashed(true); });
    return reply({ ok: true, at: now.getTime(), workouts: b.workouts });
  } finally { lock.releaseLock(); }
}
