# html-deploy-service

HTMLファイルをブラウザにドラッグ&ドロップするだけで、**GitHub Pages に公開して閲覧用URLを発行**する社内ツールです。IDEATECH社内向け。

- 1ファイル = 1リポジトリ（`index.html`）
- 公開URL: `https://<公開先アカウント>.github.io/<名前>/`
- 追加インストール不要（Node標準機能 + `gh` / `git` / `curl` を使用）

---

## セットアップ（初回のみ）

### 1. 必要なもの
- **Node.js**（v18以上） … `node -v` で確認。無ければ https://nodejs.org からインストール
- **GitHub CLI (`gh`)** … `gh --version` で確認。無ければ `brew install gh`

### 2. このリポジトリを取得
```bash
git clone https://github.com/hkisou-sketch/html-deploy-service.git
cd html-deploy-service
```

### 3. GitHub にログイン
公開は **共有アカウント（`config.json` の `owner`）名義** で行われます。
そのため、共有アカウントで `gh` にログインしてください。

```bash
gh auth login
```
- Account: **共有アカウントのログイン情報を使用**（ブラウザ認証 or トークン）
- 認証プロトコル: HTTPS でも SSH でもOK

> 自分個人のアカウントで公開したい場合は `config.json` を削除すれば、ログイン中の本人アカウントに自動で切り替わります。

---

## 使い方

1. `起動.command` を**ダブルクリック**（またはターミナルで `node server.js`）
   - 初回は Finder で右クリック → 「開く」でブロック解除
2. 自動で開く `http://localhost:4321` にアクセス
3. HTMLファイルを**ドラッグ&ドロップ**
4. URL名（英数字・ハイフン）を確認して「**公開する**」
5. 進捗が流れ、完了すると公開URLが表示されます（コピー / サイトを開く / リポジトリ）

- 同じURL名で再アップすると、**同じリポジトリを更新**（URLはそのまま中身だけ差し替え）
- 公開直後は GitHub Pages のビルドに1〜2分かかることがあります

---

## 設定（config.json）

```json
{
  "owner": "hkisou-sketch"
}
```
| キー | 説明 |
|------|------|
| `owner`   | 公開先のGitHubアカウント。未設定なら `gh` ログイン中の本人を自動判定 |
| `gitName` | （任意）コミット署名の名前。未設定なら `owner` |
| `gitEmail`| （任意）コミット署名のメール。未設定なら `<owner>@users.noreply.github.com` |

---

## 仕組み

`server.js` が以下を自動実行します。

1. アップされたHTMLを `deploys/<名前>/index.html` に保存してコミット
2. `gh repo create <owner>/<名前> --public --source=. --push`（既存なら更新push）
3. `gh api -X POST repos/<owner>/<名前>/pages` で GitHub Pages を有効化
4. 公開URLの反映をポーリング確認して表示

## 注意
- 公開されるHTMLは **public リポジトリ** になります。社外秘の内容は載せないでください。
- `deploys/` は各サイトの作業コピーで、リポジトリには含めません（`.gitignore`）。
