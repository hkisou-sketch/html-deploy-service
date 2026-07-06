// HTML → GitHub Pages 自動デプロイサービス
// ブラウザからHTMLをアップロードすると、1ファイル=1リポジトリで
// GitHub (hkisou-sketch) に作成・push・Pages有効化し、公開URLを返す。
// 追加インストール不要（Node標準機能 + ローカルの gh / git / curl を使用）。

const http = require('http');
const { execFile, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const PORT = 4321;
const BASE = __dirname;
const DEPLOY_DIR = path.join(BASE, 'deploys');

// 公開先アカウントと git 署名を決定する。
// 1) config.json の owner を最優先（社内共有アカウントに集約する運用）
// 2) 無ければ gh でログイン中の本人アカウントを自動判定
let OWNER, GIT_NAME, GIT_EMAIL;
function resolveIdentity() {
  let cfg = {};
  const cfgPath = path.join(BASE, 'config.json');
  if (fs.existsSync(cfgPath)) {
    try { cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')); } catch { cfg = {}; }
  }
  let login = cfg.owner;
  if (!login) {
    login = execFileSync('gh', ['api', 'user', '--jq', '.login'], { encoding: 'utf8' }).trim();
  }
  OWNER = login;
  GIT_NAME = cfg.gitName || login;
  GIT_EMAIL = cfg.gitEmail || `${login}@users.noreply.github.com`;
}

fs.mkdirSync(DEPLOY_DIR, { recursive: true });

// ---- helpers ---------------------------------------------------------------

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 20 * 1024 * 1024, ...opts }, (err, stdout, stderr) => {
      if (err) { err.stdout = stdout; err.stderr = stderr; reject(err); }
      else resolve({ stdout: stdout || '', stderr: stderr || '' });
    });
  });
}

// ファイル名 → GitHubリポジトリ名として使える slug
function slugify(name) {
  return String(name)
    .replace(/\.html?$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')   // 英数字以外は - に（日本語は落ちる）
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 90);
}

async function repoExists(name) {
  try {
    await run('gh', ['repo', 'view', `${OWNER}/${name}`, '--json', 'name']);
    return true;
  } catch { return false; }
}

async function git(dir, args) {
  return run('git', ['-C', dir, ...args]);
}

// SSE でクライアントに進捗を流す
function sse(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

// ---- deploy ----------------------------------------------------------------

async function deploy({ repoName, htmlContent }, onStep) {
  const name = repoName;
  const localDir = path.join(DEPLOY_DIR, name);
  const url = `https://${OWNER}.github.io/${name}/`;

  const exists = await repoExists(name);
  onStep(exists ? `既存リポジトリ ${name} を更新します` : `新規リポジトリ ${name} を作成します`);

  // 作業ディレクトリ準備
  if (exists) {
    if (!fs.existsSync(path.join(localDir, '.git'))) {
      // ローカルに無ければクローン
      fs.rmSync(localDir, { recursive: true, force: true });
      onStep('リモートからクローン中…');
      await run('gh', ['repo', 'clone', `${OWNER}/${name}`, localDir]);
    } else {
      onStep('ローカルの作業コピーを更新中…');
      try { await git(localDir, ['pull', '--ff-only']); } catch {}
    }
  } else {
    fs.rmSync(localDir, { recursive: true, force: true });
    fs.mkdirSync(localDir, { recursive: true });
    await git(localDir, ['init', '-q']);
  }

  // index.html を書き込み
  fs.writeFileSync(path.join(localDir, 'index.html'), htmlContent, 'utf8');

  // commit
  await git(localDir, ['add', 'index.html']);
  const stamp = new Date().toISOString().replace('T', ' ').slice(0, 16);
  try {
    await git(localDir, [
      '-c', `user.name=${GIT_NAME}`,
      '-c', `user.email=${GIT_EMAIL}`,
      'commit', '-q', '-m', exists ? `Update index.html (${stamp})` : `Publish index.html (${stamp})`,
    ]);
    onStep('コミットしました');
  } catch (e) {
    // 変更なし
    if (/nothing to commit/.test(e.stdout + e.stderr)) onStep('内容に変更はありませんでした');
    else throw e;
  }
  await git(localDir, ['branch', '-M', 'main']);

  // push / create
  if (exists) {
    onStep('push中…');
    await git(localDir, ['push', 'origin', 'main']);
  } else {
    onStep('GitHubにリポジトリ作成 & push中…');
    await run('gh', ['repo', 'create', `${OWNER}/${name}`, '--public', '--source', localDir, '--remote', 'origin', '--push']);
  }

  // GitHub Pages 有効化（既に有効なら無視）
  onStep('GitHub Pages を有効化中…');
  try {
    await run('gh', ['api', '-X', 'POST', `repos/${OWNER}/${name}/pages`,
      '-f', 'source[branch]=main', '-f', 'source[path]=/']);
  } catch (e) {
    const msg = e.stdout + e.stderr;
    if (/already exists|409/.test(msg)) onStep('Pagesは既に有効です');
    else throw e;
  }

  return { url, repo: `https://github.com/${OWNER}/${name}` };
}

async function checkLive(url) {
  try {
    const { stdout } = await run('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', '-m', '10', url]);
    return parseInt(stdout.trim(), 10) || 0;
  } catch { return 0; }
}

// ---- http server -----------------------------------------------------------

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 30 * 1024 * 1024) { reject(new Error('too large')); req.destroy(); } });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://localhost:${PORT}`);

  // トップページ
  if (req.method === 'GET' && u.pathname === '/') {
    const html = fs.readFileSync(path.join(BASE, 'public', 'index.html'));
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(html);
  }

  // 公開先アカウント情報（フロントの表示用）
  if (req.method === 'GET' && u.pathname === '/config') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ owner: OWNER }));
  }

  // 公開状態チェック
  if (req.method === 'GET' && u.pathname === '/status') {
    const target = u.searchParams.get('url');
    const code = await checkLive(target);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ code, live: code === 200 }));
  }

  // デプロイ（SSEで進捗ストリーム）
  if (req.method === 'POST' && u.pathname === '/deploy') {
    let payload;
    try { payload = JSON.parse(await readBody(req)); }
    catch { res.writeHead(400); return res.end('bad request'); }

    let repoName = slugify(payload.repoName || payload.filename || '');
    const htmlContent = payload.htmlContent || '';
    if (!repoName || !/^[a-z0-9][a-z0-9._-]*$/.test(repoName)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'URL名は英数字で指定してください（例: btob-ai-search）' }));
    }
    if (!htmlContent.trim()) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'HTMLの内容が空です' }));
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    });

    try {
      const result = await deploy({ repoName, htmlContent }, msg => sse(res, 'step', { message: msg }));
      sse(res, 'step', { message: '公開URLの反映を待っています（最大2分ほど）…' });

      // ライブになるまでポーリング
      let live = false;
      for (let i = 0; i < 24; i++) {
        const code = await checkLive(result.url);
        sse(res, 'ping', { attempt: i + 1, code });
        if (code === 200) { live = true; break; }
        await new Promise(r => setTimeout(r, 8000));
      }
      sse(res, 'done', { ...result, live });
    } catch (e) {
      sse(res, 'error', { message: (e.stderr || e.message || String(e)).slice(0, 2000) });
    }
    return res.end();
  }

  res.writeHead(404);
  res.end('not found');
});

// 起動前チェック: gh 認証と公開先アカウントの確定
try {
  execFileSync('gh', ['auth', 'status'], { stdio: 'ignore' });
} catch {
  console.error('\n  [エラー] GitHub CLI にログインしていません。');
  console.error('  先に次を実行してください:  gh auth login\n');
  process.exit(1);
}
try {
  resolveIdentity();
} catch (e) {
  console.error('\n  [エラー] 公開先アカウントを特定できませんでした。');
  console.error('  gh auth login を実行するか、config.json に owner を設定してください。\n');
  process.exit(1);
}

server.listen(PORT, () => {
  console.log(`\n  HTML自動デプロイサービス起動`);
  console.log(`  公開先アカウント: ${OWNER}  (URL: https://${OWNER}.github.io/<名前>/)`);
  console.log(`  → ブラウザで開く: http://localhost:${PORT}\n`);
});
