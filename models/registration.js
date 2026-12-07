// =============================================================================
// models/registration.js — ONE FILLED-IN EVENT REGISTRATION FORM
// -----------------------------------------------------------------------------
// One document per student per event. The admin's participant list is built
// from these documents.
// =============================================================================
const mongoose = require('mongoose');

const registrationSchema = new mongoose.Schema({
  eventId: { type: String, required: true, index: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  name: { type: String, trim: true },
  email: { type: String, trim: true, lowercase: true },
  studentId: { type: String, trim: true },
  dept: { type: String, trim: true },
  phone: { type: String, trim: true },
  note: { type: String, trim: true },  // optional message for the organizer

  // QR EVENT PASS: a random secret code inside the pass's QR link
  // (kduevents.co.kr/verify.html?pass=<code>). The door check looks it up here,
  // so a made-up code never matches.
  passCode: { type: String, index: { unique: true, sparse: true } },
  checkedInAt: Date,                    // when the student was let in at the door (empty = not yet)

  // PAYMENT (paid events only)
  //   free    → free event, the pass is ready straight away
  //   pending → waiting for the student to pay by card
  //   paid    → paid (by card, or marked as paid by the admin), the pass is ready
  // ("submitted" / "rejected" were used by an older bank-transfer version)
  paymentStatus: { type: String, enum: ['free', 'pending', 'submitted', 'paid', 'rejected'], default: 'free' },
  amount: Number,                       // price at the time of registration (₩)
  paidAt: Date,
  paymentMethod: String,                // "card", or "manual" when the admin marked it as paid
  cardOrderId: String,                  // card payments: our order number sent to Toss Payments
  tossPaymentKey: String,               // card payments: Toss's id for the payment (needed for refunds)
  cardInfo: String                      // card payments: e.g. "Visa · 4330********1234" (masked by Toss)
}, { timestamps: true });

// A student can register for the same event only once
registrationSchema.index({ eventId: 1, user: 1 }, { unique: true });

module.exports = mongoose.model('Registration', registrationSchema);
