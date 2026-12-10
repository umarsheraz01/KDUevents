// =============================================================================
// routes/admin.js — THE ADMIN PORTAL'S SERVER SIDE
// -----------------------------------------------------------------------------
// Two kinds of accounts use these routes (students and visitors get "Admin access only"):
//   MAIN ADMIN       everything below
//   DEPARTMENT HEAD  only their own department: dashboard numbers, students,
//                    attendance lists and check-in for students of that department.
//                    Routes marked [main admin] refuse department heads.
//
// GET    /api/admin/summary                 dashboard numbers + recent activity
// GET    /api/admin/students                list of student accounts
// GET    /api/admin/activity                activity log                         [main admin]
// GET    /api/admin/events                  events for the portal: main admin all; dept head approved + own
// POST   /api/admin/events                  create an event (department head → waits for approval)
// DELETE /api/admin/events/:id              delete an event (dept head: only their own, not yet approved)
//                                            upcoming event → registered students get a "cancelled" email
// PUT    /api/admin/events/:id              edit an event (dept head: only their own, not yet approved → resubmitted)
//                                            new date / time / venue → registered students get an email
// POST   /api/admin/events/:id/review       approve or reject a department head's event [main admin]
// GET    /api/admin/events/:id/attendees    PARTICIPANT LIST for one event (department, payment, check-in)
// GET    /api/admin/payments/pending        how many receipts wait for approval, per event [main admin]
// GET    /api/admin/registrations/:id/receipt   the student's payment receipt (image) [main admin]
// POST   /api/admin/registrations/:id/payment   approve or reject a payment         [main admin]
// GET    /api/admin/verify?pass=CODE        DOOR CHECK: is this QR pass valid?
// POST   /api/admin/verify                  DOOR CHECK: let the student in (check in)
// POST   /api/admin/registrations/:id/checkin   check a student in by hand (or undo)
// POST   /api/admin/images                  upload an event banner
// POST   /api/admin/announcements           send an update to all students       [main admin]
//                                            { emailStudents: true } → also emailed to every student
// DELETE /api/admin/announcements/:id       remove an update                     [main admin]
// =============================================================================
const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();

const { DEFAULT_IMAGE } = require('../lib/db');
const { requireStaff } = require('../lib/auth');
const { cleanText, logActivity, registrationCounts, readPassCode, UNPAID, eventsWithCounts, PUBLIC_EVENTS, isPublicEvent } = require('../lib/helpers');
const { sendMail, mailerReady } = require('../lib/mailer');
const paymentEmail = require('../lib/emails/payment-email');
const reviewEmail = require('../lib/emails/review-email');
const { eventChangeEmail, eventCancelledEmail, announcementEmail } = require('../lib/emails/event-update-email');
const { emailStudents } = require('../lib/notify');
const Receipt = require('../models/receipt');
const Event = require('../models/event');
const User = require('../models/user');
const Registration = require('../models/registration');
const Activity = require('../models/activity');
const Announcement = require('../models/announcement');
const Image = require('../models/image');

// Banner uploads are bigger than normal requests, so they get their own size limit
const imageJson = express.json({ limit: '4mb' });
const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const MAX_IMAGE_BYTES = 2.5 * 1024 * 1024;

// The main admin or a department head may use the routes below
router.use(requireStaff);

// [main admin] routes: department heads get "Main admin only"
function mainAdminOnly(req, res, next) {
  if (req.user.role !== 'admin') return res.status(403).json({ message: 'Only the main admin can do this.' });
  next();
}
// The department a request is limited to ('' = main admin, sees every department)
const deptOf = (req) => (req.user.role === 'dept' ? req.user.dept : '');
const sameDept = (a, b) => String(a || '').trim() === String(b || '').trim();

// =============================================================================
// DASHBOARD, STUDENTS, ACTIVITY LOG
// =============================================================================
router.get('/summary', async (req, res) => {
  try {
    const dept = deptOf(req);
    if (dept) {
      // Department head: numbers for their department only
      const [students, eventIds, announcements] = await Promise.all([
        User.countDocuments({ role: { $ne: 'admin' }, dept }),
        Event.find(PUBLIC_EVENTS).distinct('_id'),   // live (approved) events only
        Announcement.countDocuments()
      ]);
      const registrations = await Registration.countDocuments({ dept, eventId: { $in: eventIds.map(String) } });
      const checkedIn = await Registration.countDocuments({ dept, checkedInAt: { $ne: null } });
      return res.json({ students, events: eventIds.length, registrations, announcements, checkedIn, dept, recent: [] });
    }
    const [students, eventIds, announcements, recent, counts] = await Promise.all([
      User.countDocuments({ role: { $ne: 'admin' } }),
      Event.find(PUBLIC_EVENTS).distinct('_id'),   // live (approved) events only
      Announcement.countDocuments(),
      Activity.find().sort({ createdAt: -1 }).limit(8).lean(),
      registrationCounts()
    ]);
    // Only count registrations for events that still exist
    const registrations = eventIds.reduce((sum, id) => sum + (counts[String(id)] || 0), 0);
    const pendingReview = await Event.countDocuments({ status: 'pending' });   // department heads' events to approve
    res.json({ students, events: eventIds.length, registrations, announcements, recent, pendingReview });
  } catch (err) {
    console.error('Summary error:', err.message);
    res.status(500).json({ message: 'Could not load the dashboard.' });
  }
});

router.get('/students', async (req, res) => {
  try {
    const dept = deptOf(req);
    const users = await User.find({ role: { $ne: 'admin' }, ...(dept && { dept }) }).sort({ createdAt: -1 }).lean();
    res.json(users.map(u => ({
      _id: String(u._id), name: u.name, email: u.email, studentId: u.studentId, dept: u.dept,
      registeredCount: (u.registered || []).length, savedCount: (u.saved || []).length,
      createdAt: u.createdAt, lastLoginAt: u.lastLoginAt
    })));
  } catch (err) {
    res.status(500).json({ message: 'Could not load students.' });
  }
});

router.get('/activity', mainAdminOnly, async (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 100, 300);
    res.json(await Activity.find().sort({ createdAt: -1 }).limit(limit).lean());
  } catch (err) {
    res.status(500).json({ message: 'Could not load activity.' });
  }
});

// =============================================================================
// EVENTS: CREATE, EDIT, DELETE, PARTICIPANT LIST
// =============================================================================
// Reads and checks the event form. Returns { error } or { fields }.
// When editing, an empty image means "keep the current poster".
function readEventFields(body, editing) {
  const title = cleanText(body.title, 150);
  // One or more categories separated by commas, e.g. "Technology, Academic"
  const category = cleanText(body.category, 200).split(',').map(c => c.trim()).filter(Boolean).join(', ');
  const venue = cleanText(body.venue, 120);
  const dept = cleanText(body.dept, 120);
  const description = cleanText(body.description, 2000);
  const seats = Math.floor(Number(body.seats));
  const startsAt = new Date(body.startsAt);
  // End time is optional; when given it must be after the start
  const endsAt = body.endsAt ? new Date(body.endsAt) : null;
  let image = cleanText(body.image, 1000);

  if (!title) return { error: 'Please enter an event title.' };
  if (!category) return { error: 'Please choose a category.' };
  if (isNaN(startsAt.getTime())) return { error: 'Please choose a valid date and time.' };
  if (endsAt && (isNaN(endsAt.getTime()) || endsAt <= startsAt)) return { error: 'The end time must be later than the start time.' };
  if (!venue) return { error: 'Please enter a venue.' };
  if (!dept) return { error: 'Please enter the department or organizer.' };
  if (!Number.isFinite(seats) || seats < 1 || seats > 100000) return { error: 'Seats must be a number between 1 and 100000.' };
  if (!description) return { error: 'Please enter a description.' };
  // Banner: an uploaded image ("/api/images/<id>") or a web link
  const uploaded = /^\/api\/images\/[a-f0-9]{24}$/.test(image);
  if (image && !uploaded && !/^https?:\/\//i.test(image)) return { error: 'Image must be an uploaded picture or a web address starting with http:// or https://' };
  if (!image && !editing) image = DEFAULT_IMAGE;

  const date = cleanText(body.date, 60) || startsAt.toUTCString();
  // "Feature this event on the homepage" (the admin form sends true/false)
  const featured = body.featured === true;
  // Ticket price in won (0 = free). Paid events need payment details for the students.
  const price = body.price === '' || body.price == null ? 0 : Math.floor(Number(body.price));
  const paymentInfo = cleanText(body.paymentInfo, 500);
  if (!Number.isFinite(price) || price < 0 || price > 10000000) return { error: 'The ticket price must be a number between 0 and 10,000,000 won.' };
  if (price > 0 && !paymentInfo) return { error: 'For a paid event, please write the payment details (bank, account number, account holder).' };
  const fields = { title, category, date, startsAt, endsAt, venue, dept, seats, description, featured, price, paymentInfo: price > 0 ? paymentInfo : '' };
  if (image) fields.image = image;
  return { fields };
}

// Only one event is featured at a time: featuring one un-features the others
async function keepOnlyFeatured(evt) {
  if (evt.featured) await Event.updateMany({ _id: { $ne: evt._id }, featured: true }, { featured: false });
}

// Removes an uploaded banner from the database (web links are left alone)
async function deleteUploadedImage(src) {
  const match = /^\/api\/images\/([a-f0-9]{24})$/.exec(src || '');
  if (match) await Image.findByIdAndDelete(match[1]).catch(() => {});
}

// Who made an event (kept on the event)
const creatorOf = (user) => ({ email: user.email, name: user.name, role: user.role, dept: user.role === 'dept' ? user.dept : '' });
// A department head may change only their own event, and only while it is not approved
const ownsUnapproved = (user, evt) => user.role === 'dept' && evt.createdBy && evt.createdBy.email === user.email && evt.status !== 'approved';

// ---- Emails to registered students when an event changes or is cancelled ----
// An event is over once its end (or start) time has passed: no emails for the archive
const isOver = (evt) => {
  const end = evt.endsAt || evt.startsAt;
  return Boolean(end) && new Date(end).getTime() < Date.now();
};
const sameTime = (a, b) => (a ? new Date(a).getTime() : 0) === (b ? new Date(b).getTime() : 0);
// What students need to know about: [{ label, from, to }]
function eventChanges(before, evt) {
  const changes = [];
  // The readable date already shows the start and end time, e.g. "Dec 12, 2026, 10:00 AM – 4:00 PM"
  if (!sameTime(before.startsAt, evt.startsAt) || !sameTime(before.endsAt, evt.endsAt)) changes.push({ label: 'Date & time', from: before.date, to: evt.date });
  if ((before.venue || '') !== (evt.venue || '')) changes.push({ label: 'Venue', from: before.venue, to: evt.venue });
  return changes;
}
const registeredStudents = (id) => User.find({ registered: String(id) }, 'name email').lean();

// Events for the admin portal. Main admin: every event (also pending / rejected).
// Department head: public events + the events they submitted (any status).
router.get('/events', async (req, res) => {
  try {
    const filter = req.user.role === 'admin' ? {}
      : { $or: [{ status: { $nin: ['pending', 'rejected'] } }, { 'createdBy.email': req.user.email }] };
    res.json(await eventsWithCounts(filter));
  } catch (err) {
    console.error('Admin events error:', err.message);
    res.status(500).json({ message: 'Could not load events.' });
  }
});

router.post('/events', async (req, res) => {
  try {
    const { error, fields } = readEventFields(req.body, false);
    if (error) return res.status(400).json({ message: error });
    const byDept = req.user.role === 'dept';
    // Department head: the event waits for the main admin and can't be featured
    if (byDept) fields.featured = false;
    const evt = await Event.create({ ...fields, endsAt: fields.endsAt || undefined, status: byDept ? 'pending' : 'approved', createdBy: creatorOf(req.user) });
    await keepOnlyFeatured(evt);
    logActivity('event_created', req.user, byDept
      ? `${req.user.name} submitted the event "${fields.title}" for approval`
      : `Admin created the event "${fields.title}"`, evt._id);
    res.status(201).json({ ...evt.toObject(), _id: String(evt._id), registeredCount: 0 });
  } catch (err) {
    console.error('Create event error:', err.message);
    res.status(500).json({ message: 'Could not create the event.' });
  }
});

// EDIT AN EVENT: same fields as creating one
router.put('/events/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Event not found.' });
    const { error, fields } = readEventFields(req.body, true);
    if (error) return res.status(400).json({ message: error });

    const evt = await Event.findById(req.params.id);
    if (!evt) return res.status(404).json({ message: 'Event not found.' });
    const byDept = req.user.role === 'dept';
    if (byDept && !ownsUnapproved(req.user, evt)) return res.status(403).json({ message: 'You can only change your own events that are not approved yet.' });
    if (byDept) {
      // Edited by the department head → back to the main admin for approval
      fields.featured = false;
      evt.status = 'pending';
      evt.rejectionReason = undefined;
      evt.reviewedAt = undefined;
    }
    if (fields.featured && evt.status !== 'approved') return res.status(400).json({ message: 'Approve the event before featuring it.' });
    // Seats can't go below the number of students already registered
    const registered = await User.countDocuments({ registered: String(evt._id) });
    if (fields.seats < registered) return res.status(400).json({ message: `${registered} students are already registered, so seats can't be lower than ${registered}.` });

    const oldImage = evt.image;
    const before = { date: evt.date, startsAt: evt.startsAt, endsAt: evt.endsAt, venue: evt.venue };
    const { endsAt, ...rest } = fields;
    evt.set(rest);
    evt.endsAt = endsAt || undefined;
    await evt.save();
    await keepOnlyFeatured(evt);
    if (fields.image && fields.image !== oldImage) await deleteUploadedImage(oldImage);

    logActivity('event_updated', req.user, byDept ? `${req.user.name} edited and resubmitted "${evt.title}"` : `Admin edited the event "${evt.title}"`, evt._id);

    // New date, time or venue for a live, upcoming event → email everyone registered
    let notified = 0;
    const changes = eventChanges(before, evt);
    if (changes.length && isPublicEvent(evt) && !isOver(evt)) {
      const students = await registeredStudents(evt._id);
      notified = emailStudents(students, (s) => eventChangeEmail(s.name, evt, changes), `Event change "${evt.title}"`);
      if (notified) logActivity('event_change_emailed', req.user, `${notified} registered student${notified === 1 ? ' was' : 's were'} emailed about the change to "${evt.title}"`, evt._id);
    }
    res.json({ ...evt.toObject(), _id: String(evt._id), registeredCount: registered, notified });
  } catch (err) {
    console.error('Edit event error:', err.message);
    res.status(500).json({ message: 'Could not save the event.' });
  }
});

router.delete('/events/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Event not found.' });
    const found = await Event.findById(req.params.id).lean();
    if (!found) return res.status(404).json({ message: 'Event not found.' });
    if (req.user.role === 'dept' && !ownsUnapproved(req.user, found)) return res.status(403).json({ message: 'You can only delete your own events that are not approved yet.' });
    // Who to tell: the students registered for a live event that hasn't happened yet
    const tellStudents = isPublicEvent(found) && !isOver(found) ? await registeredStudents(found._id) : [];
    const evt = await Event.findByIdAndDelete(req.params.id);
    if (!evt) return res.status(404).json({ message: 'Event not found.' });
    const id = String(evt._id);
    // Clean up everything that pointed to this event
    await User.updateMany({}, { $pull: { registered: id, saved: id } });
    const regIds = await Registration.find({ eventId: id }).distinct('_id');
    await Receipt.deleteMany({ registration: { $in: regIds } });
    await Registration.deleteMany({ eventId: id });
    await deleteUploadedImage(evt.image);
    logActivity('event_deleted', req.user, `${req.user.role === 'dept' ? req.user.name : 'Admin'} deleted the event "${evt.title}"`, id);
    const notified = emailStudents(tellStudents, (s) => eventCancelledEmail(s.name, found), `Event cancelled "${evt.title}"`);
    if (notified) logActivity('event_cancel_emailed', req.user, `${notified} registered student${notified === 1 ? ' was' : 's were'} emailed that "${evt.title}" is cancelled`, id);
    res.json({ message: 'Event deleted', notified });
  } catch (err) {
    console.error('Delete event error:', err.message);
    res.status(500).json({ message: 'Could not delete the event.' });
  }
});

// APPROVE / REJECT a department head's event. Body: { action: "approve" | "reject", reason }
// A rejection needs a reason (one line or several); the department head sees it and gets an email.
router.post('/events/:id/review', mainAdminOnly, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Event not found.' });
    const evt = await Event.findById(req.params.id);
    if (!evt) return res.status(404).json({ message: 'Event not found.' });
    const action = req.body.action === 'reject' ? 'reject' : 'approve';
    const reason = String(req.body.reason == null ? '' : req.body.reason).trim().slice(0, 1500);
    if (action === 'reject' && reason.length < 3) return res.status(400).json({ message: 'Please write why the event is not approved.' });

    evt.status = action === 'approve' ? 'approved' : 'rejected';
    evt.rejectionReason = action === 'reject' ? reason : undefined;
    evt.reviewedAt = new Date();
    if (action === 'reject') evt.featured = false;
    await evt.save();
    logActivity(action === 'approve' ? 'event_approved' : 'event_rejected', req.user,
      `Admin ${action === 'approve' ? 'approved' : 'rejected'} the event "${evt.title}"${evt.createdBy && evt.createdBy.name ? ` from ${evt.createdBy.name}` : ''}`, evt._id);

    // Tell the department head by email (in the background)
    const to = evt.createdBy && evt.createdBy.email;
    if (mailerReady() && to && to !== req.user.email) {
      sendMail({ to, ...reviewEmail(action, evt, reason) }).catch(err => console.error('Review email error:', err.message));
    }
    const counts = await registrationCounts();
    res.json({ ...evt.toObject(), _id: String(evt._id), registeredCount: counts[String(evt._id)] || 0 });
  } catch (err) {
    console.error('Review event error:', err.message);
    res.status(500).json({ message: 'Could not save the decision.' });
  }
});

// PARTICIPANT LIST: registration form details for every student registered for the event
router.get('/events/:id/attendees', async (req, res) => {
  try {
    const id = String(req.params.id);
    const dept = deptOf(req);   // department heads see only their own department
    const [regs, users] = await Promise.all([
      Registration.find({ eventId: id, ...(dept && { dept }) }).sort({ createdAt: 1 }).lean(),
      User.find({ registered: id, ...(dept && { dept }) }).lean()
    ]);
    const list = regs.map(r => ({
      regId: String(r._id), name: r.name, email: r.email, studentId: r.studentId, dept: r.dept, phone: r.phone, note: r.note, registeredAt: r.createdAt, checkedInAt: r.checkedInAt || null,
      paymentStatus: r.paymentStatus || 'free', amount: r.amount || 0, paymentRef: r.paymentRef || '', paymentNote: r.paymentNote || '', paidAt: r.paidAt || null,
      paymentMethod: r.paymentMethod || (r.paymentStatus === 'paid' ? 'transfer' : ''), cardInfo: r.cardInfo || ''
    }));
    // Older registrations made before the registration form existed
    const withForm = new Set(regs.map(r => String(r.user)));
    users.filter(u => !withForm.has(String(u._id))).forEach(u => list.push({
      regId: '', name: u.name, email: u.email, studentId: u.studentId, dept: u.dept, phone: u.phone || '', note: '', registeredAt: null, checkedInAt: null,
      paymentStatus: 'free', amount: 0, paymentRef: '', paymentNote: '', paidAt: null
    }));
    res.json(list);
  } catch (err) {
    res.status(500).json({ message: 'Could not load attendees.' });
  }
});

// =============================================================================
// PAYMENTS (paid events): see the receipt, then approve or reject
// =============================================================================
// { eventId: number of receipts waiting } (badge on each event card)
router.get('/payments/pending', mainAdminOnly, async (req, res) => {
  try {
    const rows = await Registration.aggregate([
      { $match: { paymentStatus: 'submitted' } },
      { $group: { _id: '$eventId', count: { $sum: 1 } } }
    ]);
    res.json(Object.fromEntries(rows.map(r => [String(r._id), r.count])));
  } catch (err) {
    res.status(500).json({ message: 'Could not load payments.' });
  }
});

// The receipt image (receipts are private: only this admin route serves them)
router.get('/registrations/:id/receipt', mainAdminOnly, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Receipt not found.' });
    const r = await Receipt.findOne({ registration: req.params.id }).sort({ createdAt: -1 });
    if (!r) return res.status(404).json({ message: 'No receipt uploaded yet.' });
    res.set('Content-Type', r.contentType);
    res.set('Cache-Control', 'private, no-store');
    res.send(r.data);
  } catch (err) {
    res.status(500).json({ message: 'Could not load the receipt.' });
  }
});

// Body: { action: "approve" | "reject", note }
router.post('/registrations/:id/payment', mainAdminOnly, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Registration not found.' });
    const reg = await Registration.findById(req.params.id);
    if (!reg) return res.status(404).json({ message: 'Registration not found.' });
    if (!reg.paymentStatus || reg.paymentStatus === 'free') return res.status(400).json({ message: 'This registration is for a free event.' });
    const action = req.body.action === 'reject' ? 'reject' : 'approve';
    const evt = mongoose.isValidObjectId(reg.eventId) ? await Event.findById(reg.eventId, 'title date venue').lean() : null;
    const title = evt ? evt.title : 'the event';

    if (action === 'approve') {
      reg.paymentStatus = 'paid';
      reg.paymentMethod = reg.paymentMethod || 'transfer';
      reg.paidAt = new Date();
      reg.paymentNote = undefined;
    } else {
      reg.paymentStatus = 'rejected';
      reg.paymentNote = cleanText(req.body.note, 300) || 'We could not confirm this payment. Please check the amount and the transfer memo, then upload the receipt again.';
    }
    await reg.save();
    logActivity(action === 'approve' ? 'payment_approved' : 'payment_rejected', req.user,
      `Admin ${action === 'approve' ? 'approved' : 'rejected'} the payment of ${reg.name || reg.email} for "${title}"`, reg.eventId);

    // Tell the student by email (in the background; the change is saved either way)
    if (mailerReady() && reg.email) {
      sendMail({ to: reg.email, ...paymentEmail(action, reg.name, evt, reg.paymentNote) })
        .catch(err => console.error('Payment email error:', err.message));
    }
    res.json({ paymentStatus: reg.paymentStatus, paidAt: reg.paidAt || null, paymentNote: reg.paymentNote || '' });
  } catch (err) {
    console.error('Payment decision error:', err.message);
    res.status(500).json({ message: 'Could not update the payment.' });
  }
});

// =============================================================================
// CHECK-IN AT THE DOOR
// The QR pass is a link: kduevents.co.kr/verify.html?pass=CODE. The admin scans
// it with the phone's own camera; verify.html asks the routes below.
// =============================================================================
async function passDetails(reg) {
  const evt = mongoose.isValidObjectId(reg.eventId) ? await Event.findById(reg.eventId, 'title date venue').lean() : null;
  return {
    regId: String(reg._id),
    student: { name: reg.name || reg.email, email: reg.email, studentId: reg.studentId || '', dept: reg.dept || '' },
    event: evt ? { id: String(evt._id), title: evt.title, date: evt.date, venue: evt.venue } : null,
    checkedInAt: reg.checkedInAt || null,
    paymentStatus: reg.paymentStatus || 'free'
  };
}

// valid | already | wrong-event | unpaid | other-dept   (or 404 "invalid" when the pass doesn't exist / was cancelled)
// A department head can only check in students of their own department ("other-dept").
// Optional ?eventId=…: the event the door is for; a pass for another event is "wrong-event".
const wrongEvent = (reg, eventId) => Boolean(eventId) && String(reg.eventId) !== String(eventId);

router.get('/verify', async (req, res) => {
  try {
    const code = readPassCode(req.query.pass);
    const reg = code && await Registration.findOne({ passCode: code });
    if (!reg) return res.status(404).json({ result: 'invalid', message: 'This pass is not valid. It may have been cancelled, or it is not a KDU Events pass.' });
    const d = await passDetails(reg);
    if (deptOf(req) && !sameDept(reg.dept, deptOf(req))) return res.json({ result: 'other-dept', ...d });
    if (wrongEvent(reg, req.query.eventId)) return res.json({ result: 'wrong-event', ...d });
    if (UNPAID.includes(d.paymentStatus)) return res.json({ result: 'unpaid', ...d });
    res.json({ result: d.checkedInAt ? 'already' : 'valid', ...d });
  } catch (err) {
    res.status(500).json({ result: 'error', message: 'Could not check the pass. Please try again.' });
  }
});

// Body: { pass, eventId? } → checks the student in
router.post('/verify', async (req, res) => {
  try {
    const code = readPassCode(req.body.pass);
    const reg = code && await Registration.findOne({ passCode: code });
    if (!reg) return res.status(404).json({ result: 'invalid', message: 'This pass is not valid. It may have been cancelled, or it is not a KDU Events pass.' });
    if (deptOf(req) && !sameDept(reg.dept, deptOf(req))) return res.status(409).json({ result: 'other-dept', ...(await passDetails(reg)) });
    if (wrongEvent(reg, req.body.eventId)) return res.status(409).json({ result: 'wrong-event', ...(await passDetails(reg)) });
    if (UNPAID.includes(reg.paymentStatus)) return res.status(409).json({ result: 'unpaid', ...(await passDetails(reg)) });
    if (reg.checkedInAt) return res.status(409).json({ result: 'already', ...(await passDetails(reg)) });
    reg.checkedInAt = new Date();
    await reg.save();
    const d = await passDetails(reg);
    logActivity('checkin', req.user, `${d.student.name} (${d.student.dept || 'no department'}) checked in at "${d.event ? d.event.title : 'an event'}"`, reg.eventId);
    res.json({ result: 'checked-in', ...d });
  } catch (err) {
    res.status(500).json({ result: 'error', message: 'Could not check the student in. Please try again.' });
  }
});

// Check in by hand from the participant list (no phone / pass), or undo. Body: { undo }
router.post('/registrations/:id/checkin', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Registration not found.' });
    const reg = await Registration.findById(req.params.id);
    if (!reg) return res.status(404).json({ message: 'Registration not found.' });
    if (deptOf(req) && !sameDept(reg.dept, deptOf(req))) return res.status(403).json({ message: 'This student is not in your department.' });
    const undo = req.body.undo === true;
    if (!undo && UNPAID.includes(reg.paymentStatus)) return res.status(409).json({ message: 'This student has not paid yet. Approve the payment first.' });
    reg.checkedInAt = undo ? null : (reg.checkedInAt || new Date());
    await reg.save();
    const d = await passDetails(reg);
    logActivity('checkin', req.user, undo ? `Admin undid the check-in of ${d.student.name}` : `${d.student.name} was checked in by hand at "${d.event ? d.event.title : 'an event'}"`, reg.eventId);
    res.json({ checkedInAt: reg.checkedInAt || null });
  } catch (err) {
    res.status(500).json({ message: 'Could not update the check-in.' });
  }
});

// =============================================================================
// BANNER UPLOAD   Body: { image: "data:image/jpeg;base64,..." }
// (the uploaded file is then served by routes/images.js)
// =============================================================================
router.post('/images', imageJson, async (req, res) => {
  try {
    const match = /^data:([a-z/+.-]+);base64,([A-Za-z0-9+/=]+)$/.exec(String(req.body.image || ''));
    if (!match) return res.status(400).json({ message: 'Please choose an image file.' });
    const contentType = match[1].toLowerCase();
    if (!ALLOWED_IMAGE_TYPES.includes(contentType)) return res.status(400).json({ message: 'Only JPG, PNG, WebP or GIF images are allowed.' });
    const data = Buffer.from(match[2], 'base64');
    if (!data.length) return res.status(400).json({ message: 'The image file is empty.' });
    if (data.length > MAX_IMAGE_BYTES) return res.status(413).json({ message: 'The image is too large. Please use one under 2.5 MB.' });

    const img = await Image.create({ data, contentType, size: data.length });
    res.status(201).json({ url: `/api/images/${img._id}` });
  } catch (err) {
    console.error('Image upload error:', err.message);
    res.status(500).json({ message: 'Could not upload the image.' });
  }
});

// =============================================================================
// UPDATES FOR STUDENTS (announcements)
// =============================================================================
router.post('/announcements', mainAdminOnly, async (req, res) => {
  try {
    const title = cleanText(req.body.title, 150);
    const message = cleanText(req.body.message, 2000);
    if (!title || !message) return res.status(400).json({ message: 'Please enter a title and a message.' });
    const a = await Announcement.create({ title, message });
    // "Also send by email" ticked → every student account gets it in their inbox too
    let emailed = 0;
    if (req.body.emailStudents === true) {
      const students = await User.find({}, 'name email').lean();
      emailed = emailStudents(students, (s) => announcementEmail(s.name, title, message), `Update "${title}"`);
    }
    logActivity('update_posted', req.user, `Admin sent the update "${title}" to all students${emailed ? ` (and emailed ${emailed})` : ''}`);
    res.status(201).json({ ...a.toObject(), emailed, emailReady: mailerReady() });
  } catch (err) {
    res.status(500).json({ message: 'Could not send the update.' });
  }
});

router.delete('/announcements/:id', mainAdminOnly, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Update not found.' });
    const a = await Announcement.findByIdAndDelete(req.params.id);
    if (!a) return res.status(404).json({ message: 'Update not found.' });
    logActivity('update_deleted', req.user, `Admin removed the update "${a.title}"`);
    res.json({ message: 'Update removed' });
  } catch (err) {
    res.status(500).json({ message: 'Could not remove the update.' });
  }
});

module.exports = router;
