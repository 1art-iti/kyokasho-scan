// テスト用：Google ドライブのふりをする（window.fetch を差し替える）
const real = window.fetch.bind(window);
export const D = { files: new Map(), sessions: new Map(), log: [], fail: [], n: 0, clock: Date.parse('2026-12-24T00:00:00Z') };
const sha = async (b) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await b.arrayBuffer()))].map((v) => v.toString(16).padStart(2, '0')).join('');
const J = (o, s = 200, h = {}) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', ...h } });
const view = (f) => ({ id: f.id, name: f.name, mimeType: f.mimeType, parents: f.parents, size: f.blob ? String(f.blob.size) : undefined, modifiedTime: f.modifiedTime, sha256Checksum: f.sha, appProperties: f.appProperties, trashed: !!f.trashed });
const stamp = () => new Date(D.clock += 1000).toISOString();
export async function put(f, blob) { if (blob) { f.blob = blob; f.sha = await sha(blob); } f.modifiedTime = stamp(); f.versions = (f.versions || 0) + 1; D.files.set(f.id, f); return f; }
window.fetch = async (url, opt = {}) => {
  const u = new URL(url, location.href);
  if (!/googleapis\.com$/.test(u.hostname)) return real(url, opt);
  const m = opt.method || 'GET', body = typeof opt.body === 'string' ? JSON.parse(opt.body.startsWith('{') ? opt.body : 'null') : opt.body;
  D.log.push(`${m} ${u.pathname}${u.searchParams.get('uploadType') ? ' 送信開始' : ''}${opt.headers?.['Content-Range'] ? ` ${opt.headers['Content-Range']}` : ''}`);
  const rule = D.fail.find((r) => r.times > 0 && r.match.test(`${m} ${u.pathname}${u.search}`));
  if (rule) { rule.times--; if (rule.status === 0) throw new TypeError('Failed to fetch'); return J({ error: { errors: [{ reason: rule.reason || '' }] } }, rule.status); }
  if (u.hostname === 'oauth2.googleapis.com') return new Response('');
  if (opt.headers?.Authorization !== 'Bearer good') return J({}, 401);
  if (u.pathname.startsWith('/session/')) {
    const s = D.sessions.get(u.pathname), r = opt.headers['Content-Range'];
    const range = () => (s.got.size ? { Range: `bytes=0-${s.got.size - 1}` } : {});
    if (r.startsWith('bytes */')) return new Response(null, { status: 308, headers: range() });
    const [, a, b, total] = r.match(/bytes (\d+)-(\d+)\/(\d+)/).map(Number);
    if (a !== s.got.size) return J({}, 400);
    s.got = new Blob([s.got, body]);
    if (b + 1 < total) return new Response(null, { status: 308, headers: range() });
    const f = s.id ? D.files.get(s.id) : { id: `f${++D.n}` };
    Object.assign(f, { name: s.meta.name, parents: s.meta.parents || f.parents, mimeType: 'application/pdf', appProperties: { ...f.appProperties, ...s.meta.appProperties } });
    return J(view(await put(f, new Blob([s.got], { type: 'application/pdf' }))));
  }
  const id = u.pathname.match(/\/files\/([^/]+)$/)?.[1], f = id && D.files.get(id);
  if (id && !f) return J({}, 404);
  if (u.pathname.startsWith('/upload/')) { const k = `/session/${++D.n}`; D.sessions.set(k, { id, meta: body, got: new Blob([]) }); return new Response('', { headers: { Location: `https://www.googleapis.com${k}` } }); }
  if (m === 'GET' && !id) return J({ files: [...D.files.values()].filter((x) => !x.trashed && !(x.parents || []).some((p) => D.files.get(p)?.trashed)).map(view) });
  if (m === 'GET') return u.searchParams.get('alt') === 'media' ? new Response(f.blob, { headers: { 'Content-Length': String(f.blob.size) } }) : J(view({ ...f, trashed: f.trashed || (f.parents || []).some((p) => D.files.get(p)?.trashed) }));
  if (m === 'POST') return J(view(await put({ id: `f${++D.n}`, ...body })));
  if (m === 'PATCH') { Object.assign(f, { ...body, appProperties: { ...f.appProperties, ...body.appProperties } }); return J(view(await put(f))); }
};
