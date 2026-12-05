// Transactional emails: welcome, purchases, renewals, cancellation. SMTP via nodemailer (any provider).
const E = process.env;
const transport = E.SMTP_HOST ? require('nodemailer').createTransport({
  host: E.SMTP_HOST, port: +E.SMTP_PORT || 587, secure: E.SMTP_SECURE === 'true',
  auth: E.SMTP_USER ? { user: E.SMTP_USER, pass: E.SMTP_PASS } : undefined }) : null;

async function sendMail(to, m) { // never throws: a failed email must not break a purchase
  try {
    const from = E.MAIL_FROM || 'AppCarousel <no-reply@localhost>';
    if (E.RESEND_API_KEY) { // HTTPS API: works on hosts that block SMTP ports (e.g. Railway Hobby)
      const r = await fetch('https://api.resend.com/emails', { method: 'POST',
        headers: { Authorization: `Bearer ${E.RESEND_API_KEY.trim()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to, subject: m.subject, html: m.html, text: m.text, reply_to: E.SUPPORT_EMAIL || undefined }) });
      if (!r.ok) console.error('[mail] Resend error', r.status, await r.text());
      return;
    }
    if (!transport) return console.log(`[mail:dev] to ${to} | ${m.subject}\n${m.text}\n`);
    await transport.sendMail({ from, to, replyTo: E.SUPPORT_EMAIL || undefined, subject: m.subject, html: m.html, text: m.text });
  } catch (e) { console.error('[mail] failed', to, e.message); }
}

const C = { violet: '#5b3df5', coral: '#ff5c8a', lemon: '#ffe14d', ink: '#1a1446', mute: '#5d5890', bg: '#f4f2ff', green: '#16a34a' };
const F = "'Helvetica Neue',Helvetica,Arial,sans-serif";
const url = p => (E.BASE_URL || 'http://localhost:3000') + p;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const day = d => new Date(d).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });

const slides = `<table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td width="30" height="40" style="background:#fff;border-radius:8px;font-size:0">&nbsp;</td><td width="8"></td>
<td width="30" height="40" style="background:${C.lemon};border-radius:8px;font-size:0">&nbsp;</td><td width="8"></td>
<td width="30" height="40" style="background:rgba(255,255,255,.35);border-radius:8px;font-size:0">&nbsp;</td></tr></table>`;
const btn = (t, h) => `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:26px 0 6px"><tr><td style="background:${C.violet};border-radius:999px"><a href="${h}" style="display:inline-block;padding:14px 30px;font:700 16px ${F};color:#fff;text-decoration:none">${esc(t)}</a></td></tr></table>`;
const steps = a => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:18px 0 4px">${a.map(([t, d], i) => `<tr><td width="42" valign="top" style="padding:8px 0"><div style="width:30px;height:30px;line-height:30px;border-radius:50%;background:${C.bg};color:${C.violet};font:800 15px ${F};text-align:center">${i + 1}</div></td><td style="padding:8px 0;font:16px/1.5 ${F};color:${C.ink}"><b>${t}</b><br><span style="color:${C.mute}">${d}</span></td></tr>`).join('')}</table>`;
const stats = a => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:22px 0 4px;background:${C.bg};border-radius:18px"><tr>${a.map(([l, v, c]) => `<td style="padding:18px 22px;font:13px ${F};color:${C.mute};text-transform:uppercase;letter-spacing:.06em">${l}<br><span style="font:800 32px/1.2 ${F};color:${c};text-transform:none;letter-spacing:-.5px">${v}</span></td>`).join('')}</tr></table>`;

function layout({ pre, title, intro, body = '', cta, href, small }) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"></head>
<body style="margin:0;padding:0;background:${C.bg}"><div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${C.bg}">${esc(pre)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.bg}"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px">
<tr><td style="padding:0 6px 16px;font:800 24px ${F};color:${C.ink}">App<span style="color:${C.coral}">Carousel</span></td></tr>
<tr><td style="background-color:${C.violet};background-image:linear-gradient(135deg,${C.violet},${C.coral});border-radius:28px 28px 0 0;padding:34px 36px 32px">${slides}<h1 style="margin:20px 0 0;font:800 32px/1.12 ${F};color:#fff;letter-spacing:-.5px">${title}</h1></td></tr>
<tr><td style="background:#fff;border-radius:0 0 28px 28px;padding:30px 36px 36px;font:16px/1.65 ${F};color:${C.ink}"><p style="margin:0 0 14px">${intro}</p>${body}${cta ? btn(cta, href) : ''}${small ? `<p style="margin:22px 0 0;font-size:14px;color:${C.mute}">${small}</p>` : ''}</td></tr>
<tr><td style="padding:22px 12px 0;text-align:center;font:13px/1.6 ${F};color:${C.mute}">Questions? Just reply to this email${E.SUPPORT_EMAIL ? ` or write to ${esc(E.SUPPORT_EMAIL)}` : ''}.<br>© AppCarousel · <a href="${url('/legal.html#terms')}" style="color:${C.mute}">Terms</a> · <a href="${url('/legal.html#privacy')}" style="color:${C.mute}">Privacy</a></td></tr>
</table></td></tr></table></body></html>`;
  const strip = s => s.replace(/<[^>]+>/g, '');
  return { html, text: [strip(title), '', strip(intro), cta ? `\n${cta}: ${href}` : '', small ? `\n${strip(small)}` : ''].join('\n') };
}
const m = (subject, o) => ({ subject, ...layout(o) });
const app = url('/app.html');

const T = {
  welcome: ({ name } = {}) => m('Welcome to AppCarousel', { pre: 'Your account is ready. Here is how to make your first carousel.', title: name ? `Welcome aboard, ${esc(name)}.` : 'Welcome aboard.',
    intro: 'Thanks for joining <b>AppCarousel</b>. Turn any App Store or Google Play link into ready-to-post carousels and hook posts for TikTok, Instagram and X.',
    body: steps([['Choose a plan or credit pack', 'One credit makes one image.'], ['Paste your app link', 'We read your listing and write the copy for you.'], ['Download and post', 'Every image comes out in the right ratio for the feed.']]),
    cta: 'Choose your plan', href: app, small: 'Your account starts with 0 credits, so pick a plan or credit pack to begin.' }),
  pack: ({ credits, balance }) => m('Your credits are ready', { pre: `${credits} credits were added to your account.`, title: 'Your credits are ready.',
    intro: 'Thanks for your purchase. Your credits are in your account and they never expire.',
    body: stats([['Added', `+${credits}`, C.green], ['New balance', balance, C.violet]]), cta: 'Create a carousel', href: app,
    small: 'Lemon Squeezy sends your official receipt in a separate email.' }),
  subscription: ({ plan, credits, balance, renewsAt }) => m('Welcome to AppCarousel Pro', { pre: `Your Pro ${plan} plan is active.`, title: 'Welcome to Pro.',
    intro: `Your <b>Pro ${esc(plan)}</b> plan is active and your credits are ready.${renewsAt ? ` Your next renewal is on ${day(renewsAt)}.` : ''}`,
    body: stats([['Added', `+${credits}`, C.green], ['New balance', balance, C.violet]]), cta: 'Create a carousel', href: app,
    small: 'You can manage or cancel your plan any time in Credits &amp; plan in your dashboard.' }),
  renewal: ({ credits, balance }) => m('Your plan renewed', { pre: `${credits} fresh credits are in your account.`, title: 'Your plan renewed.',
    intro: 'Thanks for staying with AppCarousel. Your monthly credits have been added.',
    body: stats([['Added', `+${credits}`, C.green], ['New balance', balance, C.violet]]), cta: 'Create a carousel', href: app }),
  cancelled: ({ endsAt }) => m('Your subscription is cancelled', { pre: `You keep access until ${day(endsAt)}.`, title: 'Your subscription is cancelled.',
    intro: `You will keep access and your remaining credits until <b>${day(endsAt)}</b>. Changed your mind? You can resume your plan any time before then.`,
    cta: 'Resume my plan', href: app, small: 'Credits you already have stay in your account.' }),
  resetPassword: ({ url: link }) => m('Reset your AppCarousel password', { pre: 'This link works for one hour.', title: 'Reset your password.',
    intro: 'We received a request to reset the password for your account. The link below works for <b>one hour</b>.',
    cta: 'Choose a new password', href: link, small: 'If you did not ask for this, you can ignore this email. Your password will not change.' }),
  passwordChanged: () => m('Your AppCarousel password was changed', { pre: 'If this was not you, reset it right away.', title: 'Your password was changed.',
    intro: 'The password for your AppCarousel account was just changed. If this was you, there is nothing else to do and you can ignore this email.',
    cta: 'This was not me', href: url('/auth.html?mode=forgot'), small: 'If you did not make this change, reset your password now and reply to this email so we can help.' }),
  paymentFailed: () => m('We could not process your payment', { pre: 'Update your payment method to keep your plan active.', title: 'We could not process your payment.',
    intro: 'Your latest payment did not go through. Please update your payment method so your plan stays active.',
    cta: 'Update payment method', href: app, small: 'Open Credits &amp; plan and choose Manage subscription.' }),
};
module.exports = { sendMail, T };