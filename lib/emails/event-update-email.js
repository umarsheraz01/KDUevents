// =============================================================================
// lib/emails/event-update-email.js — EMAILS SENT TO STUDENTS ABOUT CHANGES
// -----------------------------------------------------------------------------
// eventChangeEmail(name, evt, changes)  → an event they registered for moved
//     changes: [{ label: 'Venue', from: 'Hall A', to: 'Hall B' }, …]
// eventCancelledEmail(name, evt)        → an event they registered for was cancelled
// announcementEmail(name, title, message) → an update the admin sent to all students
// Each returns { subject, text, html }.
// =============================================================================
const { SITE_URL } = require('../config');
const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const PORTAL = () => `${SITE_URL}/login.html`;

// The shared look of every KDU Events email
function layout({ badge, badgeStyle, bodyHtml }) {
  return `<!DOCTYPE html>
<html><body style="margin:0;padding:24px;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;">
    <tr><td style="background:#0b192c;padding:20px 24px;color:#ffffff;font-size:20px;font-weight:800;">KDU <span style="color:#ff3b30;">EVENTS</span></td></tr>
    <tr><td style="padding:24px;color:#0f172a;font-size:15px;line-height:1.6;">
      <p style="margin:0 0 6px;display:inline-block;padding:4px 12px;border-radius:999px;font-size:12px;font-weight:700;${badgeStyle}">${esc(badge)}</p>
      ${bodyHtml}
      <p style="margin:20px 0 0;"><a href="${esc(PORTAL())}" style="display:inline-block;background:#e63946;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:999px;">Open the KDU Events portal</a></p>
      <p style="margin:20px 0 0;color:#94a3b8;font-size:12px;">You get this email because you have a KDU Events account.</p>
    </td></tr>
  </table>
</body></html>`;
}
const para = (t) => `<p style="margin:12px 0;">${esc(t)}</p>`;
const multiline = (t) => `<p style="margin:12px 0;white-space:pre-line;">${esc(t)}</p>`;

function eventChangeEmail(name, evt, changes) {
  const subject = `Event update: ${evt.title} has changed`;
  const intro = [`Hi ${name || 'there'},`, `There is a change to "${evt.title}", an event you registered for:`];
  const outro = `Your registration and QR event pass stay the same, so you don't need to do anything. If you can no longer come, please cancel your registration in the portal so someone else can take your seat.`;
  const text = intro.join('\n\n') + '\n\n' +
    changes.map(c => `${c.label}: ${c.to}   (was: ${c.from || '—'})`).join('\n') +
    `\n\n${outro}\n\nPortal: ${PORTAL()}\n\nKDU Events`;
  const rows = changes.map(c => `
        <tr>
          <td style="padding:8px 12px;border-top:1px solid #e2e8f0;font-weight:700;width:90px;vertical-align:top;">${esc(c.label)}</td>
          <td style="padding:8px 12px;border-top:1px solid #e2e8f0;">
            <span style="color:#166534;font-weight:700;">${esc(c.to)}</span><br>
            <span style="color:#94a3b8;text-decoration:line-through;font-size:13px;">${esc(c.from || '—')}</span>
          </td>
        </tr>`).join('');
  const html = layout({
    badge: 'Event changed', badgeStyle: 'background:#fef3c7;color:#92400e;',
    bodyHtml: intro.map(para).join('') +
      `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:12px 0;border:1px solid #e2e8f0;border-radius:8px;border-collapse:separate;font-size:14px;">${rows}</table>` +
      para(outro)
  });
  return { subject, text, html };
}

function eventCancelledEmail(name, evt) {
  const subject = `Event cancelled: ${evt.title}`;
  const when = [evt.date, evt.venue].filter(Boolean).join(' · ');
  const lines = [
    `Hi ${name || 'there'},`,
    `We're sorry: "${evt.title}", an event you registered for, has been cancelled.`,
    ...(when ? [`It was planned for ${when}.`] : []),
    `Your registration and QR event pass have been removed. If you paid for this event, please contact the KDU Events team about a refund.`,
    `You can find other upcoming events in the portal.`
  ];
  const text = lines.join('\n\n') + `\n\nPortal: ${PORTAL()}\n\nKDU Events`;
  const html = layout({ badge: 'Event cancelled', badgeStyle: 'background:#fee2e2;color:#991b1b;', bodyHtml: lines.map(para).join('') });
  return { subject, text, html };
}

function announcementEmail(name, title, message) {
  const subject = `KDU Events update: ${title}`;
  const text = `Hi ${name || 'there'},\n\n${title}\n\n${message}\n\nYou can also see this update in the portal (Notifications).\n\nPortal: ${PORTAL()}\n\nKDU Events`;
  const html = layout({
    badge: 'Campus update', badgeStyle: 'background:#dbeafe;color:#1e40af;',
    bodyHtml: para(`Hi ${name || 'there'},`) +
      `<h2 style="margin:16px 0 4px;font-size:18px;color:#0b192c;">${esc(title)}</h2>` +
      multiline(message)
  });
  return { subject, text, html };
}

module.exports = { eventChangeEmail, eventCancelledEmail, announcementEmail };
