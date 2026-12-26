# BoxUtils 0.10.0 公開前チェック

検証版は `BoxUtils-0.10.0-beta.1.zip`。正式版の公開前に下記の実機確認を行う。

## ストア向け更新案内

### 日本語

Box の一覧やパンくず、右クリックメニューからパスのコピーや Box Drive での表示ができるようになりました。複数選択した項目をまとめてコピーしたり、サブフォルダを含む一覧を階層パスと種類付きで Excel に貼り付けたりできます。コピー形式ごとのアイコンや表示順、既定の形式も設定できます。

同じフォルダや別のフォルダにあるファイル同士を比較できます。バージョン間の比較にも、拡張子ごとに指定した比較ツールを使えます。

Windows パスから Box のページを開く機能と、接続状況を確認できる環境診断を追加しました。Box の接続情報は端末ごとに保存されます。更新後は各端末の「セットアップ」で接続をご確認ください。

### English

Copy paths or open items in Box Drive from file rows, breadcrumbs and context menus. Copy several selected items at once or paste a folder listing into Excel with nested paths and item types. Customize copy preset icons, order and defaults.

Compare files within a folder or across folders. Choose comparison tools by file extension for both file and version comparisons.

You can also open Box pages from Windows paths and check connections with the new diagnostics. Box connection settings are now stored locally. Check Setup on each device after updating.

## 公開前点検の結果

| 優先度 | 確認した問題 | 対応 |
| --- | --- | --- |
| 高 | 旧設定の変換中に保存が失敗すると同期設定を失う可能性 | 保存成功後に移行済みの旧キーだけを削除。失敗時のテストを追加 |
| 高 | バッジ取得失敗時に応答ヘッダーをログ出力 | ヘッダーなどの出力を削除 |
| 中 | フォルダからプレビューへ移動後に版の比較が拒否される | 現在のタブで対象を検証し、履歴の版番号を正規化 |
| 中 | 名前変更ボタンのないファイルで秒単位の更新日時が表示されない | バージョン判定をバッジ処理に限定し、設定を有効にした時点で一覧を更新 |
| 中 | 一覧再描画時の重複取得や古い応答による別項目の表示 | 同時取得を集約し、描画前に対象を再確認 |
| 中 | 差分比較に必要なダウンロード権限の説明不足 | セットアップと README を修正 |

0.9.0 からの Chrome 権限追加は右クリック用の `contextMenus` のみ。接続情報の端末保存やキャッシュ、Helper の動作を PrivacyPolicy.md に反映した。旧版の設定ファイルは認証情報を含む場合があるため、共有しないこと。

| 検証項目 | 結果 |
| --- | --- |
| ZIP 内容・参照先とアイコン生成整合性 | 41 ファイル照合、合格 |
| 単体テスト | 21 件合格。模擬 API で 2,505 件を 3 ページで取得 |
| ZIP 展開版の Chromium テスト | 43 件合格 |
| v0.9.0 からの設定移行 | 一時プロファイルで旧版停止後に同じ場所で入れ替え。コピー形式、パス変換、端末ルート、接続情報の移行と再保存を確認 |
| BoxUtilsHelper | Go テスト 18 件合格。Linux で LibreOffice の実文書 3 形式を変換。白紙 1 枚の PPTX も抽出。Windows 連携は未確認 |

## Windows での確認手順（未実施）

1. 専用のテスト用 Chrome プロファイルで ZIP を展開し、`chrome://extensions` のデベロッパーモードから manifest.json があるフォルダを読み込む。表示が 0.10.0-beta.1 であることを確認し、開いていた Box タブは再読み込みする。
2. 展開版はストア版と ID が異なる場合がある。「セットアップ」に表示されるリダイレクト URI と CORS ドメインをテスト用 Box アプリに追加し、変更を保存する。Helper も開発者向け設定で展開版の ID を許可する。認証情報を報告やログに残さない。
3. 以下の項目を確認する。

- [ ] Box 認証と再認証、組織の承認が必要な場合の案内、環境診断を確認する。
- [ ] Box と Chrome の右クリック、行ボタン、パンくずで対象を確認する。余白は現在のフォルダ、プレビューは表示中のファイルを対象とし、フォルダで「ファイルを開く」を選んでもフォルダが開くこと。
- [ ] Windows パスから Box へ、Box から Box Drive へ移動する。日本語と空白を含む名前でも確認する。
- [ ] ファイルのダウンロードを許可し、内容に応じたバッジと差分比較を実行する。権限不足でも再認証が繰り返されないことを確認する。
- [ ] 同じ一覧で 2 件選択、別タブで比較元を指定して比較、履歴から 2 版を比較する。拡張子別ルールと既定のコマンドの使い分け、左右の順序、比較元の解除を確認する。
- [ ] 別フォルダの比較元をポップアップで開き、左右の入れ替え、解除、一覧の点線を確認。
- [ ] 「差分」でツール検出、起動、サンプル変換を確認。専用の Windows テストユーザーでキャッシュ使用量と削除、使用中ファイルの保護を確認。
- [ ] Office 前処理対応の Helper に上書き更新し、ID 保持と接続を確認。pptx でテキスト、画像、両方を選び、WinMerge で内容とページ数を確認する。Windows PowerShell での PDF 描画は実機確認が必要。
- [ ] xlsx ルールでシート別 TSV（値・数式）の行列位置と WinMerge 起動と、セル差分レポートの既定ブラウザ起動を確認する。
- [ ] 複数選択とサブフォルダ込みの一覧を Excel に貼り付け、親子関係、種類、日本語、日時を確認する。
- [ ] 大きなフォルダで進捗、応答速度、中止を確認する。中止や取得失敗で途中の結果がコピーされないこと。429 は実環境で大量リクエストを発生させず、模擬応答で確認する。
- [ ] ライト・ダークでツールバー、ポップアップと設定を確認し、設定の書き出し、読み込み、再起動後の保持を確認する。
- [ ] ストア経由の更新時に権限表示、設定保持、接続状態を確認する。展開版の入れ替えではこの経路は検証できない。

## 正式版の作成

実機確認後、VERSION を `0.10.0` にして README の開発手順に従い再ビルドする。正式 ZIP で同じテストと移行確認を再実行し、プライバシーポリシーとストア申告内容を照合する。ベータ版と正式版の manifest.version は同じため、今回のベータ ZIP はローカル検証専用とする。表示名の変更だけではストアの更新にならない。

参考資料は [Chrome のバージョン仕様](https://developer.chrome.com/docs/extensions/reference/manifest/version) と [Box のスコープ仕様](https://developer.box.com/guides/api-calls/permissions-and-errors/scopes)。
