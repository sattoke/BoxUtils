# Markdown 相対参照の技術検証

このディレクトリは開発用。本体の実装は src/markdown*.js。新エディタの通常ファイル表示で相対画像を確認済み。DOM の取得は [調査手順](調査手順.md) を参照。

## 対象の切り分け

[新エディタの発表](https://blog.box.com/introducing-box-markdown-editor) では一覧・検索からの .md の起動と Code、Preview、Split が案内されている。[一般のプレビュー](https://support.box.com/hc/en-us/articles/360044195013-Introducing-Box-Preview) や [従来の相対リンク](https://community.box.com/support-forum-47/relative-path-of-markdown-file-preview-on-box-4468)、[画像の報告](https://community.box.com/support-forum-47/markdown-preview-and-images-from-box-5281) からは、閲覧専用・共有・過去版で旧 Markdown レンダラーが現在も使われているか確定できない。旧方式専用の実装は保留。共有 URL や過去版を現行ファイル扱いしない。

## 実機の第1回調査

通常の /file/数字 で Preview・Split・Edited はいずれもトップ文書の .MarkdownPreviewContent 内の .MarkdownPreviewContent-editor 配下に編集可能な .ProseMirror がある。iframe と開いた Shadow DOM は検出されなかった。Preview と Split のルートの一時番号は異なり、Split と Edited は同じ番号。内部レンダラーの同一性や保存前後の置換タイミングは未確定。Code は対象参照が0件。

各表示で可視の a が11件。相対9件、外部1件、ページ内1件。href 属性には相対値があり、プロパティは同一オリジンの絶対 URL。代替テキスト一致の img は0件。画像自体が削除されたとは限らない。Edited は自動保存後の可能性がある。編集領域の href や src の変更が自動保存される危険があるので view.js はここに直接適用しない。リンクは元属性に触れない操作時の解決、画像は編集領域外での補助表示を検討する。

第2版はテスト文書の要素構造、既知の目印、画像属性の種類とページ側の Blob 復号結果を追加する。ページ側からの応答は参考値で認可判断には使わない。模擬確認は node dev/markdown/probe.test.cjs を実行。

## 試作の構成

- src/markdown-path.js がパスを検証し、src/markdown-worker.js が API を呼ぶ。src/background.js の ID 抽出とエンドポイント生成、src/web-path.js の folderRequest と folderPages を使用。ファイルの parent と path_collection から出発し、階層ごとに一覧を最後まで取得する。NFC と小文字化後に一意でない項目や祖先を確認できない上位参照は解決しない。クエリ付き、先頭 /、不正なエスケープ、エンコードしたパス区切りは扱わない。例は Project/README.md を参照。
- view.js は呼び出し元が指定する描画専用領域に限定した試作。src / href の元属性、ノードと処理の同一性を確認し、変更を120msまとめる。停止時には属性を戻して Blob URL を解放する。実際の Box の領域を推測する処理は含まない。
- 最大3並列で保留128件。文書別メモリに一覧等32件、画像4件まで。正常結果30秒、失敗3秒、429後60秒休止。再要求時に再評価し、表示中の結果を定期更新する機能はない。1フォルダ2万項目、1画像5 MiB までの試験値。既存の永続バッジキャッシュへは書き込まない。
- [元画像取得](https://developer.box.com/reference/get-files-id-content/) の結果を想定し、署名を確認して PNG、JPEG、GIF、WebP のバイトだけを JSON 通信する。SVG・HTML は画像として扱わない。Service Worker では [Blob URL を作成できない](https://developer.mozilla.org/en-US/docs/Web/API/URL/createObjectURL_static) ので Content Script 側で生成する。Data URL の長い文字列や期限付きの署名 URL を DOM に置かず、変換待ちのある Box 表現も初期候補から外した。実際のリダイレクト先・権限・ダウンロード制限は未検証。
- [実行環境による CSP の差](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts) に注意。隔離環境でのデコード成功だけではページ側の許可を確認できない。browser.cjs はテスト専用の MAIN スクリプトで無害な1ピクセルだけを検査し、img-src 'none' なら画像の解決を行わない。本体でページからのイベントを認可の根拠にしてはいけない。Box の実 CSP を確認して方式を決定する。

## 実行

BoxUtils 直下で次を実行する。

```sh
node --test dev/markdown/resolve.test.cjs
node dev/markdown/browser.cjs
node dev/markdown/editor.cjs
npm test
```

browser.cjs は一時フォルダ内の拡張機能と一時プロファイルを使用する。対象は人工的に用意した描画専用領域で、Box API 応答と認証は模擬。認証済み Box の動作を証明するテストではない。検証専用メッセージやテスト用フレーム判定を製品へ流用しない。

## 第2回調査と本体での検証

Preview と Split は .MarkdownPreviewContent-editor 内の .ProseMirror.ProseMirror-example-setup-style、Code と Split の入力側は別の .ProseMirror 内の .cm-editor。画像8件は編集不可の span[data-image-placeholder] と Load Image ボタン。後続の img には src がない。HTML の例はテキストになっている。第2版の pageBlob は3モードとも true。これはページ内の試験用 Blob の復号結果であり、本体による表示の確認ではない。

src/markdown.js は title と aria-label の両方から同じ相対画像パスが一意に取れる場合に限定し、画面に近づいたときに取得する。実機で title が `BU-MD-A (./images/alternate.png)` と `BU-MD-D (images/architecture.png)`、aria-label が両方とも `Image not loaded: ` に続いて title 全体を含むことを確認した。表示ラベルと外側の括弧を除いてパスを取得する。状態文の言語には依存しない。editor.cjs でこの2件を再現する。CSS の疑似要素を使い、元の属性や子要素は変更しない。リンクは元の href を残してクリック時に遷移する。認証の自動更新時に対話が必要な場合は処理を中止する。開発者ツールの詳細ログで [BoxUtils Markdown] を確認できる。ファイル名や URL は記録しない。

### Preview と Split の実機スクリーンショットでの確認結果

両モードで A は変更後の赤い alternate.png、D は青い architecture.png。G は日本語と空白を含む JPEG、H は WebP、I はオレンジ色の 1×1 GIF。I は原寸のスクリーンショットで 4 枚とも該当位置に #E05A14 の画素が 1 個あることを確認した。P の参照形式と R のリンク内画像も表示された。J の欠損画像は Box の Load Image が残り、Q の HTML はテキスト表示。Split の入力欄には元の相対パスが残っている。

その後の実機操作で相対リンクから正常に移動できたとの報告を受けた。クリック方法別の結果や見出し位置への移動は個別に記録していない。追加の実機確認では、閲覧とモード切り替えだけで版番号や更新日時が変わらないこと、Split での画像パスの変更・削除・取り消しが表示に反映されること、自動保存後の再読み込みでも原文の相対パスと表示が保たれることが報告された。設定をオフにしてから再びオンにする操作も、ページを再読み込みせずに反映された。

### 実機確認手順

1. テスト用プロファイルに本体を読み込み、Box API に接続する。既存の Project/README.md の版番号と共有状態を記録する。調査用拡張機能は不要。
2. フォルダから開き Preview と Split で A、D、G、H、I、P、R の画像を確認する。J は元のまま。Q は HTML のテキスト。L と M は Box の挙動のまま。画像が出なければ A と D の title と aria-label の書式をテスト文書だけで確認する。
3. B は docs/design.md、C は docs、E は直下の notes.md。design.md の C と D が別ファイルを開くことも確認する。戻る操作、Code からの切り替え、オプションの両チェックの変更を試す。閲覧だけでは版番号や共有状態が変わらないことを確認する。
4. 編集テストはコピー上で行う。Split で A の参照を alternate.png と architecture.png の間で切り替え、削除・再追加する。保存後に Code で Blob URL や Box URL が混入していないことを確認する。Box 自身の自動保存による版の追加とは区別する。

### 相対リンクの右クリック

Preview と Split で B を右クリックし、元のパスと 2 つの操作が出ること、コピーした URL の末尾が `#architecture` になることを確認する。「リンク先」に表示された URL を右クリックしたときの Chrome 標準メニューでは、リンクのアドレスが解決済みの Box URL になることを確認する。C は新しいタブに docs フォルダが開く。リンク内画像 R でも同じメニューを確認する。Esc で閉じ、Shift＋右クリック、外部リンク L、アンカー M、リンク設定オフでは専用メニューが出ないことを確認する。Code View の原文に変更がないことも確認する。

### 相対パスのコピー

`src/markdown-copy.js` は基準の親フォルダ列と参照先の列を ID で比較する。共通部分より下の基準側の階層数だけ `../` を出力し、参照先側の各名前を URL 用に変換して連結する。同名の別フォルダや、ファイルとフォルダで同じ数字の ID がある場合を区別する。基準の登録と解除はセッションに限定し、コピー時に再取得した情報だけを使う。

実機では Project/docs/design.md を基準にして、Project/images/architecture.png の画像記法が `![architecture.png](../images/architecture.png)` になることを確認する。docs/notes.md と Project/notes.md の相対パスがそれぞれ `./notes.md` と `../notes.md` になること、基準を Project/README.md に切り替えると画像パスが `./images/architecture.png` に変わることも確認する。テスト用文書に貼り付けてプレビューし、最後に基準を解除する。

[コピー確認手順](コピー確認手順.md)の全項目について、利用者から実機で問題なく動作したとの報告を受けた。Box と Chrome の両メニュー、別フォルダや同名ファイルの参照、日本語・記号の扱い、基準の変更・解除、対象外の形式でのエラー表示を確認した。Split View に貼り付けた画像とリンクは、自動保存後の再読み込みでも正常に機能した。

### リンク切れチェック

ポップアップは表示中のタブにプレビューの有無を問い合わせる。チェック開始時にプレビュー内の相対参照を取得し、種類と元のパスでまとめる。専用ポートで既存のパス解決を最大3件ずつ実行し、ファイル本体は取得しない。再チェック時には新しいポートで一覧を取り直す。403 と確認不能を区別し、取得成功した一覧に候補がないときだけ「見つからない」とする。結果は画面内に限り、ポート切断時には処理を中止する。

1. Project/README.md の Preview と Split で「Markdown リンク切れチェック」を実行する。J の missing.png と K の not-found.md が「見つからない」、L の外部 URL と M のページ内リンクは対象外。R は画像とリンクの両方が対象。
2. 結果行を押すと該当箇所に移動する。本文が書き換わらないことを確認する。再チェック、Esc、表示モード切り替えも試す。
3. 画像だけを無効にするとリンクだけが対象になる。両方を無効にした場合や Code View ではボタンが出ない。最後に元の設定に戻す。

模擬画面の撮影には BoxUtils 直下で `MARKDOWN_REPORT_SHOT=docs/ja/markdown-link-check.png npm run test:markdown` を使う。日本語の画像を更新する際は Chrome の表示言語を確認する。

利用者から Project/README.md を使ったリンク切れチェックの実機確認で問題はなかったとの報告を受けた。

### Markdown 目次

`src/markdown-dialog.js` に目次とリンク検査のダイアログ、本文への移動処理をまとめた。プレビュー内にある h1〜h6 を文書順に読み、見出しノードを直接参照する。編集領域に ID を設定しない。見出しの監視は目次を開いている間に限る。画像・リンクの補正が無効でも目次は利用できる。

1. テスト用に `Project/outline.md` だけを Box に追加する。Preview と Split でポップアップから目次を開く。見出しが 11 件あり、コードブロック内の行が入っていないことを確認する。
2. 「認証」を検索し、H4 からは「1 件目」、H3 からは「2 件目」の本文に移動することを確認する。「ａｐｉ」から Enter で「API 仕様」へ移動する。最後の H6 も確認する。
3. Code のみの画面ではボタンが出ないこと、閲覧だけで原文や版番号が変わらないことを確認する。

模擬画面の撮影は BoxUtils 直下の `MARKDOWN_OUTLINE_SHOT=docs/ja/markdown-outline.png npm run test:markdown` で行う。ダークテーマ用の保存先は `MARKDOWN_DARK_SHOT`、ポップアップは `MARKDOWN_POPUP_SHOT` で指定できる。

### Chrome 標準のサイドパネル

`src/outline.html` はウィンドウ単位で開き、アクティブな Box タブの最上位フレームに接続する。見出し取得と本文移動はダイアログと共通。DOM ノードはページ側で保持し、パネルには見出しの文字列・階層・位置と一覧の世代を渡す。タブ切り替えで接続を破棄する。ストアの sidePanel 権限の説明には「Box の Markdown プレビューを読みながら、Chrome のサイドパネルで目次を表示・検索し、選択した見出しに移動するため」を使用できる。

実機確認は拡張機能と Box タブを再読み込みしてから行う。

1. Project/outline.md の Preview で「サイドパネルで目次を開く」を選び、11 件が表示されることを確認する。
2. 最上位を折りたたみ、「認証」で検索する。2 件の候補から別々の位置に移動でき、目次は開いたままになる。検索を消すと折りたたみが戻る。
3. 展開して本文をスクロールし、強調位置を確認する。Split でテスト文書の見出しを編集し、目次が追従することを確認する（Box が自動保存するためテスト用コピーを使う）。
4. Code、フォルダ、別タブで古い目次が消え、Preview に戻ると再表示されることを確認する。パネルを閉じ、従来のダイアログも使えることを確認する。

### 閲覧専用ビューアの検証

`src/reader.html` から専用ポートを開き、`src/markdown-worker.js` でファイル種別、容量、ダウンロード可否を確認してから原文を取得する。Box のエディタ、ロック、解除、共有リンク作成の API は呼ばない。相対参照は既存の markdownLookup を使う。Marked のトークンから許可した要素だけを DOM で組み立て、文書の HTML は挿入しない。

`src/vendor/marked.esm.js` と `marked.LICENSE` は `npm pack marked@18.4.4 --ignore-scripts` の `package/lib/marked.esm.js` と `package/LICENSE`。更新時は両方を入れ替え、配布 ZIP に含まれることを確認する。

1. テスト用の Project/README.md を開いている標準エディタをすべて閉じ、一覧で事前のロックがないことを確認する。
2. ファイル行を右クリックし、BoxUtils から閲覧専用で開く。一覧を更新し、ロック表示がないことを確認する。可能なら別ユーザーがそのまま編集できることを確認する。
3. 画像・目次・原文と notes.md への相対リンクを試す。別ユーザーの保存後は「再読み込み」で確認する。「Box で編集」はロック確認後にだけ試す。
4. 自動テストは `npm run test:browser -- --grep '閲覧専用で開き'`。モックで Box API の GET と通信先を検査する。実サービスのロック状態は別途確認する。

初版の右クリック起動、閲覧中のロックなし、相対画像・リンクはユーザーの Box 実機で確認済み。以下は追加機能の実機確認項目。

- 「Markdown」で Markdown の開き方をオンにして保存。フォルダ一覧の README.md のファイル名を通常クリックし、一覧のまま別タブが開くことと、ロックがないことを確認する。オフ、別形式、修飾キー、名前変更、行選択は Box のまま。
- outline.md の閲覧専用ビューアでサイドパネルを開き、11 件の見出し、見出しへの移動、原文との切り替え、別タブと別文書への追従を確認する。
- README.md の相対画像をクリックし、最大化、スライダー、ホイール、Esc を試す。リンク付き画像はリンク先へ移動する。

### 閲覧中の版の確認

初回に取得した file_version.id を原文の取得リクエストに指定する。確認時は readerVersion ポートを都度開き、同じファイルの ID と版 ID だけを問い合わせる。非表示、別タブへの切り替え、設定オフで通信を中止する。版の違いを検知したら再読み込みまで確認を止める。

実機ではテスト用 .md を閲覧専用で開き、別のタブの Box エディタで内容を変更して保存する。閲覧タブに戻り、約 1 分以内に通知され、本文が変わらないことを確認する。「最新版を読み込む」で保存内容が反映され、通知が消えることを確認する。

### 閲覧専用のコピー・検査・再読み込み

- Project/README.md を閲覧専用で開き、コピーとポップアップのシンプル URL がともに元ファイルを指すことを確認する。独自形式や HTML リンクも試す。Alt+Shift+Y では既定形式、Alt+Shift+O では元ファイルの親フォルダが対象。
- 「リンク検査」で missing.png と not-found.md を選び、対応する本文位置に移ることを確認する。画像とリンクの設定を個別にオフにして対象が変わることを確認する。
- outline.md で「認証」の 2 件目へ移動して再読み込みし、同じ節が見えることを確認する。原文でも再読み込みを試す。テスト用文書に `[認証](./outline.md#認証-1)` を追加すれば、別文書からも確認できる。

### 閲覧専用ビューアの図・コード・数式

`src/reader-format.js` が Marked の数式トークンと描画キューを管理する。図があるときだけ同梱の `reader-mermaid.js` を Worker に読み込む。Mermaid の `stricter` を使用し、設定変更や外部参照を制限する。生成 SVG は Blob URL の画像としてのみ表示する。コードは原文と一致する span、数式は許可した MathML だけを取り込む。専用 Worker は文書ごとに最大 500 件を順次処理し、1 件 2.5 秒で打ち切る。図 12,000、数式 4,096、コード 50,000 文字を超える箇所は変換しない。

開発用の `dev/markdown/reader-worker.js`、`dev/markdown/reader-mermaid.js` または依存を更新したら BoxUtils 直下で `npm ci`、`npm run build:reader` を実行し、`src/vendor/reader-worker.js`、`src/vendor/reader-mermaid.js` と共通の `reader-worker.LICENSE` を一緒に更新する。`npm run test:browser -- --grep 閲覧専用` で確認する。実機では `Project/rendering.md` を閲覧専用で開き、図の拡大、コードの色分け、分数の表示、原文への切り替えを確認する。

数式の根号、総和、伸縮する括弧には MATH テーブルを持つ STIX Two Math を使う。`npm pack @fontsource/stix-two-math@6.0.0 --ignore-scripts` の `package/files/stix-two-math-math-400-normal.woff2` と `package/LICENSE` を `src/vendor/stix-two-math.woff2` と `src/vendor/stix-two-math.LICENSE` に同梱する。`Project/guide.md` で根号が総和の上下限を覆い、括弧が添字を囲むことを確認する。
