// =============================================================================
// lib/emails/review-email.js — EMAIL TO A DEPARTMENT HEAD AFTER THE MAIN ADMIN
// APPROVES OR REJECTS THE EVENT THEY SUBMITTED
// -----------------------------------------------------------------------------
// reviewEmail("approve" | "reject", event, reason) → { subject, text, html }
// =============================================================================
const { SITE_URL } = require('../config');
const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function reviewEmail(action, evt, reason) {
  const approved = action === 'approve';
  const title = evt.title || 'your event';
  const portal = `${SITE_URL}/login.html`;
  const subject = approved ? `Event approved: ${title}` : `Event not approved: ${title}`;
  const lines = approved
    ? [`Your event "${title}" was approved by the KDU Events admin.`, 'It is now visible to students, who can register for it.']
    : [`Your event "${title}" was not approved by the KDU Events admin.`, `Reason: ${reason}`, 'You can edit the event in the admin portal (Events & attendance → Your submissions) and submit it again.'];
  const when = [evt.date, evt.venue].filter(Boolean).join(' · ');
  const text = lines.join('\n\n') + (when ? `\n\nEvent: ${when}` : '') + `\n\nAdmin portal: ${portal}\n\nKDU Events`;
  const html = `<!DOCTYPE html>
<html><body style="margin:0;padding:24px;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;">
    <tr><td style="background:#0b192c;padding:20px 24px;color:#ffffff;font-size:20px;font-weight:800;">KDU <span style="color:#ff3b30;">EVENTS</span></td></tr>
    <tr><td style="padding:24px;color:#0f172a;font-size:15px;line-height:1.6;">
      <p style="margin:0 0 6px;display:inline-block;padding:4px 12px;border-radius:999px;font-size:12px;font-weight:700;background:${approved ? '#dcfce7;color:#166534' : '#fee2e2;color:#991b1b'};">${approved ? 'Event approved' : 'Event not approved'}</p>
      ${lines.map(l => `<p style="margin:12px 0;white-space:pre-wrap;">${esc(l)}</p>`).join('')}
      ${when ? `<p style="margin:12px 0;color:#64748b;font-size:13px;">${esc(when)}</p>` : ''}
      <p style="margin:20px 0 0;"><a href="${esc(portal)}" style="display:inline-block;background:#e63946;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:999px;">Open the admin portal</a></p>
    </td></tr>
  </table>
</body></html>`;
  return { subject, text, html };
}

module.exports = reviewEmail;
