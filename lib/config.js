// =============================================================================
// lib/config.js — SETTINGS READ FROM THE .env FILE
// -----------------------------------------------------------------------------
// Every secret or setting the server needs lives here, in one place.
// Locally they come from the .env file; on Render they come from the
// "Environment" settings page. Nothing secret is written in the code.
// =============================================================================
require('dotenv').config();
const crypto = require('crypto');

// MongoDB Atlas connection string (contains the database password)
const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/kdu_events';

// The ONE admin account allowed into the Admin Portal
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || '').toLowerCase().trim();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';

// Sending emails (see lib/mailer.js):
//   BREVO_API_KEY  Brevo API key - used when set (needed on Render)
//   EMAIL_USER / EMAIL_PASS  Gmail account - fallback when there's no Brevo key
//   MAIL_FROM      sender address (default EMAIL_USER); must be verified in Brevo
const EMAIL_USER = process.env.EMAIL_USER;
const EMAIL_PASS = process.env.EMAIL_PASS;
const BREVO_API_KEY = (process.env.BREVO_API_KEY || '').trim();
const MAIL_FROM = (process.env.MAIL_FROM || EMAIL_USER || '').trim();

// Inbox that receives "Host an event" and "Book a venue" requests
const REQUESTS_EMAIL = (process.env.REQUESTS_EMAIL || 'admin@kduevents.co.kr').trim();

// The website's address, used for links inside emails (e.g. "reset your password").
// Links open on the page the request came from when that's the live site or your
// own computer (Live Server); otherwise on this address.
const SITE_URL = (process.env.SITE_URL || 'https://kduevents.co.kr').trim().replace(/\/+$/, '');

// Secret used to sign login sessions, and how long a login lasts
let SESSION_SECRET = process.env.SESSION_SECRET;
if (!SESSION_SECRET) {
  SESSION_SECRET = crypto.randomBytes(32).toString('hex');
  console.warn('SESSION_SECRET is not set - using a temporary one (everyone is signed out when the server restarts).');
}
// A login lasts at most 12 hours. (The portal also forgets it as soon as the tab is
// closed; this limit covers browsers that reopen closed tabs on restart.)
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
  console.warn('ADMIN_EMAIL / ADMIN_PASSWORD are not set - the Admin Portal is disabled.');
}

// Port: Render chooses it automatically; locally it comes from .env (5050)
const PORT = process.env.PORT || 3000;

// DEPARTMENT HEADS: extra admin-portal accounts that only see their own department.
// One env setting, accounts separated by ";", each "email|password|Department":
//   DEPT_HEAD_ACCOUNTS=sc@kduevents.co.kr|secret|Smart Computing;ai@kduevents.co.kr|secret|AI (Artificial Intelligence)
// The department must be written exactly like the choice students pick in the forms.
// Passwords live only in .env / Render (never in the code on GitHub).
const DEPT_HEADS = String(process.env.DEPT_HEAD_ACCOUNTS || '')
  .split(';')
  .map(part => part.split('|').map(x => x.trim()))
  .filter(([email, password, dept]) => email && password && dept)
  .map(([email, password, dept]) => ({ email: email.toLowerCase(), password, dept }));

// CARD PAYMENTS (Toss Payments). Keys from developers.tosspayments.com:
//   TOSS_CLIENT_KEY  test_ck_… / live_ck_…  (public: the page uses it to open the card window)
//   TOSS_SECRET_KEY  test_sk_… / live_sk_…  (secret: only this server uses it, to confirm payments)
// Without both keys the "Pay by card" option is simply hidden (bank transfer still works).
const TOSS_CLIENT_KEY = (process.env.TOSS_CLIENT_KEY || '').trim();
const TOSS_SECRET_KEY = (process.env.TOSS_SECRET_KEY || '').trim();
const TOSS_API_BASE = (process.env.TOSS_API_BASE || 'https://api.tosspayments.com').trim().replace(/\/+$/, '');

module.exports = {
  MONGO_URI, ADMIN_EMAIL, ADMIN_PASSWORD, EMAIL_USER, EMAIL_PASS, BREVO_API_KEY, MAIL_FROM, REQUESTS_EMAIL, SITE_URL,
  SESSION_SECRET, SESSION_TTL_MS, PORT, DEPT_HEADS, TOSS_CLIENT_KEY, TOSS_SECRET_KEY, TOSS_API_BASE
};
