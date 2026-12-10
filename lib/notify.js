// =============================================================================
// lib/notify.js — EMAIL MANY STUDENTS AT ONCE (in the background)
// -----------------------------------------------------------------------------
// emailStudents(students, buildMail, label)
//   students:  [{ name, email }, …]  (duplicates and empty emails are skipped)
//   buildMail: (student) → { subject, text, html }
// Returns straight away with how many emails will be sent; the emails go out one
// after another in the background, so the admin doesn't wait. A failed email is
// logged and the rest still go out. Nothing is sent when email isn't set up.
// =============================================================================
const { sendMail, mailerReady } = require('./mailer');

const GAP_MS = 150; // small pause between emails, to stay friendly with the email service

function emailStudents(students, buildMail, label = 'Notification') {
  if (!mailerReady()) return 0;
  const seen = new Set();
  const list = (students || []).filter(s => {
    const email = s && String(s.email || '').trim().toLowerCase();
    if (!email || seen.has(email)) return false;
    seen.add(email);
    return true;
  });
  if (!list.length) return 0;

  (async () => {
    let sent = 0;
    for (const s of list) {
      try {
        await sendMail({ to: s.email, ...buildMail(s) });
        sent++;
      } catch (err) {
        console.error(`${label} email to ${s.email} failed:`, err.message);
      }
      await new Promise(r => setTimeout(r, GAP_MS));
    }
    console.log(`${label}: ${sent}/${list.length} emails sent`);
  })();
  return list.length;
}

module.exports = { emailStudents };
