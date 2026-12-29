// TelemetryDO: SQLite-backed Durable Object (Cloudflare Free plan, new_sqlite_classes).
// Holds anonymous daily aggregate counters and free-tier rate-limit counters,
// so telemetry and rate limiting no longer write to the shared KV namespace.
// No invoice contents, XML, PDFs or PII beyond the client IP used as the rate-limit key
// (same key that was previously stored in KV as rl:<day>:<ip>).

const FREE_DAILY = 10;

export class TelemetryDO {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.sql = state.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS daily_stats (
      day TEXT NOT NULL,
      metric TEXT NOT NULL,
      key TEXT NOT NULL,
      count INTEGER NOT NULL,
      PRIMARY KEY (day, metric, key)
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS rate_limits (
      day TEXT NOT NULL,
      ip TEXT NOT NULL,
      used INTEGER NOT NULL,
      PRIMARY KEY (day, ip)
    )`);
  }

  bump(day, metric, key) {
    this.sql.exec(
      `INSERT INTO daily_stats (day, metric, key, count) VALUES (?, ?, ?, 1)
       ON CONFLICT(day, metric, key) DO UPDATE SET count = count + 1`,
      day,
      metric,
      key,
    );
  }

  // Mirrors bumpCapped() in telemetry.js: bound cardinality of route/source keys.
  bumpCapped(day, metric, key, cap) {
    const existing = this.sql
      .exec('SELECT 1 FROM daily_stats WHERE day = ? AND metric = ? AND key = ?', day, metric, key)
      .toArray();
    if (existing.length) return this.bump(day, metric, key);
    const n = this.sql
      .exec('SELECT COUNT(*) AS n FROM daily_stats WHERE day = ? AND metric = ?', day, metric)
      .toArray()[0].n;
    if (n >= cap - 1) return this.bump(day, metric, 'other');
    return this.bump(day, metric, key);
  }

  record(event, caps) {
    const day = String(event.day);
    this.bump(day, 'total', '');
    this.bumpCapped(day, 'route', String(event.route || 'other'), caps.maxRouteKeys);
    this.bumpCapped(day, 'source', String(event.source || 'direct'), caps.maxSourceKeys);
    if (event.status === 402) this.bump(day, 'paid_402', '');
    if (event.paidOk) this.bump(day, 'paid_ok', '');
  }

  readDays(days) {
    const out = {};
    for (const day of days) {
      const stats = { date: day, total: 0, by_route: {}, by_source: {}, paid_402: 0, paid_ok: 0 };
      const rows = this.sql.exec('SELECT metric, key, count FROM daily_stats WHERE day = ?', day).toArray();
      for (const r of rows) {
        const c = Number(r.count) || 0;
        if (r.metric === 'total') stats.total += c;
        else if (r.metric === 'paid_402') stats.paid_402 += c;
        else if (r.metric === 'paid_ok') stats.paid_ok += c;
        else if (r.metric === 'route') stats.by_route[r.key] = (stats.by_route[r.key] || 0) + c;
        else if (r.metric === 'source') stats.by_source[r.key] = (stats.by_source[r.key] || 0) + c;
      }
      out[day] = stats;
    }
    return out;
  }

  rlUsed(day, ip) {
    const rows = this.sql.exec('SELECT used FROM rate_limits WHERE day = ? AND ip = ?', day, ip).toArray();
    return rows.length ? Number(rows[0].used) || 0 : 0;
  }

  rlRemaining(day, ip) {
    return Math.max(0, FREE_DAILY - this.rlUsed(day, ip));
  }

  rlConsume(day, ip) {
    const used = this.rlUsed(day, ip);
    if (used >= FREE_DAILY) return { ok: false, remaining: 0 };
    const next = used + 1;
    this.sql.exec(
      `INSERT INTO rate_limits (day, ip, used) VALUES (?, ?, ?)
       ON CONFLICT(day, ip) DO UPDATE SET used = excluded.used`,
      day,
      ip,
      next,
    );
    // opportunistic cleanup of old days
    if (next === 1) this.sql.exec('DELETE FROM rate_limits WHERE day < ?', day);
    return { ok: true, remaining: FREE_DAILY - next };
  }

  async fetch(request) {
    const url = new URL(request.url);
    try {
      const body = request.method === 'POST' ? await request.json() : {};
      let result;
      switch (url.pathname) {
        case '/record':
          this.record(body.event, body.caps);
          result = { ok: true };
          break;
        case '/read':
          result = this.readDays(body.days || []);
          break;
        case '/rl/remaining':
          result = { remaining: this.rlRemaining(body.day, body.ip) };
          break;
        case '/rl/consume':
          result = this.rlConsume(body.day, body.ip);
          break;
        default:
          return Response.json({ error: 'not found' }, { status: 404 });
      }
      return Response.json(result);
    } catch (e) {
      return Response.json({ error: String(e && e.message || e) }, { status: 500 });
    }
  }
}
