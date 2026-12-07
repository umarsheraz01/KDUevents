// =============================================================================
// models/receipt.js — A PAYMENT RECEIPT UPLOADED BY A STUDENT (paid events)
// -----------------------------------------------------------------------------
// Kept apart from event banners (models/image.js) on purpose: banners are
// public, receipts may show bank details, so only the admin can open them
// (GET /api/admin/registrations/:id/receipt).
// =============================================================================
const mongoose = require('mongoose');

const receiptSchema = new mongoose.Schema({
  registration: { type: mongoose.Schema.Types.ObjectId, ref: 'Registration', index: true },
  data: { type: Buffer, required: true },          // the image file itself
  contentType: { type: String, required: true },   // e.g. "image/jpeg"
  size: Number                                     // bytes
}, { timestamps: true });

module.exports = mongoose.model('Receipt', receiptSchema);
