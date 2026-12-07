// =============================================================================
// server.js — START HERE (KDU EVENTS BACKEND)
// -----------------------------------------------------------------------------
// This file only wires the pieces together. The real work lives in:
//
//   lib/config.js        settings and secrets from .env
//   lib/db.js            MongoDB connection + starter events
//   lib/security.js      passwords, login tokens, login limits
//   lib/auth.js          requireAuth / requireAdmin route guards
//   lib/helpers.js       small shared tools (activity log, seat counts…)
//   models/              what each kind of database record looks like
//   routes/              the API: one file per area (see the list below)
//
// Run locally with:  npm start   (http://localhost:5050)
// Live on Render at: https://kduevents.onrender.com
// =============================================================================
const express = require('express');
const cors = require('cors');
const { PORT } = require('./lib/config');
const { connectDatabase } = require('./lib/db');

const app = express();

// ---- 1. Read JSON request bodies --------------------------------------------
// Normal requests may be up to 100 KB. Image uploads set their own bigger limit
// in their route, so they are skipped here: banners (/api/admin/images) and
// payment receipts (/api/events/:id/receipt).
const smallJson = express.json({ limit: '100kb' });
const isUpload = (p) => p === '/api/admin/images' || /^\/api\/events\/[^/]+\/receipt$/.test(p);
app.use((req, res, next) => (isUpload(req.path) ? next() : smallJson(req, res, next)));

// ---- 2. Allow the website (GitHub Pages) to call this server ----------------
app.use(cors());

// ---- 3. Connect to MongoDB ----------------------------------------------------
connectDatabase();

// ---- 4. API routes -----------------------------------------------------------
app.use('/api/events', require('./routes/events'));   // event listing + registration form
app.use('/api/auth', require('./routes/auth'));       // sign up, sign in, restore session
app.use('/api', require('./routes/student'));         // saved events, announcements
app.use('/api/payments', require('./routes/payments'));  // card payments (Toss Payments)
app.use('/api/admin', require('./routes/admin'));     // admin portal (dashboard, events, participant list…)
app.use('/api/images', require('./routes/images'));   // uploaded event banners
app.use('/api', require('./routes/newsletter'));      // newsletter sign-up + welcome email
app.use('/api/requests', require('./routes/requests')); // host-an-event + book-a-venue forms → email to admin

// ---- 5. Friendly errors for bad request bodies -------------------------------
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.too.large') return res.status(413).json({ message: 'The upload is too large. Please use a smaller image.' });
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ message: 'Invalid request.' });
  next(err);
});

// ---- 6. Start listening ------------------------------------------------------
app.listen(PORT, () => console.log(`KDU Events Server running on port ${PORT}`));
