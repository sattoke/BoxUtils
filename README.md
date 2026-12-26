# BoxUtils

[Box](https://www.box.com/) のファイルやフォルダを開いたまま、Box Drive のパスやパス付きの Web リンクをコピーできる Chrome 拡張機能です。Windows ではエクスプローラーや比較ツールも呼び出せます。

**[Chrome ウェブストアから追加](https://chrome.google.com/webstore/detail/boxutils/gagpkhipmdbjnflmcfjjchoielldogmm)** · [Windows 用 Helper](https://github.com/sattoke/BoxUtilsHelper) · [プライバシーポリシー](https://github.com/sattoke/BoxUtils/blob/master/PrivacyPolicy.md)

## はじめに

**BoxUtils の主な機能を使うには、最初に Box API への接続が必要です。** ここでは、Box Drive のパスをクリックすると Box のページが開くリンクを作ってみます。Windows 用 Helper は不要です。

1. Chrome に BoxUtils を追加し、「セットアップ」で [Box への接続](#box-への接続) を済ませます。
2. Box でファイルやフォルダを開き、Chrome の拡張機能一覧で青いフォルダの **BoxUtils** を押します。
3. **「Windows パス付き Web リンク」** を押し、書式に対応したメール本文などに貼り付けます。

![接続前のポップアップ。右上にオプション、最下段に Windows パス付き Web リンクがあります。](docs/popup.png)

上のようにクライアント ID の設定を求められたら、右上の「オプション」から「セットアップ」を開いてください。

## 目的別の早見表

| やりたいこと | Box API 接続 | Windows 用 Helper | 追加の準備 |
| --- | --- | --- | --- |
| パスやファイル名をコピー | 必要 | 不要 | コピー形式を選択 |
| 更新日時やバッジを表示 | 必要 | 不要 | 表示条件を設定 |
| コピー済みのローカルパスを開く | 不要 | 必要 | 対象が PC から開けること |
| Box のファイルを PC で開く | 必要 | 必要 | [Box Drive](https://www.box.com/ja-jp/drive) |
| 2 つのバージョンを比較 | 必要 | 必要 | 比較ツール |
| URL をコピー | 不要 | 不要 | なし |

## 初期設定

初回は「セットアップ」が開きます。「使いたい機能」を選ぶと、必要な手順に絞り込めます。

### Box への接続

「セットアップ」と [Box 開発者コンソール](https://app.box.com/developers/console) を別々のタブで開きます。下図の矢印は、値をコピーする向きです。

![BoxUtils から Box へリダイレクト URI と CORS ドメインを登録して保存し、Box から認証情報を戻して接続テストします。](docs/box-setup.svg)

1. **アプリを選ぶ**　既存のユーザー認証アプリを開きます。新しく作る場合は「新規アプリ」→「ユーザー（OAuth 2.0）」を選び、名前と必要な利用目的を入力して「作成」を押します。
2. **「構成」に登録する**　「セットアップ」からリダイレクト URI を末尾の `/` までコピーします。拡張機能 ID が異なる場合は環境ごとに追加します。CORS ドメインも同時に登録しておくことをおすすめします。
3. **権限を設定する**　「アプリケーションスコープ」→「コンテンツ操作」でファイルとフォルダの読み取りを許可します。内容に応じたバッジを使う場合は書き込みも許可します。
4. **Box 側で「変更を保存」を押します。**
5. **接続を確認する**　Client ID と Client Secret を「セットアップ」に貼り付け、「認証情報を保存して接続テスト」を押し、Box でアクセスを許可します。

> **接続できないとき**　`redirect_uri_mismatch` が出たら、対象アプリの URI と保存状態を確認します。スコープ変更後は「再認証」を押します。アプリの作成や利用が制限される場合は Box 管理者に相談してください。[Box 公式の設定手順](https://developer.box.com/guides/authentication/oauth2/oauth2-setup)

### Windows との連携

1. [BoxUtilsHelper のリリース](https://github.com/sattoke/BoxUtilsHelper/releases) からインストーラーを入手します。ストア版は初期選択のまま進めます。展開した拡張機能を使う場合は [Helper のインストール手順](https://github.com/sattoke/BoxUtilsHelper#インストール方法) を参照してください。
2. 「セットアップ」→「BoxUtilsHelper」で **「接続を確認」** を押します。Helper 0.5.0 以降ではバージョンと検出候補を確認できます。
3. 差分表示を使う場合は、検出した比較ツールを設定に反映して「保存」を押します。

## コピー形式を選ぶ

例として、Box の「資料」にある `設計仕様書.xlsx` を共有してみます。

| 貼り付け先・目的 | ポップアップで選ぶ形式 | 貼り付け結果の例 |
| --- | --- | --- |
| クエリや # 以降を除いた URL を送る | シンプル URL | `https://app.box.com/file/123` |
| エクスプローラーで使う | Box Drive（Windows） | `%USERPROFILE%\Box\資料\設計仕様書.xlsx` |
| 両方をテキストで渡す | Box Drive と URL | パスと URL を 2 行で表示 |
| Markdown 文書に貼る | Markdown | `[パス](URL)` |
| メールでリンクを渡す | Windows パス付き Web リンク | パスを押すと Box が開くリンク |

「Windows パス付き Web リンク」は、書式に対応しない貼り付け先ではパスだけを貼り付けます。

### ボタンを編集する

「パスのコピー」でボタン名を押すと編集欄が開きます。ポップアップには設定順に左から右へ 2 列で並びます。

- **追加・複製**　プリセットを追加するか、似た設定の「複製」を押します。
- **書式を試す**　「変数を挿入」で値を選び、サンプルで確認します。テキストだけを使う場合は HTML 出力を空欄にします。
- **並べ替え**　左端のハンドルをドラッグするか、上下ボタンで移動します。削除した設定は保存前なら取り消せます。

最後に画面下の **「保存」** を押します。未保存の項目にはサイドバーに黄色い印が付きます。

### 共有用と自分の PC 用を使い分ける

| 設定欄 | Box の Web リンクを共有 | この PC のファイルを開く |
| --- | --- | --- |
| プレーンテキスト出力 | `${boxdrive_win}` | `${boxdrive_win_absolute}` |
| HTML 出力 | `<a href="${url_simple}">${boxdrive_win}</a>` | `<a href="${boxdrive_win_file_url}">${file_name}</a>` |

- **共有用**　「Box Drive リンクを挿入」で Web リンクの書式を入力できます。「Windows」の既定値は `%USERPROFILE%\Box` です。
- **この PC 用**　「パスのコピー」→「Box Drive のルートフォルダ」で「Windows の絶対パス」に `D:\Box` などを指定します。「Windows」に絶対パスがあれば流用できます。手動設定がない場合は Helper で検出を試みます。
- **端末ごとの設定**　Windows、macOS、旧 macOS のルートはこの端末だけに保存され、同期・エクスポートの対象外です。

絶対パスにはユーザー名が含まれる場合があります。HTML のリンク先には HTTPS と `file://` が使えますが、貼り付け先によってはローカルリンクを開けません。検索・置換はタグごとの表示文字列に適用され、リンク先は変わりません。

## Windows で開く・比較する

| 操作 | ポップアップで使う場所 |
| --- | --- |
| Box で表示中のファイルの親フォルダを開く | 現在の場所 → フォルダを開く |
| 関連付けられたアプリでファイルを開く | 現在の場所 → ファイルを開く |
| メールなどからコピーしたパスを開く | クリップボードのパス → フォルダを開く／ファイルを開く |

フォルダのページではどちらのボタンでも対象フォルダが開きます。旧ファイルサーバーのパスを使う場合は「パス変換」で変換規則を設定します。例えば `\\some-server\foo\bar` を `%USERPROFILE%\Box\foo\bar` に変換できます。

**差分表示**　Box のバージョン履歴で比較したい 2 つのバージョン番号を順に押します。`[1]` と `[2]` が付いたら「差分を表示」を押します。比較ツールは「差分」で手動指定もできます。

WinMerge の設定例

```text
"C:\Program Files\WinMerge\WinMergeU.exe" /e /maximize
```

## 外観と Box の表示

| 設定 | できること |
| --- | --- |
| 外観・Web 表示 → テーマ | ライト、ダーク、システム連動を選択。保存後はポップアップにも反映 |
| 外観・Web 表示 → 詳細日時 | 秒単位の更新日時と経過時間に応じた色を表示。初期状態では無効 |
| バッジ | ファイルの指定範囲に検索対象のバイト列があれば、指定した文字と色のバッジを表示 |

**v0.4.0 以前から更新してバッジを使う方へ**　Box 開発者コンソールでファイルとフォルダの書き込みを許可し、「変更を保存」→ BoxUtils の「再認証」を一度実行してください。

画面は Chrome の表示言語に応じて日本語または英語になります。未対応の言語では英語を使用し、自分で設定したボタン名や書式は維持されます。

## 認証と設定の管理

- 認証情報は Chrome プロファイルごとに保存します。旧版で同期していた認証情報は更新時に端末に移し、同期領域から削除します。他の端末では必要に応じて再入力してください。
- トークン失効時には再度ログインを求められることがあります。[Box のトークンについて](https://ja.developer.box.com/guides/authentication/tokens/)
- 「接続解除」は端末の認証情報を削除します。Box 側での失効を確認できなかった場合は Box のアカウント設定でも連携を確認してください。
- **シークレットは共有しないでください。** 現行のエクスポートには認証情報を含めません。旧版の設定ファイルには含まれる場合があります。比較コマンドなどを含む設定は信頼できるものだけを取り込んでください。

## 開発者向け

### ソースから読み込む

1. [GitHub](https://github.com/sattoke/BoxUtils) からクローンするか「Code」→「Download ZIP」で入手して展開します。
2. Chrome で `chrome://extensions/` を開き、デベロッパー モードを有効にします。
3. 「パッケージ化されていない拡張機能を読み込む」で `manifest.json` があるフォルダを選び、一覧に BoxUtils が表示されることを確認します。

### テスト

Node.js 24 と npm を用意し、リポジトリのルートで次を実行する。

```
npm ci
npx playwright install chromium
npm test
```

Linux でブラウザの依存ライブラリも必要な場合は、インストールに `npx playwright install --with-deps chromium` を使う。個別に実行する場合は `npm run test:unit` または `npm run test:browser` を使う。

- ユニットテストでは API の選択、Windows・macOS のパス、ルートフォルダ、ファイル名、URL と置換処理を検証する。
- Playwright は専用の Chromium を一時プロファイルで起動し、通常利用の Chrome の設定やログイン状態を使わない。Box のページ、認証処理、API 応答はテストで置き換える。認証情報は不要で、テストコードや Git に保存しないこと。
- ブラウザでは拡張機能のポップアップを別タブでも開き、Box Notes、通常ファイル、フォルダのコピー操作で API の呼び出し先と copy イベント時の文字列を検証する。コンソールエラーや未処理例外を検出すると失敗する。
- 実際の Box へのログイン、API 通信、実サイトの画面、OS のクリップボードへの反映、Box Drive とネイティブヘルパーによるファイル・フォルダの起動や差分表示、バッジや更新日時の表示は自動テストの対象外のため、実環境で別途確認する。

### リソース

- アイコンは下記の [icon rainbow](https://icon-rainbow.com/) や [Google Fonts](https://fonts.google.com/) の素材を使用。
  - [シンプルなフォルダのアイコン素材 4](https://icon-rainbow.com/%e3%82%b7%e3%83%b3%e3%83%97%e3%83%ab%e3%81%aa%e3%83%95%e3%82%a9%e3%83%ab%e3%83%80%e3%81%ae%e3%82%a2%e3%82%a4%e3%82%b3%e3%83%b3%e7%b4%a0%e6%9d%90-4/)
  - [Folder Open](https://fonts.google.com/icons?icon.query=folder+open&icon.style=Rounded)
  - [File Open](https://fonts.google.com/icons?icon.query=file+open&icon.style=Rounded)
  - [Content Copy](https://fonts.google.com/icons?icon.query=content+copy&icon.style=Rounded)
