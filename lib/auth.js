// =============================================================================
// lib/auth.js — WHO IS MAKING THIS REQUEST?
// -----------------------------------------------------------------------------
// requireAuth    route guard: the request must carry a valid login token
//                (sets req.user to the student's database record, or to the admin)
// requireAdmin   route guard: the request must come from the MAIN admin account
// requireStaff   route guard: the main admin OR a department head
//                (department heads see only their own department; routes check req.user.dept)
// adminUser()    the admin's profile (the admin is not stored in the database)
// deptHeadUser() a department head's profile (accounts come from DEPT_HEAD_ACCOUNTS in .env)
// publicUser()   the safe parts of a student record to send to the browser
//                (never the password hash)
// =============================================================================
const { ADMIN_EMAIL, SESSION_TTL_MS, DEPT_HEADS } = require('./config');
const { readToken } = require('./security');
const { dbOnline } = require('./db');
const User = require('../models/user');
const RevokedToken = require('../models/revoked-token');

// The signature part of a token ("<payload>.<signature>") identifies it
const tokenSig = (token) => String(token || '').split('.')[1] || '';

// Has this token been signed out? (if the database is down we can't check, so allow it)
async function isRevoked(token) {
  if (!dbOnline()) return false;
  return Boolean(await RevokedToken.exists({ sig: tokenSig(token) }));
}

function adminUser() {
  return { name: 'KDU Admin', email: ADMIN_EMAIL, role: 'admin', studentId: 'ADMIN', dept: 'Administration' };
}

// Department head accounts (from .env), looked up by email
const findDeptHead = (email) => DEPT_HEADS.find(h => h.email === String(email || '').toLowerCase().trim()) || null;

function deptHeadUser(head) {
  const short = head.dept.replace(/\s*\(.*\)\s*$/, '');   // "IHM (International Hotel Management)" → "IHM"
  return { name: `${short} Department Head`, email: head.email, role: 'dept', dept: head.dept, studentId: 'DEPT' };
}

function publicUser(u) {
  return { name: u.name, email: u.email, role: 'student', studentId: u.studentId, dept: u.dept, phone: u.phone || '',
    firstVisit: u.loginCount === 1 };   // signed up and hasn't signed in again yet
}

// Reads "Authorization: Bearer <token>" and loads the signed-in user
async function requireAuth(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    const payload = readToken(token);
    if (!payload) return res.status(401).json({ message: 'Your session has expired. Please sign in again.' });
    if (await isRevoked(token)) return res.status(401).json({ message: 'You have signed out. Please sign in again.' });
    req.token = token;
    req.tokenExp = payload.exp;

    // Admin token: only valid for the admin email set in .env
    if (payload.role === 'admin') {
      if (!ADMIN_EMAIL || payload.email !== ADMIN_EMAIL) return res.status(401).json({ message: 'Please sign in again.' });
      req.user = adminUser();
      return next();
    }

    // Department head token: the account must still exist in .env with the same department
    if (payload.role === 'dept') {
      const head = findDeptHead(payload.email);
      if (!head || head.dept !== payload.dept) return res.status(401).json({ message: 'Please sign in again.' });
      req.user = deptHeadUser(head);
      return next();
    }

    // Student token: load the account from the database
    if (!dbOnline()) return res.status(503).json({ message: 'The database is unavailable. Please try again shortly.' });
    const user = await User.findById(payload.uid);
    if (!user) return res.status(401).json({ message: 'Account not found. Please sign in again.' });
    // Password was reset after this login was made → this login no longer counts
    if (user.passwordChangedAt && payload.iat < user.passwordChangedAt.getTime()) {
      return res.status(401).json({ message: 'Your password was changed. Please sign in again.' });
    }
    req.user = user;
    next();
  } catch (err) {
    res.status(401).json({ message: 'Please sign in again.' });
  }
}

function requireAdmin(req, res, next) {
  requireAuth(req, res, () => {
    if (req.user.role !== 'admin') return res.status(403).json({ message: 'Admin access only.' });
    if (!dbOnline()) return res.status(503).json({ message: 'The database is unavailable. Please try again shortly.' });
    next();
  });
}

// The main admin or a department head (admin portal)
function requireStaff(req, res, next) {
  requireAuth(req, res, () => {
    if (req.user.role !== 'admin' && req.user.role !== 'dept') return res.status(403).json({ message: 'Admin access only.' });
    if (!dbOnline()) return res.status(503).json({ message: 'The database is unavailable. Please try again shortly.' });
    next();
  });
}

// Signs a token out for good (used by POST /api/auth/logout)
async function revokeToken(token, exp) {
  if (!dbOnline()) return;
  await RevokedToken.updateOne(
    { sig: tokenSig(token) },
    { $setOnInsert: { expiresAt: new Date(exp) } },
    { upsert: true }
  );
}

module.exports = { requireAuth, requireAdmin, requireStaff, adminUser, deptHeadUser, findDeptHead, publicUser, revokeToken };
