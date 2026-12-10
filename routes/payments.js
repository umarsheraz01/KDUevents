// =============================================================================
// routes/payments.js — CARD PAYMENTS FOR PAID EVENTS (Toss Payments)
// -----------------------------------------------------------------------------
// GET  /api/payments/config         is card payment switched on? (+ the public client key)
// POST /api/payments/card/start     { eventId } → order details for the Toss card window
// POST /api/payments/card/confirm   { paymentKey, orderId, amount } → confirm with Toss, mark paid
//
// How a card payment works:
//   1. The student presses "Pay by card" (student portal → pass window).
//   2. /card/start creates an order number for their registration.
//   3. The page opens the Toss Payments card window (Korean cards, or Visa /
//      Mastercard / JCB / UnionPay / AMEX in the international window).
//   4. Toss sends the student back to the portal with paymentKey, orderId, amount.
//   5. /card/confirm checks the amount and asks Toss to complete the payment
//      (POST /v1/payments/confirm, secret key). Status "DONE" → the registration
//      is "paid" and the QR pass appears straight away (no admin approval needed).
// Test keys (test_ck_… / test_sk_…) move no real money; live keys need a merchant contract.
// =============================================================================
const express = require('express');
const crypto = require('crypto');
const mongoose = require('mongoose');
const router = express.Router();

const { TOSS_CLIENT_KEY, TOSS_SECRET_KEY, TOSS_API_BASE } = require('../lib/config');
const { requireAuth } = require('../lib/auth');
const { cleanText, logActivity, UNPAID, isPublicEvent } = require('../lib/helpers');
const { sendMail, mailerReady } = require('../lib/mailer');
const paymentEmail = require('../lib/emails/payment-email');
const Event = require('../models/event');
const Registration = require('../models/registration');

const cardEnabled = () => Boolean(TOSS_CLIENT_KEY && TOSS_SECRET_KEY);

// ---- 1. Is card payment available? ---------------------------------------------
router.get('/config', (req, res) => {
  res.json({
    cardEnabled: cardEnabled(),
    clientKey: cardEnabled() ? TOSS_CLIENT_KEY : '',
    testMode: TOSS_CLIENT_KEY.startsWith('test_')
  });
});

// ---- 2. Start a card payment ------------------------------------------------------
router.post('/card/start', requireAuth, async (req, res) => {
  if (req.user.role === 'admin') return res.status(403).json({ message: 'The admin account cannot pay for events.' });
  if (!cardEnabled()) return res.status(503).json({ message: 'Card payment is not available yet. Please pay by bank transfer.' });
  try {
    const eventId = String(req.body.eventId || '');
    if (!mongoose.isValidObjectId(eventId)) return res.status(404).json({ message: 'Event not found.' });
    const [evt, reg] = await Promise.all([
      Event.findById(eventId, 'title price startsAt status').lean(),
      Registration.findOne({ eventId, user: req.user._id })
    ]);
    if (!evt || !isPublicEvent(evt)) return res.status(404).json({ message: 'Event not found.' });
    if (!reg) return res.status(404).json({ message: 'Please register for the event first.' });
    if (!UNPAID.includes(reg.paymentStatus)) return res.status(400).json({ message: 'This registration is already paid (or free).' });
    if (evt.startsAt && new Date(evt.startsAt) < new Date()) return res.status(400).json({ message: 'This event has already started.' });

    const amount = Number(reg.amount || evt.price) || 0;
    if (amount < 100) return res.status(400).json({ message: 'This event has no ticket price.' });
    // Order number: letters/digits only, 6–64 characters, new for every attempt
    reg.cardOrderId = 'KDU' + String(reg._id) + crypto.randomBytes(4).toString('hex');
    reg.amount = amount;
    await reg.save();

    res.json({
      orderId: reg.cardOrderId,
      amount,
      orderName: `KDU Events ticket: ${evt.title}`.slice(0, 100),
      // Toss "customerKey": a random-looking id per student (22–255 chars), never the email
      customerKey: 'kdu_' + crypto.createHash('sha256').update(String(req.user._id)).digest('hex').slice(0, 40),
      customerName: cleanText(req.user.name, 100),
      customerEmail: cleanText(req.user.email, 100)
    });
  } catch (err) {
    console.error('Card start error:', err.message);
    res.status(500).json({ message: 'Could not start the card payment. Please try again.' });
  }
});

// ---- 3. Confirm a card payment (after Toss sends the student back) ----------------
router.post('/card/confirm', requireAuth, async (req, res) => {
  if (!cardEnabled()) return res.status(503).json({ message: 'Card payment is not available.' });
  try {
    const paymentKey = cleanText(req.body.paymentKey, 200);
    const orderId = cleanText(req.body.orderId, 64);
    const amount = Number(req.body.amount);
    if (!paymentKey || !/^[A-Za-z0-9_=-]{6,64}$/.test(orderId)) return res.status(400).json({ message: 'Payment details are missing.' });

    const reg = await Registration.findOne({ cardOrderId: orderId, user: req.user._id });
    if (!reg) return res.status(404).json({ message: 'This payment does not match your registration.' });
    const evt = mongoose.isValidObjectId(reg.eventId) ? await Event.findById(reg.eventId, 'title date venue').lean() : null;
    // Already done (e.g. the page was reloaded): just report success
    if (reg.paymentStatus === 'paid') return res.json({ status: 'paid', eventId: reg.eventId, title: evt && evt.title });
    // The amount must be exactly the ticket price (nobody can change it in the address bar)
    if (amount !== Number(reg.amount)) return res.status(400).json({ message: 'The payment amount does not match the ticket price.' });

    const toss = await fetch(`${TOSS_API_BASE}/v1/payments/confirm`, {
      method: 'POST',
      headers: {
        Authorization: 'Basic ' + Buffer.from(TOSS_SECRET_KEY + ':').toString('base64'),
        'Content-Type': 'application/json',
        'Accept-Language': 'en-US',
        'Idempotency-Key': orderId
      },
      body: JSON.stringify({ paymentKey, orderId, amount }),
      signal: AbortSignal.timeout(20000)
    });
    const data = await toss.json().catch(() => ({}));
    if (!toss.ok || data.status !== 'DONE') {
      console.error('Toss confirm failed:', toss.status, data.code, data.message);
      return res.status(402).json({ message: data.message || 'The card payment could not be completed. No money was taken; please try again.' });
    }

    const card = data.card || {};
    reg.paymentStatus = 'paid';
    reg.paymentMethod = 'card';
    reg.paidAt = new Date();
    reg.tossPaymentKey = paymentKey;
    reg.cardInfo = [card.issuerCode ? `Card ${card.issuerCode}` : (data.method || 'Card'), card.number].filter(Boolean).join(' · ');
    reg.paymentNote = undefined;
    await reg.save();

    logActivity('payment_approved', req.user, `${reg.name || reg.email} paid ₩${amount.toLocaleString('ko-KR')} by card for "${evt ? evt.title : 'an event'}"`, reg.eventId);
    if (mailerReady() && reg.email) {
      sendMail({ to: reg.email, ...paymentEmail('approve', reg.name, evt) }).catch(err => console.error('Payment email error:', err.message));
    }
    res.json({ status: 'paid', eventId: reg.eventId, title: evt && evt.title });
  } catch (err) {
    console.error('Card confirm error:', err.message);
    res.status(500).json({ message: 'Could not confirm the card payment. If money was taken, contact admin@kduevents.co.kr with your order number.' });
  }
});

module.exports = router;
