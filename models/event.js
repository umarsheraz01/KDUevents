// =============================================================================
// models/event.js — AN EVENT (created by the admin, shown to everyone)
// =============================================================================
const mongoose = require('mongoose');

const eventSchema = new mongoose.Schema({
  title: String,
  category: String,     // Technology, Arts & Culture, Entrepreneurship, Sports, Academic
  date: String,         // readable date shown on the site, e.g. "Dec 12, 2026, 10:00 AM"
  startsAt: Date,       // real date, used for sorting
  endsAt: Date,         // optional end time (same day), e.g. 4:00 PM
  venue: String,
  dept: String,         // organizing department
  seats: Number,        // total seats; registrations stop when full
  description: String,
  image: String,        // web link, or "/api/images/<id>" for an uploaded banner
  photos: [String],     // extra photos shown in the archive gallery once the event is over
  attendees: Number,    // how many people actually came (shown in the archive)
  featured: { type: Boolean, default: false }, // shown in the homepage "Featured Event" banner (only one at a time)
  // PAID EVENTS: price 0 (or empty) = free. For a paid event the student transfers
  // the money as described in paymentInfo, uploads a receipt, and the admin approves it.
  price: { type: Number, default: 0 },          // in Korean won (₩)
  // APPROVAL: events made by a department head wait for the main admin.
  //   approved → public (also every event made by the main admin, and every older event)
  //   pending  → waiting for the main admin; not shown to students
  //   rejected → not public; rejectionReason says why (the department head can edit and resubmit)
  status: { type: String, enum: ['approved', 'pending', 'rejected'], default: 'approved' },
  createdBy: { email: String, name: String, role: String, dept: String },   // who made the event
  rejectionReason: String,
  reviewedAt: Date,
  paymentInfo: String                           // e.g. "KB Bank 123-456-789, holder: KDU Student Council"
}, { timestamps: true });

module.exports = mongoose.model('Event', eventSchema);
