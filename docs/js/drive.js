// Google ドライブとのやりとり。
// 権限は drive.file だけ＝「このアプリが作ったファイル」にしか触れない。他のファイルは見ることもできない。
import { GOOGLE_CLIENT_ID } from './config.js';
import { getSettings } from './store.js';
import { note } from './log.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const API = 'https://www.googleapis.com/drive/v3', UP = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER = 'application/vnd.google-apps.folder';
const TOKEN = 'kyokasho.token', FLOW = 'kyokasho.login';
export const CLIENT_ID_RE = /^\d{6,}-[a-z0-9]{10,}\.apps\.googleusercontent\.com$/;

export class NeedLogin extends Error { constructor() { super('Google ドライブへの接続が切れています'); this.name = 'NeedLogin'; } }
export class Offline extends Error { constructor() { super('インターネットにつながっていません'); this.name = 'Offline'; } }

export const clientId = async () => { const s = (await getSettings()).clientId; return CLIENT_ID_RE.test(s) ? s : CLIENT_ID_RE.test(GOOGLE_CLIENT_ID) ? GOOGLE_CLIENT_ID : ''; };
export const redirectUri = () => location.origin + location.pathname.replace(/index\.html$/, '');

// ---- 接続（ログイン） ----
// 鍵は最長1時間で無効になり、触れるのもこのアプリのファイルだけ。iPhoneはアプリを裏に回すと
// 終了させることがあるため、期限内は端末に置いておき、切れたらすぐ消す。
function token() {
  try {
    const t = JSON.parse(localStorage.getItem(TOKEN));
    if (t && t.exp > Date.now() + 60000) return t.value;
  } catch { /* 壊れていれば捨てる */ }
  localStorage.removeItem(TOKEN);
  return null;
}
export const hasToken = () => !!token();
export function forgetToken() { localStorage.removeItem(TOKEN); }

/** Googleの画面へ移動して許可をもらう。終わると元の画面に戻ってくる */
export async function login(action = '') {
  const id = await clientId();
  if (!id) throw new Error('先に、設定で Google ドライブの連携を設定してください');
  if (!navigator.onLine) throw new Offline();
  const state = [...crypto.getRandomValues(new Uint8Array(24))].map((v) => v.toString(16).padStart(2, '0')).join('');
  localStorage.setItem(FLOW, JSON.stringify({ state, hash: location.hash, action, at: Date.now() }));
  const q = new URLSearchParams({ client_id: id, redirect_uri: redirectUri(), response_type: 'token', scope: SCOPE, state });
  location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${q}`);
}

/** Googleから戻ってきたときの受け取り。アドレス欄に残る鍵はすぐ消す */
export function finishLogin() {
  const raw = location.hash.slice(1);
  if (!/(^|&)(access_token|error)=/.test(raw)) return null;
  const q = new URLSearchParams(raw);
  let flow = null;
  try { flow = JSON.parse(localStorage.getItem(FLOW)); } catch { /* 壊れていれば無視 */ }
  localStorage.removeItem(FLOW);
  const safe = typeof flow?.hash === 'string' && /^#\/[\w/-]*$/.test(flow.hash) ? flow.hash : '#/';
  history.replaceState(null, '', location.pathname + safe);
  // 自分が始めたログインの返事かどうかを確かめる（なりすまし対策）
  if (!flow || q.get('state') !== flow.state || Date.now() - flow.at > 20 * 60000) return { ok: false, message: '接続をやり直してください（確認の合言葉が一致しませんでした）' };
  if (q.get('error')) return { ok: false, message: q.get('error') === 'access_denied' ? '接続を取りやめました' : `Googleから断られました（${q.get('error').slice(0, 60)}）` };
  if (!(q.get('scope') || '').split(' ').includes(SCOPE)) return { ok: false, message: 'ドライブへの保存が許可されませんでした。もう一度接続して、チェックを入れてください' };
  localStorage.setItem(TOKEN, JSON.stringify({ value: q.get('access_token'), exp: Date.now() + Math.min(3600, Number(q.get('expires_in')) || 3000) * 1000 }));
  return { ok: true, action: flow.action || '' };
}

export async function logout() {
  const t = token();
  forgetToken();
  if (t) await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `token=${encodeURIComponent(t)}` }).catch(() => {});
}

// ---- 通信 ----
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(url, opt = {}, okExtra = []) {
  for (let n = 0; ; n++) {
    const t = token();
    if (!t) throw new NeedLogin();
    let r;
    try {
      r = await fetch(url, { ...opt, headers: { ...opt.headers, Authorization: `Bearer ${t}` }, credentials: 'omit', referrerPolicy: 'no-referrer' });
    } catch (e) {
      if (n < 2 && navigator.onLine && !opt.once) { await sleep(800 * 2 ** n); continue; }
      throw new Offline();
    }
    if (r.ok || okExtra.includes(r.status)) return r;
    if (r.status === 401) { forgetToken(); throw new NeedLogin(); }
    const body = await r.json().catch(() => null);
    const reason = body?.error?.errors?.[0]?.reason || '';
    if ((r.status === 429 || r.status >= 500 || /rateLimit/i.test(reason)) && n < 4 && !opt.once) { await sleep(1000 * 2 ** n + Math.random() * 500); continue; }
    note('drive', new Error(`${r.status} ${reason}`));
    const err = new Error(reason === 'storageQuotaExceeded' ? 'Google ドライブの空き容量が足りません' : reason === 'accessNotConfigured' ? 'Google側で「Google Drive API」が有効になっていません。設定手順をもう一度確認してください' : `Google ドライブでエラーが起きました（${r.status}）`);
    err.status = r.status;
    throw err;
  }
}
const json = async (url, method, body) => (await call(url, body ? { method, headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify(body) } : { method })).json();
const FIELDS = 'id,name,mimeType,parents,size,modifiedTime,sha256Checksum,appProperties,trashed';

/** このアプリが作ったファイルの一覧 */
export async function listFiles() {
  const out = [];
  let page = '';
  do {
    const q = new URLSearchParams({ q: "trashed=false and appProperties has { key='app' and value='kyokasho' }", fields: `nextPageToken,files(${FIELDS})`, pageSize: '500', spaces: 'drive', ...(page ? { pageToken: page } : {}) });
    const r = await json(`${API}/files?${q}`, 'GET');
    out.push(...r.files);
    page = r.nextPageToken || '';
  } while (page);
  return out;
}
export async function fileInfo(id) {
  const r = await call(`${API}/files/${encodeURIComponent(id)}?fields=${FIELDS}`, {}, [404]);
  return r.status === 404 ? null : r.json();
}
export const createFolder = (name, parent, props) => json(`${API}/files?fields=${FIELDS}`, 'POST', { name, mimeType: FOLDER, appProperties: { app: 'kyokasho', ...props }, ...(parent ? { parents: [parent] } : {}) });
export const updateMeta = (id, name, props) => json(`${API}/files/${encodeURIComponent(id)}?fields=${FIELDS}`, 'PATCH', { name, appProperties: props });
export const trash = (id) => json(`${API}/files/${encodeURIComponent(id)}?fields=id`, 'PATCH', { trashed: true });
export const isFolder = (f) => f.mimeType === FOLDER;

const CHUNK = 8 * 1024 * 1024;
/** PDFを送る。途中で切れても続きから再開し、最後に中身が一致しているかを確かめる */
export async function upload({ fileId, name, parent, props, blob, onProgress }) {
  const meta = { name, appProperties: { app: 'kyokasho', ...props }, ...(fileId ? {} : { parents: [parent], mimeType: 'application/pdf' }) };
  for (let round = 0; ; round++) {
    const start = await call(`${UP}/files${fileId ? `/${encodeURIComponent(fileId)}` : ''}?uploadType=resumable&fields=${FIELDS}`, {
      method: fileId ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': 'application/pdf', 'X-Upload-Content-Length': String(blob.size) },
      body: JSON.stringify(meta),
    });
    const session = start.headers.get('Location');
    if (!session || !session.startsWith('https://www.googleapis.com/')) throw new Error('Google ドライブへの送信を始められませんでした');
    try {
      const f = await send(session, blob, onProgress);
      if (f.sha256Checksum && f.sha256Checksum !== await sha256(blob)) throw new Error('送ったファイルが一致しませんでした');
      return f;
    } catch (e) {
      if (e instanceof NeedLogin || e instanceof Offline || round >= 1) throw e;
      note('upload', e);
    }
  }
}
async function send(session, blob, onProgress) {
  let at = 0, fails = 0;
  for (;;) {
    const end = Math.min(blob.size, at + CHUNK);
    onProgress?.(at / blob.size);
    let r;
    try {
      r = await call(session, { method: 'PUT', once: true, headers: { 'Content-Range': `bytes ${at}-${end - 1}/${blob.size}` }, body: blob.slice(at, end) }, [308]);
    } catch (e) {
      if (e instanceof NeedLogin || ++fails > 4) throw e;
      await sleep(1000 * 2 ** fails);
      r = await call(session, { method: 'PUT', headers: { 'Content-Range': `bytes */${blob.size}` } }, [308]);
      const got = r.status === 308 && r.headers.get('Range');
      if (r.status === 308) { if (!got) throw new Error('送信の続きを確認できませんでした'); at = Number(got.split('-')[1]) + 1; continue; }
    }
    if (r.status !== 308) { onProgress?.(1); return r.json(); }
    const got = r.headers.get('Range');
    at = got ? Number(got.split('-')[1]) + 1 : end;
  }
}
export async function sha256(blob) {
  const d = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(d)].map((v) => v.toString(16).padStart(2, '0')).join('');
}
export async function download(id, onProgress) {
  const r = await call(`${API}/files/${encodeURIComponent(id)}?alt=media`);
  const total = Number(r.headers.get('Content-Length')) || 0;
  if (!r.body?.getReader) return r.blob();
  const rd = r.body.getReader(), parts = [];
  let n = 0;
  for (;;) {
    let c;
    try { c = await rd.read(); } catch { throw new Offline(); }
    if (c.done) break;
    parts.push(c.value); n += c.value.length;
    if (total) onProgress?.(n / total);
  }
  return new Blob(parts, { type: 'application/pdf' });
}
