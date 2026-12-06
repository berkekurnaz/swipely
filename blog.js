// Blog: Markdown files in content/blog/*.md  ->  server-rendered pages at /blog and /blog/:slug (good for SEO)
const fs = require('fs'), path = require('path');
const E = process.env, DIR = path.join(__dirname, 'content', 'blog');
const base = () => E.BASE_URL || 'http://localhost:3000';
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const slugify = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const day = d => new Date(d).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });

// ---- tiny Markdown renderer: ## ### headings, paragraphs, lists, > quotes, ---, **bold**, *italic*, `code`, [links](url) ----
const inline = s => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>').replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+|\/[^)\s]*)\)/g, '<a href="$2">$1</a>');
function md(src) {
  const out = []; let para = [], list = null;
  const flushP = () => { if (para.length) { out.push('<p>' + inline(para.join(' ')) + '</p>'); para = []; } };
  const flushL = () => { if (list) { out.push(`<${list.t}>` + list.i.map(x => '<li>' + inline(x) + '</li>').join('') + `</${list.t}>`); list = null; } };
  for (const raw of src.split('\n')) {
    const l = raw.trimEnd(); let m;
    if (!l.trim()) { flushP(); flushL(); continue; }
    if ((m = l.match(/^(#{2,3})\s+(.*)/))) { flushP(); flushL(); out.push(`<h${m[1].length} id="${slugify(m[2])}">${inline(m[2])}</h${m[1].length}>`); continue; }
    if ((m = l.match(/^>\s?(.*)/))) { flushP(); flushL(); out.push('<blockquote><p>' + inline(m[1]) + '</p></blockquote>'); continue; }
    if (/^---+$/.test(l)) { flushP(); flushL(); out.push('<hr>'); continue; }
    if ((m = l.match(/^[-*]\s+(.*)/))) { flushP(); if (!list || list.t !== 'ul') { flushL(); list = { t: 'ul', i: [] }; } list.i.push(m[1]); continue; }
    if ((m = l.match(/^\d+\.\s+(.*)/))) { flushP(); if (!list || list.t !== 'ol') { flushL(); list = { t: 'ol', i: [] }; } list.i.push(m[1]); continue; }
    flushL(); para.push(l.trim());
  }
  flushP(); flushL(); return out.join('\n');
}

function load() {
  if (!fs.existsSync(DIR)) return [];
  return fs.readdirSync(DIR).filter(f => f.endsWith('.md')).map(f => {
    const raw = fs.readFileSync(path.join(DIR, f), 'utf8').replace(/\r/g, ''), m = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
    if (!m) return null;
    const meta = Object.fromEntries(m[1].split('\n').map(l => { const i = l.indexOf(':'); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
    return { slug: f.replace(/\.md$/, ''), ...meta, html: md(m[2]), minutes: Math.max(1, Math.round(m[2].split(/\s+/).length / 220)) };
  }).filter(p => p && p.title && p.date).sort((a, b) => b.date.localeCompare(a.date));
}
let POSTS = load();
if (E.NODE_ENV !== 'production') setInterval(() => { POSTS = load(); }, 5000).unref(); // live reload while writing posts

const IC = { swipe: '<rect x="30" y="18" width="46" height="62" rx="8" opacity=".25"/><rect x="22" y="24" width="46" height="62" rx="8" opacity=".5"/><rect x="14" y="30" width="46" height="62" rx="8"/><path d="M68 88h24m0 0-8-8m8 8-8 8" stroke="currentColor" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
  chat: '<path d="M14 14h72a8 8 0 0 1 8 8v38a8 8 0 0 1-8 8H50L30 88V68H14a8 8 0 0 1-8-8V22a8 8 0 0 1 8-8z"/><rect x="20" y="30" width="48" height="6" rx="3" opacity=".4"/><rect x="20" y="44" width="30" height="6" rx="3" opacity=".4"/>',
  camera: '<rect x="8" y="28" width="84" height="56" rx="11" opacity=".4"/><circle cx="50" cy="56" r="17"/><rect x="34" y="14" width="26" height="14" rx="5"/>',
  phone: '<rect x="26" y="8" width="48" height="84" rx="10" opacity=".3"/><rect x="34" y="20" width="32" height="40" rx="6"/><rect x="34" y="68" width="22" height="6" rx="3" opacity=".6"/>',
  sparkles: '<path d="M44 10l9 28 28 9-28 9-9 28-9-28-28-9 28-9z"/><path d="M82 62l3 10 10 3-10 3-3 10-3-10-10-3 10-3z" opacity=".6"/>' };
const cover = p => `<div class="cov ${esc(p.cover || 'a')}"><svg viewBox="0 0 100 100" fill="currentColor" aria-hidden="true">${IC[p.icon] || IC.sparkles}</svg></div>`;

const CSS = `:root{--bg:#f4f2ff;--ink:#1a1446;--mute:#5d5890;--violet:#5b3df5;--coral:#ff5c8a;--lemon:#ffe14d;--card:#fff;--line:#dcd7ff}
@media (prefers-color-scheme:dark){:root{--bg:#120e33;--ink:#f1eeff;--mute:#a9a3d9;--card:#1d1850;--line:#352e7a}}
*{box-sizing:border-box;margin:0}body{background:var(--bg);color:var(--ink);font:17px/1.6 'DM Sans',system-ui,sans-serif}
h1,h2,h3,.logo{font-family:'Bricolage Grotesque',sans-serif;letter-spacing:-.03em;line-height:1.08}a{color:inherit}.wrap{max-width:1120px;margin:auto;padding:0 24px}
:focus-visible{outline:3px solid var(--coral);outline-offset:3px}::selection{background:var(--coral);color:#fff}
nav{display:flex;justify-content:space-between;align-items:center;padding:22px 0}.logo{font-size:26px;font-weight:800;text-decoration:none}.logo i{color:var(--coral);font-style:normal}
.nl{display:flex;align-items:center;gap:22px}.nl a:not(.btn){text-decoration:none;font-weight:700}.nl a:not(.btn):hover,.nl a.on{color:var(--coral)}
.btn{display:inline-block;background:var(--violet);color:#fff;padding:13px 26px;border-radius:999px;font:700 16px 'DM Sans',sans-serif;text-decoration:none;border:0;transition:transform .15s}.btn:hover{transform:translateY(-2px)}
.bh{padding:52px 0 10px}.eyebrow{display:inline-block;background:var(--card);border:2px solid var(--line);border-radius:999px;padding:5px 14px;font-weight:700;font-size:14px;margin-bottom:18px}
.bh h1{font-size:clamp(40px,6vw,72px);font-weight:800;max-width:12em}.bh p{color:var(--mute);font-size:20px;max-width:34em;margin-top:16px}
.cov{position:relative;overflow:hidden;border-radius:22px;aspect-ratio:4/3;display:grid;place-items:center;color:#fff}.cov:before{content:"";position:absolute;width:60%;aspect-ratio:1;border-radius:50%;right:-14%;top:-18%;background:var(--bl);opacity:.45}.cov svg{position:relative;width:38%}
.cov.a{background:linear-gradient(160deg,#5b3df5,#ff5c8a);--bl:#ffe14d}.cov.b{background:#0b0a24;color:#7ff5ff;--bl:#5b3df5}.cov.c{background:var(--lemon);color:#1a1446;--bl:#ff5c8a}
.cov.e{background:linear-gradient(160deg,#17b890,#5b3df5);--bl:#fff}.cov.g{background:linear-gradient(160deg,#ff9a5c,#ff5c8a);--bl:#5b3df5}.cov.h{background:#1a1446;color:var(--lemon);--bl:#ff5c8a}
.feat{display:grid;grid-template-columns:1.1fr 1fr;gap:30px;background:var(--card);border:2px solid var(--line);border-radius:30px;padding:18px;text-decoration:none;margin:34px 0 22px;align-items:center}
.feat h2{font-size:clamp(28px,3.4vw,42px);font-weight:800;margin:10px 0}.feat p,.pc p{color:var(--mute)}.cat{font-weight:800;font-size:13px;letter-spacing:.07em;text-transform:uppercase;color:var(--coral)}.meta{font-size:14px;color:var(--mute);margin-top:12px}
.grid{display:grid;grid-template-columns:repeat(2,1fr);gap:22px}.pc{display:block;background:var(--card);border:2px solid var(--line);border-radius:26px;padding:16px;text-decoration:none}.pc h3{font-size:25px;margin:14px 6px 6px}.pc p,.pc .meta,.pc .cat{margin-left:6px;margin-right:6px}.pc .cat{display:block;margin-top:14px}
.feat,.pc{transition:transform .25s,box-shadow .25s}.feat:hover,.pc:hover{transform:translateY(-4px);box-shadow:0 24px 40px -24px rgba(40,20,140,.4)}
.art{max-width:720px;margin:0 auto;padding:28px 24px 40px}.crumb{font-size:14px;color:var(--mute)}.crumb a{text-decoration:none;font-weight:700}
.art h1{font-size:clamp(36px,5vw,56px);font-weight:800;margin:14px 0 16px}.lede{font-size:21px;color:var(--mute)}.byline{display:flex;gap:10px;flex-wrap:wrap;font-size:15px;color:var(--mute);margin:20px 0 28px;padding-bottom:22px;border-bottom:2px solid var(--line)}
.prose{font-size:19px;line-height:1.75}.prose p,.prose ul,.prose ol,.prose blockquote{margin:0 0 20px}.prose h2{font-size:32px;font-weight:800;margin:46px 0 14px}.prose h3{font-size:23px;margin:30px 0 10px}
.prose ul,.prose ol{padding-left:26px}.prose li{margin:7px 0}.prose a{color:var(--violet);font-weight:700;text-underline-offset:3px}@media(prefers-color-scheme:dark){.prose a{color:#b9a8ff}}
.prose blockquote{border-left:5px solid var(--coral);padding:4px 0 4px 20px;font-size:21px;font-weight:500}.prose code{background:var(--card);border:1px solid var(--line);border-radius:6px;padding:1px 6px;font-size:.9em}.prose hr{border:0;border-top:2px solid var(--line);margin:36px 0}
.cta{margin:44px 0 10px;border-radius:28px;padding:34px;color:#fff;background:linear-gradient(135deg,#5b3df5,#ff5c8a)}.cta h2{font-size:32px;margin:0 0 8px;color:#fff}.cta p{opacity:.95;margin-bottom:20px}.cta .btn{background:var(--lemon);color:#1a1446}
.more{max-width:1120px;margin:30px auto 0;padding:0 24px}.more h2{font-size:30px;margin-bottom:18px}
footer{padding:50px 0 40px;color:var(--mute);font-size:15px;text-align:center}footer a{margin:0 6px}
@media(max-width:860px){.feat{grid-template-columns:1fr}.grid{grid-template-columns:1fr}}@media(max-width:760px){.nl a:not(.btn){display:none}.prose{font-size:18px}}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}`;

const ld = o => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`;
function page({ title, desc, p, body, type = 'website', extra = '' }) {
  const url = base() + p;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(desc)}"><link rel="canonical" href="${url}">
<link rel="alternate" type="application/rss+xml" title="AppCarousel blog" href="${base()}/blog/rss.xml">
<link rel="icon" type="image/svg+xml" href="/img/favicon.svg">
<meta property="og:type" content="${type}"><meta property="og:site_name" content="AppCarousel"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${url}"><meta property="og:image" content="${base()}/og-image.png"><meta name="twitter:card" content="summary_large_image">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,600;12..96,800&family=DM+Sans:wght@400;500;700&display=swap" rel="stylesheet">
<style>${CSS}</style>${extra}</head><body>
<div class="wrap"><nav><a class="logo" href="/">App<i>Carousel</i></a><span class="nl"><a href="/#how">How it works</a><a href="/#examples">Examples</a><a href="/#pricing">Pricing</a><a class="on" href="/blog">Blog</a><a class="btn" href="/auth.html">Sign in</a></span></nav></div>
${body}
<div class="wrap"><footer>© AppCarousel · <a href="/blog">Blog</a> · <a href="/legal.html#terms">Terms</a> · <a href="/legal.html#privacy">Privacy</a> · <a href="/legal.html#refunds">Refunds</a></footer></div></body></html>`;
}
const card = p => `<a class="pc" href="/blog/${p.slug}">${cover(p)}<span class="cat">${esc(p.category || 'Guide')}</span><h3>${esc(p.title)}</h3><p>${esc(p.description || '')}</p><div class="meta">${day(p.date)} · ${p.minutes} min read</div></a>`;

function index() {
  const [f, ...rest] = POSTS;
  const body = `<div class="wrap"><header class="bh"><span class="eyebrow">The AppCarousel blog</span><h1>Notes on getting your app seen.</h1><p>Practical guides on carousels, hook posts and promoting your app on TikTok, Instagram and X.</p></header>
${f ? `<a class="feat" href="/blog/${f.slug}">${cover(f)}<div><span class="cat">${esc(f.category || 'Guide')}</span><h2>${esc(f.title)}</h2><p>${esc(f.description || '')}</p><div class="meta">${day(f.date)} · ${f.minutes} min read</div></div></a>` : '<p>No posts yet.</p>'}
<div class="grid">${rest.map(card).join('')}</div></div>`;
  return page({ title: 'AppCarousel Blog: guides for promoting your app on social media', desc: 'Practical guides on carousels, hook posts and promoting your app on TikTok, Instagram and X.', p: '/blog', body,
    extra: ld({ '@context': 'https://schema.org', '@type': 'Blog', name: 'AppCarousel Blog', url: base() + '/blog' }) });
}
function post(slug) {
  const p = POSTS.find(x => x.slug === slug); if (!p) return null;
  const others = POSTS.filter(x => x.slug !== slug).slice(0, 2), url = `${base()}/blog/${p.slug}`;
  const body = `<div id="pg" style="position:fixed;top:0;left:0;height:4px;width:0;background:var(--coral);z-index:50"></div>
<article class="art"><div class="crumb"><a href="/blog">Blog</a> / ${esc(p.category || 'Guide')}</div><h1>${esc(p.title)}</h1><p class="lede">${esc(p.description || '')}</p>
<div class="byline"><span>By ${esc(p.author || 'The AppCarousel team')}</span><span>·</span><span>${day(p.date)}</span><span>·</span><span>${p.minutes} min read</span></div>
<div class="prose">${p.html}</div>
<div class="cta"><h2>Make a carousel from your app link.</h2><p>Paste your App Store or Google Play link and AppCarousel designs the slides for you.</p><a class="btn" href="/auth.html?mode=signup&utm_source=blog&utm_campaign=${p.slug}">Create my first carousel</a></div></article>
${others.length ? `<div class="more"><h2>Keep reading</h2><div class="grid">${others.map(card).join('')}</div></div>` : ''}
<script>addEventListener('scroll',()=>{const h=document.documentElement;document.getElementById('pg').style.width=Math.min(100,scrollY/(h.scrollHeight-innerHeight)*100)+'%'},{passive:true})</script>`;
  return page({ title: `${p.title} | AppCarousel`, desc: p.description || '', p: `/blog/${p.slug}`, body, type: 'article',
    extra: ld({ '@context': 'https://schema.org', '@graph': [
      { '@type': 'Article', headline: p.title, description: p.description, datePublished: p.date, dateModified: p.updated || p.date, image: base() + '/og-image.png',
        author: { '@type': 'Organization', name: 'AppCarousel' }, publisher: { '@type': 'Organization', name: 'AppCarousel' }, mainEntityOfPage: url },
      { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Blog', item: base() + '/blog' }, { '@type': 'ListItem', position: 2, name: p.title, item: url }] }] }) });
}
const notFound = () => page({ title: 'Page not found | AppCarousel', desc: 'This page does not exist.', p: '/blog', body: '<div class="wrap"><header class="bh"><h1>That post does not exist.</h1><p><a href="/blog">Back to the blog</a></p></header></div>' });
const rss = () => `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>AppCarousel Blog</title><link>${base()}/blog</link><description>Guides for promoting your app on social media.</description>${
  POSTS.map(p => `<item><title>${esc(p.title)}</title><link>${base()}/blog/${p.slug}</link><guid>${base()}/blog/${p.slug}</guid><pubDate>${new Date(p.date).toUTCString()}</pubDate><description>${esc(p.description || '')}</description></item>`).join('')}</channel></rss>`;
const urls = () => [['/blog', 'weekly', '0.8', POSTS[0] && POSTS[0].date], ...POSTS.map(p => [`/blog/${p.slug}`, 'monthly', '0.7', p.updated || p.date])];
module.exports = { index, post, notFound, rss, urls };