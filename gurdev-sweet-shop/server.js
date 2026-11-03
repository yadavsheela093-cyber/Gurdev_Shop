// Gurdev Sweet Shop - zero-dependency backend (only Node.js built-ins).
// Run:  node server.js     -> http://localhost:3000
const http = require('http'), fs = require('fs'), path = require('path');
const PORT = process.env.PORT || 3000;
const ADMIN_KEY = process.env.ADMIN_KEY || 'admin123';   // change this!
const SHOP_PHONE = process.env.SHOP_PHONE || '';          // e.g. 919876543210
const PUB = path.join(__dirname, 'public'), IMG = path.join(PUB, 'images');
const DB = path.join(__dirname, 'orders.json');
fs.mkdirSync(IMG, { recursive: true });

const menu = JSON.parse(fs.readFileSync(path.join(__dirname, 'menu.json'), 'utf8'));
const items = {}; menu.forEach(c => c.items.forEach(i => (items[i.id] = i)));
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const EXT = ['jpg', 'jpeg', 'png', 'webp'];

const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
const readOrders = () => { try { return JSON.parse(fs.readFileSync(DB, 'utf8')); } catch { return []; } };
const saveOrders = o => fs.writeFileSync(DB, JSON.stringify(o, null, 2));
const isAdmin = req => req.headers['x-admin-key'] === ADMIN_KEY;
const imageFor = id => {
  for (const e of EXT) { const f = path.join(IMG, id + '.' + e);
    if (fs.existsSync(f)) return '/images/' + id + '.' + e + '?v=' + Math.floor(fs.statSync(f).mtimeMs); }
  return null;
};
const readBody = (req, max) => new Promise((ok, no) => {
  let s = '';
  req.on('data', c => { s += c; if (s.length > max) { no(new Error('Request too large')); req.destroy(); } });
  req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch { no(new Error('Invalid JSON')); } });
});

async function api(req, res, url) {
  const p = url.pathname, m = req.method;
  if (p === '/api/menu' && m === 'GET') {
    return json(res, 200, { phone: SHOP_PHONE, menu: menu.map(c => ({ category: c.category, items: c.items.map(i => ({ ...i, image: imageFor(i.id) })) })) });
  }
  if (p === '/api/orders' && m === 'POST') {
    const { name, phone, address, note, items: cart } = await readBody(req, 50000);
    if (!name || String(name).trim().length < 2) return json(res, 400, { error: 'Please enter your name.' });
    if (!/^[6-9]\d{9}$/.test(String(phone || ''))) return json(res, 400, { error: 'Enter a valid 10-digit mobile number.' });
    if (!address || String(address).trim().length < 6) return json(res, 400, { error: 'Please enter your full delivery address.' });
    if (!Array.isArray(cart) || !cart.length) return json(res, 400, { error: 'Your cart is empty.' });
    let total = 0; const lines = [];
    for (const it of cart) {
      const p0 = items[it.id], qty = parseInt(it.qty, 10);
      if (!p0 || !(qty > 0 && qty <= 50)) return json(res, 400, { error: 'Invalid item in cart.' });
      total += p0.price * qty; lines.push({ id: p0.id, name: p0.name, price: p0.price, qty });
    }
    const orders = readOrders();
    const order = { id: 'GSS' + String(orders.length + 1).padStart(4, '0'), createdAt: new Date().toISOString(), status: 'new',
      name: String(name).trim().slice(0, 60), phone, address: String(address).trim().slice(0, 250), note: String(note || '').slice(0, 200), items: lines, total };
    orders.push(order); saveOrders(orders);
    return json(res, 201, { id: order.id, total });
  }
  if (p === '/api/orders' && m === 'GET') {
    if (!isAdmin(req)) return json(res, 401, { error: 'Wrong admin key.' });
    return json(res, 200, readOrders().reverse());
  }
  const mo = p.match(/^\/api\/orders\/(\w+)$/);
  if (mo && m === 'PATCH') {
    if (!isAdmin(req)) return json(res, 401, { error: 'Wrong admin key.' });
    const { status } = await readBody(req, 2000);
    if (!['new', 'preparing', 'delivered', 'cancelled'].includes(status)) return json(res, 400, { error: 'Bad status.' });
    const orders = readOrders(), o = orders.find(x => x.id === mo[1]);
    if (!o) return json(res, 404, { error: 'Order not found.' });
    o.status = status; saveOrders(orders); return json(res, 200, o);
  }
  if (p === '/api/photo' && m === 'POST') {
    if (!isAdmin(req)) return json(res, 401, { error: 'Wrong admin key.' });
    const { id, dataUrl } = await readBody(req, 8_000_000);
    const mm = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(dataUrl || '');
    if (!items[id] || !mm) return json(res, 400, { error: 'Bad dish or image.' });
    EXT.forEach(e => { try { fs.unlinkSync(path.join(IMG, id + '.' + e)); } catch {} });
    fs.writeFileSync(path.join(IMG, id + '.' + (mm[1] === 'jpeg' ? 'jpg' : mm[1])), Buffer.from(mm[2], 'base64'));
    return json(res, 200, { ok: true, image: imageFor(id) });
  }
  return json(res, 404, { error: 'Not found.' });
}

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/admin') { res.writeHead(302, { Location: '/#admin' }); return res.end(); }
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUB, rel));
  if (!file.startsWith(PUB)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    res.end(data);
  });
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try { url.pathname.startsWith('/api/') ? await api(req, res, url) : serveStatic(req, res, url); }
  catch (e) { json(res, 400, { error: e.message || 'Something went wrong.' }); }
}).listen(PORT, () => {
  console.log('\n  Gurdev Sweet Shop is running!');
  console.log('  Website : http://localhost:' + PORT);
  console.log('  Admin   : same website > footer > "Shop login"  (key: ' + ADMIN_KEY + ')\n');
});
