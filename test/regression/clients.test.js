// SPA-REGRESSION-001 / SPA-ADMIN-CLIENT-LIST-001 — the owner's client list holds EVERY client. Until
// 29 Nov 2026 Admin → Clients stopped at the 500 most recent, so Highbury
// could not find Andrew Clark there (the front Clients tab found him).
// Korakot: "the 501st client is still a client."
'use strict';
const h = require('./helpers');
const { pool, ok } = h;

(async () => {
  await h.initSchema();
  const staff = { id: await h.admin(), name: 'Admin', role: 'admin' };
  const api = h.server({ '/api/clients': 'src/routes/clients.js' }, staff);

  console.log('Admin client list (SPA-ADMIN-CLIENT-LIST-001):');
  // 520 clients with no visits; the list orders by last visit, then name, so
  // "Zzz" sorts last — past the old 500-row cap.
  const values = Array.from({ length: 520 }, (_, i) => `('Filler ${String(i).padStart(3, '0')} ${h.tag}', '0770000${String(i).padStart(4, '0')}')`).join(',');
  await pool.query(`INSERT INTO clients (name, phone) VALUES ${values}`);
  const old = (await pool.query(`INSERT INTO clients (name, phone, email) VALUES ($1, '07884475836', 'zzz@example.com') RETURNING id`, [`Zzz Old Client ${h.tag}`])).rows[0].id;
  const all = Number((await pool.query('SELECT COUNT(*)::int n FROM clients')).rows[0].n);

  let r = await api.j('/api/clients');
  ok(`the list holds every client (${all}), not just the most recent 500`, r.s === 200 && r.b.clients.length === all && r.b.clients.length > 500, { n: r.b?.clients?.length, all });
  ok('the client with the oldest visit is in it', r.b.clients.some((c) => c.id === old));
  r = await api.j(`/api/clients?q=${encodeURIComponent('Zzz Old')}`);
  ok('search by name finds them', r.s === 200 && r.b.clients.some((c) => c.id === old), r.b?.clients?.length);
  r = await api.j('/api/clients?q=07884%20475836');
  ok('search by phone (with a space) finds them', r.s === 200 && r.b.clients.some((c) => c.id === old), r.b?.clients?.length);
  r = await api.j('/api/clients?q=zzz%40example');
  ok('search by email finds them', r.s === 200 && r.b.clients.some((c) => c.id === old), r.b?.clients?.length);

  await pool.query(`DELETE FROM clients WHERE name LIKE $1 OR id = $2`, [`Filler % ${h.tag}`, old]);
  api.close();
  h.done();
})().catch((e) => { console.log('CRASH', e); process.exit(1); });
