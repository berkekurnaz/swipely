require('dotenv').config();
const express = require('express'), mongoose = require('mongoose'), bcrypt = require('bcryptjs'),
  jwt = require('jsonwebtoken'), crypto = require('crypto'), fs = require('fs'), path = require('path'),
  rateLimit = require('express-rate-limit');
const E = process.env;
const { sendMail, T } = require('./mail');

// ---- Credits per Lemon Squeezy variant (1 credit = 1 slide) ----
const PRODUCTS = {
  [E.LS_VARIANT_MONTHLY]: { key: 'monthly', credits: 100, plan: 'monthly' },
  [E.LS_VARIANT_YEARLY]: { key: 'yearly', credits: 1000, plan: 'yearly' },
  [E.LS_VARIANT_PACK_10]: { key: 'pack10', credits: 10 },
  [E.LS_VARIANT_PACK_50]: { key: 'pack50', credits: 50 },
  [E.LS_VARIANT_PACK_100]: { key: 'pack100', credits: 100 },
};
const VARIANT_BY_KEY = Object.fromEntries(Object.entries(PRODUCTS).map(([id, p]) => [p.key, id]));

// ---- Models ----
const User = mongoose.model('User', new mongoose.Schema({
  email: { type: String, unique: true, lowercase: true, required: true },
  password: { type: String, required: true },
  credits: { type: Number, default: 0 }, // no free trial: credits come from a plan or pack
  plan: { type: String, default: 'free' },
  lsSubscriptionId: { type: String, index: true }, lsVariant: String,
  subStatus: String, subRenewsAt: Date, subEndsAt: Date,
  name: String, role: String, appCount: String, category: String, platforms: [String], source: String, goal: String, marketing: Boolean, termsAt: Date,
  tokenVersion: { type: Number, default: 0 }, resetHash: String, resetExpires: Date,
}, { timestamps: true }));
const Generation = mongoose.model('Generation', new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
  app: { name: String, description: String, url: String },
  options: Object, images: [String], status: { type: String, default: 'pending' }, cost: Number,
}, { timestamps: true }));
const WebhookEvent = mongoose.model('WebhookEvent', new mongoose.Schema({ hash: { type: String, unique: true } }));

// ---- Subscription helpers ----
const LS = (p, opt = {}) => fetch('https://api.lemonsqueezy.com/v1' + p, { ...opt, headers: { Authorization: `Bearer ${E.LS_API_KEY}`, Accept: 'application/vnd.api+json', 'Content-Type': 'application/vnd.api+json' } });
const hasSub = u => ['active', 'on_trial', 'past_due', 'paused'].includes(u.subStatus) || (u.subStatus === 'cancelled' && u.subEndsAt && u.subEndsAt > new Date());
const subInfo = u => ({ status: u.subStatus || null, renewsAt: u.subRenewsAt || null, endsAt: u.subEndsAt || null });

const app = express();
app.set('trust proxy', 1); // behind Railway/Cloudflare: use the real client IP for rate limits (use 2 if Cloudflare proxy is on)

// ---- Lemon Squeezy webhook (raw body needed for signature) ----
app.post('/api/webhooks/lemonsqueezy', express.raw({ type: '*/*' }), async (req, res) => {
  const secret = (E.LS_WEBHOOK_SECRET || '').trim();
  const sig = Buffer.from(req.get('X-Signature') || '', 'hex');
  const mac = crypto.createHmac('sha256', secret).update(req.body).digest();
  if (sig.length !== mac.length || !crypto.timingSafeEqual(sig, mac)) {
    console.warn('[LS webhook] 401 signature mismatch', { secretSet: !!secret, secretLength: secret.length, signatureHeader: !!req.get('X-Signature'), rawBody: Buffer.isBuffer(req.body) });
    return res.status(401).end();
  }
  const hash = crypto.createHash('sha256').update(req.body).digest('hex');
  try { await WebhookEvent.create({ hash }); } catch { return res.json({ duplicate: true }); } // idempotent
  let handled = false;
  try {
    const { meta, data } = JSON.parse(req.body.toString());
    const ev = meta.event_name, a = data.attributes, userId = meta.custom_data && meta.custom_data.user_id;
    console.log('[LS webhook]', ev, { userId, variant: a.variant_id || a.first_order_item?.variant_id, subscription: a.subscription_id || data.id, reason: a.billing_reason });
    const when = d => (d ? new Date(d) : null);
    const grant = async (filter, p, extra = {}) => {
      const u = await User.findOneAndUpdate(filter, { $inc: { credits: p.credits }, $set: extra }, { new: true });
      handled = !!u; console.log('[LS webhook] granted', p.credits, 'credits to', u ? u.email : 'nobody');
      return u;
    };
    if (ev === 'order_created' && userId) { // one-time credit packs
      const p = PRODUCTS[String(a.first_order_item?.variant_id)];
      if (p && !p.plan) { const u = await grant({ _id: userId }, p); if (u) sendMail(u.email, T.pack({ credits: p.credits, balance: u.credits })); }
    }
    if (ev === 'subscription_created' && userId) { // first period of a plan
      const p = PRODUCTS[String(a.variant_id)];
      if (p && p.plan) {
        const u = await grant({ _id: userId }, p, { plan: p.plan, lsSubscriptionId: String(data.id), lsVariant: String(a.variant_id), subStatus: a.status, subRenewsAt: when(a.renews_at), subEndsAt: when(a.ends_at) });
        if (u) sendMail(u.email, T.subscription({ plan: p.plan, credits: p.credits, balance: u.credits, renewsAt: a.renews_at }));
      }
    }
    if (ev === 'subscription_payment_success' && a.billing_reason === 'renewal') { // renewals
      const u0 = await User.findOne({ lsSubscriptionId: String(a.subscription_id) });
      const p = u0 && PRODUCTS[u0.lsVariant];
      if (p) { const u = await grant({ _id: u0._id }, p); if (u) sendMail(u.email, T.renewal({ credits: p.credits, balance: u.credits })); }
    }
    if (['subscription_updated', 'subscription_cancelled', 'subscription_resumed', 'subscription_expired', 'subscription_paused', 'subscription_unpaused'].includes(ev)) {
      const set = { subStatus: a.status, subRenewsAt: when(a.renews_at), subEndsAt: when(a.ends_at) };
      const p = PRODUCTS[String(a.variant_id)];
      if (p && p.plan) { set.lsVariant = String(a.variant_id); set.plan = p.plan; }
      if (ev === 'subscription_expired') set.plan = 'free'; // remaining credits are kept
      const u = await User.findOneAndUpdate({ lsSubscriptionId: String(data.id) }, set, { new: true });
      if (u && ev === 'subscription_cancelled') sendMail(u.email, T.cancelled({ endsAt: a.ends_at }));
      handled = !!u;
    }
    if (ev === 'subscription_payment_failed') {
      const u = await User.findOne({ lsSubscriptionId: String(a.subscription_id) });
      if (u) sendMail(u.email, T.paymentFailed());
      handled = !!u;
    }
    if (!handled) console.warn('[LS webhook] nothing handled for', ev, '- check variant IDs in .env and custom_data.user_id');
  } catch (e) {
    console.error('[LS webhook] error', e);
    await WebhookEvent.deleteOne({ hash }); // let Lemon Squeezy retry
    return res.status(500).end();
  }
  if (!handled) await WebhookEvent.deleteOne({ hash }); // nothing handled: allow resend after fixing
  res.json({ ok: true });
});

app.use(express.json({ limit: '1mb' }));
app.use('/api/', rateLimit({ windowMs: 60_000, max: 60 }));
app.use('/api/auth/', rateLimit({ windowMs: 15 * 60_000, max: 40, standardHeaders: true, legacyHeaders: false }));
const strict = rateLimit({ windowMs: 15 * 60_000, max: 10, standardHeaders: true, legacyHeaders: false }); // password-sensitive routes
// ---- Blog (content/blog/*.md) ----
const blog = require('./blog');
app.get('/blog', (req, res) => res.send(blog.index()));
app.get('/blog/rss.xml', (req, res) => res.type('application/rss+xml').send(blog.rss()));
app.get('/blog/:slug', (req, res) => { const h = blog.post(req.params.slug); h ? res.send(h) : res.status(404).send(blog.notFound()); });

// ---- SEO: robots.txt and sitemap.xml (built from BASE_URL) ----
const PUBLIC_PAGES = [['/', 'weekly', '1.0'], ['/legal.html', 'yearly', '0.3']]; // add new public pages (blog, features...) here
app.get('/robots.txt', (req, res) => res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /generated/\n\nSitemap: ${E.BASE_URL}/sitemap.xml\n`));
app.get('/sitemap.xml', (req, res) => res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
  [...PUBLIC_PAGES, ...blog.urls()].map(([p, f, pr, last]) => `  <url><loc>${E.BASE_URL}${p}</loc>${last ? `<lastmod>${last}</lastmod>` : ''}<changefreq>${f}</changefreq><priority>${pr}</priority></url>`).join('\n') + `\n</urlset>\n`));
app.use('/generated', express.static(path.join(__dirname, 'generated')));
app.use(express.static(path.join(__dirname, 'public')));

// ---- Auth ----
const sign = u => jwt.sign({ id: u._id, v: u.tokenVersion || 0 }, E.JWT_SECRET, { expiresIn: '30d' }); // v: password change logs out other devices
const auth = async (req, res, next) => {
  try {
    const { id, v } = jwt.verify((req.get('Authorization') || '').replace('Bearer ', ''), E.JWT_SECRET);
    req.user = await User.findById(id); if (!req.user || (req.user.tokenVersion || 0) !== (v || 0)) throw 0; next();
  } catch { res.status(401).json({ error: 'Please sign in.' }); }
};
const pub = u => ({ id: u._id, name: u.name || '', email: u.email, credits: u.credits, plan: u.plan, hasSub: hasSub(u), sub: subInfo(u) });

const ENUM = {
  role: ['indie', 'studio', 'marketer', 'founder', 'other'], appCount: ['1', '2-5', '6+'],
  category: ['games', 'productivity', 'health', 'photo', 'lifestyle', 'finance', 'education', 'ai', 'social', 'other'],
  source: ['google', 'tiktok', 'instagram', 'x', 'youtube', 'friend', 'other'], goal: ['installs', 'revenue', 'launch', 'time'],
};
app.post('/api/auth/register', async (req, res) => {
  const b = req.body, email = String(b.email || '').trim().toLowerCase(), name = String(b.name || '').trim().slice(0, 60);
  const ok = k => ENUM[k].includes(b[k]);
  if (!name || !/^\S+@\S+\.\S+$/.test(email) || String(b.password || '').length < 8)
    return res.status(400).json({ error: 'Add your name, a valid email and a password of 8+ characters.' });
  const platforms = (Array.isArray(b.platforms) ? b.platforms : []).filter(p => ['tiktok', 'instagram', 'x', 'other'].includes(p));
  if (!ok('role') || !ok('appCount') || !ok('category') || !ok('source') || !platforms.length)
    return res.status(400).json({ error: 'Please answer all the questions about you.' });
  if (b.terms !== true) return res.status(400).json({ error: 'Please accept the Terms and Privacy Policy.' });
  try {
    const u = await User.create({ email, name, password: await bcrypt.hash(String(b.password), 12), role: b.role, appCount: b.appCount, category: b.category,
      platforms, source: b.source, goal: ok('goal') ? b.goal : undefined, marketing: b.marketing === true, termsAt: new Date() });
    sendMail(u.email, T.welcome({ name })); // welcome email
    res.json({ token: sign(u), user: pub(u) });
  } catch { res.status(409).json({ error: 'That email is already registered. Try signing in.' }); }
});
app.post('/api/auth/login', async (req, res) => {
  const u = await User.findOne({ email: String(req.body.email || '').trim().toLowerCase() });
  if (!u || !(await bcrypt.compare(req.body.password || '', u.password))) return res.status(401).json({ error: 'Wrong email or password.' });
  res.json({ token: sign(u), user: pub(u) });
});

// ---- Password reset by email, and password change ----
const sha = x => crypto.createHash('sha256').update(String(x)).digest('hex');
app.post('/api/auth/forgot', strict, async (req, res) => {
  const u = await User.findOne({ email: String(req.body.email || '').trim().toLowerCase() });
  if (u) {
    const raw = crypto.randomBytes(32).toString('hex'); // only the hash is stored
    u.resetHash = sha(raw); u.resetExpires = new Date(Date.now() + 60 * 60 * 1000); await u.save();
    sendMail(u.email, T.resetPassword({ url: `${E.BASE_URL}/auth.html?mode=reset&token=${raw}` }));
  }
  res.json({ ok: true }); // same answer whether or not the email exists
});
app.post('/api/auth/reset', strict, async (req, res) => {
  const password = String(req.body.password || '');
  if (password.length < 8) return res.status(400).json({ error: 'Use a password of 8+ characters.' });
  const u = await User.findOne({ resetHash: sha(req.body.token || ''), resetExpires: { $gt: new Date() } });
  if (!u) return res.status(400).json({ error: 'This reset link is invalid or has expired. Please request a new one.' });
  u.password = await bcrypt.hash(password, 12); u.tokenVersion = (u.tokenVersion || 0) + 1; u.resetHash = undefined; u.resetExpires = undefined;
  await u.save(); sendMail(u.email, T.passwordChanged());
  res.json({ token: sign(u), user: pub(u) });
});
app.post('/api/account/password', auth, strict, async (req, res) => {
  const next = String(req.body.next || '');
  if (next.length < 8) return res.status(400).json({ error: 'Use a new password of 8+ characters.' });
  if (!(await bcrypt.compare(String(req.body.current || ''), req.user.password))) return res.status(400).json({ error: 'Your current password is wrong.' });
  req.user.password = await bcrypt.hash(next, 12); req.user.tokenVersion = (req.user.tokenVersion || 0) + 1;
  await req.user.save(); sendMail(req.user.email, T.passwordChanged());
  res.json({ token: sign(req.user) }); // other devices are signed out
});
app.get('/api/me', auth, (req, res) => res.json(pub(req.user)));

// ---- Billing: create Lemon Squeezy checkout ----
app.post('/api/checkout', auth, async (req, res) => {
  const variant = VARIANT_BY_KEY[req.body.product];
  if (!variant) return res.status(400).json({ error: 'Unknown product.' });
  if (['monthly', 'yearly'].includes(req.body.product) && hasSub(req.user)) // one plan at a time; packs are always allowed
    return res.status(409).json({ error: 'You already have a subscription. Manage it in Credits & plan.' });
  const r = await fetch('https://api.lemonsqueezy.com/v1/checkouts', {
    method: 'POST',
    headers: { Authorization: `Bearer ${E.LS_API_KEY}`, 'Content-Type': 'application/vnd.api+json', Accept: 'application/vnd.api+json' },
    body: JSON.stringify({ data: { type: 'checkouts',
      attributes: { test_mode: E.LS_TEST_MODE === 'true', checkout_data: { email: req.user.email, custom: { user_id: String(req.user._id) } },
        product_options: { redirect_url: `${E.BASE_URL}/app.html?paid=1` } },
      relationships: { store: { data: { type: 'stores', id: String(E.LS_STORE_ID) } }, variant: { data: { type: 'variants', id: String(variant) } } } } }),
  });
  const j = await r.json();
  if (!r.ok) return res.status(502).json({ error: 'Checkout is unavailable right now.' });
  res.json({ url: j.data.attributes.url });
});

// ---- Subscription management ----
const mySub = async (req, res) => {
  if (!req.user.lsSubscriptionId) { res.status(404).json({ error: 'No subscription found.' }); return null; }
  return req.user.lsSubscriptionId;
};
app.post('/api/subscription/portal', auth, async (req, res) => { // fresh signed link: update card, change plan, invoices
  const id = await mySub(req, res); if (!id) return;
  const r = await LS('/subscriptions/' + id); if (!r.ok) return res.status(502).json({ error: 'Billing portal is unavailable right now.' });
  res.json({ url: (await r.json()).data.attributes.urls.customer_portal });
});
const changeSub = (method, body) => async (req, res) => {
  const id = await mySub(req, res); if (!id) return;
  const r = await LS('/subscriptions/' + id, { method, body: body && JSON.stringify({ data: { type: 'subscriptions', id, attributes: body } }) });
  if (!r.ok) return res.status(502).json({ error: 'Could not update your subscription. Please try again.' });
  const a = (await r.json()).data.attributes;
  const u = await User.findByIdAndUpdate(req.user._id, { subStatus: a.status, subRenewsAt: a.renews_at && new Date(a.renews_at), subEndsAt: a.ends_at && new Date(a.ends_at) }, { new: true });
  res.json(pub(u)); // cancellation email is sent from the webhook, once
};
app.post('/api/subscription/cancel', auth, changeSub('DELETE')); // stays active until the paid period ends
app.post('/api/subscription/resume', auth, changeSub('PATCH', { cancelled: false }));

// ---- Generation ----
const SIZES = { tiktok: ['9:16', 'vertical 9:16'], instagram: ['4:5', 'portrait 4:5'], twitter: ['16:9', 'landscape 16:9'] };
const STYLES = ['clean-minimal', 'bold-gradient', 'playful-3d', 'dark-neon', 'editorial', 'glassmorphism'];
const TONES = ['friendly', 'professional', 'hype', 'witty'];
const HOOKS = { question: 'a curiosity-driven question', pov: 'a relatable "POV:" line', bold: 'a bold, surprising claim', pain: 'a pain point the viewer instantly recognizes', stop: 'a "Stop scrolling if..." pattern interrupt' };
const ROLES = ['Hook: a scroll-stopping headline', 'The problem users face', 'Key feature 1', 'Key feature 2', 'Key feature 3',
  'Social proof / benefit summary', 'Call to action: download now'];

async function fetchAppMeta(url) { // best-effort: read og tags from the store page
  try {
    const html = await (await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) })).text();
    const og = p => (html.match(new RegExp(`<meta[^>]+property=["']og:${p}["'][^>]+content=["']([^"']+)`, 'i')) || [])[1];
    return { name: og('title'), description: og('description') };
  } catch { return {}; }
}
async function gemini(prompt, ratio) {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${E.GEMINI_MODEL || 'gemini-2.5-flash-image'}:generateContent`, {
    method: 'POST', headers: { 'x-goog-api-key': E.GEMINI_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: ratio } } }),
  });
  const j = await r.json();
  const part = j.candidates?.[0]?.content?.parts?.find(p => p.inlineData);
  if (!part) throw new Error(j.error?.message || j.promptFeedback?.blockReason || j.candidates?.[0]?.finishReason || `No image returned (HTTP ${r.status})`);
  return Buffer.from(part.inlineData.data, 'base64');
}

app.post('/api/generate', auth, async (req, res) => {
  const { url, platform = 'instagram', style = 'bold-gradient', tone = 'friendly', slides = 5, color = '', extra = '', format = 'carousel', angle = 'mix' } = req.body;
  const isHook = format === 'hook';
  const n = isHook ? Math.min(Math.max(parseInt(slides) || 1, 1), 5) : Math.min(Math.max(parseInt(slides) || 5, 3), 7);
  if (!/^https?:\/\//.test(url || '') || !SIZES[platform] || !STYLES.includes(style) || !TONES.includes(tone) || !['carousel', 'hook'].includes(format) || (isHook && angle !== 'mix' && !HOOKS[angle]))
    return res.status(400).json({ error: 'Check your app link and options.' });
  // reserve credits atomically
  const u = await User.findOneAndUpdate({ _id: req.user._id, credits: { $gte: n } }, { $inc: { credits: -n } }, { new: true });
  if (!u) return res.status(402).json({ error: `You need ${n} credit${n > 1 ? 's' : ''}. Add credits in the Credits & plan tab.` });
  const meta = await fetchAppMeta(url);
  const gen = await Generation.create({ user: u._id, app: { ...meta, url }, options: { format, angle, platform, style, tone, n, color }, cost: n });
  const dir = path.join(__dirname, 'generated', String(gen._id)); fs.mkdirSync(dir, { recursive: true });
  const images = []; let failed = 0, lastError = '';
  for (let i = 0; i < n; i++) {
    const role = ROLES[n === 7 ? i : [0, 1, 2, 4, 6, 5, 3].slice(0, n).sort((a, b) => a - b)[i]];
    const name = meta.name || url, desc = meta.description || 'n/a';
    const a = angle === 'mix' ? Object.keys(HOOKS)[i % 5] : angle;
    const base = `App Store screenshot-style promo image (${SIZES[platform][1]}) for the mobile app "${name}". App description: ${desc}. ` +
      `LAYOUT, follow exactly: (1) at the top, a short bold headline in ALL CAPS, centered, heavy sans-serif, high contrast, max 6 words; ` +
      `(2) in the middle, one large rounded-corner framed picture (about 55-60% of the image) that vividly shows the topic using a polished cartoon or 3D-style illustration, or a realistic app-screen mockup of the app's core subject, with small floating UI callouts, labels and icons that look like real app features; ` +
      `(3) below the frame, one or two lines of short supporting text in regular weight; (4) at the very bottom, tiny centered text with the app name. ` +
      `BACKGROUND: a rich, softly blurred, colorful gradient with bokeh, derived from ${color ? `the brand color ${color}` : "the app's subject"}. Overall style: ${style}. Tone of copy: ${tone}. ${extra} ` +
      `Use correct spelling, safe margins, no watermarks, no fake store badges. `;
    const prompt = isHook
      ? base + `This is a single HOOK post: the headline is a scroll-stopping hook written as ${HOOKS[a]}, and the framed picture shows what the hook is about. Output only the finished image.`
      : base + `This is slide ${i + 1} of ${n} in one carousel: ${role}. Headline guidance: the hook slide asks a curious question, the problem slide names a pain point, feature slides state a clear benefit, the last slide invites a download. Keep the identical layout, fonts, frame style and background colors on every slide. Output only the finished slide image.`;
    try { const f = `${i + 1}.png`; fs.writeFileSync(path.join(dir, f), await gemini(prompt, SIZES[platform][0])); images.push(`/generated/${gen._id}/${f}`); }
    catch (e) { failed++; lastError = e.message; console.error('Gemini error:', e.message); }
  }
  if (failed) await User.updateOne({ _id: u._id }, { $inc: { credits: failed } }); // refund failed slides
  gen.images = images; gen.status = images.length ? 'done' : 'failed'; gen.cost = n - failed; await gen.save();
  const fresh = await User.findById(u._id);
  res.status(images.length ? 200 : 502).json({ id: gen._id, images, refunded: failed, credits: fresh.credits, error: images.length ? undefined : 'Image generation failed: ' + lastError });
});
app.get('/api/generations', auth, async (req, res) =>
  res.json(await Generation.find({ user: req.user._id }).sort('-createdAt').limit(50)));

mongoose.connect(E.MONGO_URI).then(() => app.listen(E.PORT || 3000, () => console.log('AppCarousel running on :' + (E.PORT || 3000))));