# BoxUtils 0.9.0 アイコン調査

基準は `ed65a8b`。追跡ファイル、manifest とテンプレート、画面の HTML・JS・CSS、日英メッセージ、README と Git 履歴を照合した。旧素材は履歴で確認できる。ここでは再配布しない。

| 旧ファイル・定義 | 用途と導入経緯 | 出典・判断 | 今回の扱い |
| --- | --- | --- | --- |
| `icons/blue_folder_16.png`、`blue_folder_32.png` | 本体、ツールバー等。manifest の icons、`1a90213` | 下記 A | フォルダと矢印に交換 |
| `icons/blue_folder_48.png` | 拡張機能管理、`src/options.html` のブランド表示。初出 `1a90213`、画面追加 `44c4190` | A | 同上 |
| `icons/blue_folder_128.png` | インストール、ストア用。初出 `1a90213` | A。実際のストア掲載物は未調査 | 同上 |
| `icons/baseline_folder_open_white_48dp.png` | フォルダを開く。48×48 PNG、`4dfc363` 追加、`44c4190` で参照終了 | 下記 B | 未使用のため削除 |
| `icons/baseline_file_open_white_48dp.png` | ファイルを開く。同上 | B | 同上 |
| `icons/baseline_content_copy_white_48dp.png` | コピー用と見られる48×48 PNG。`4dfc363` 追加。ファイル名のコード参照は履歴でも未確認 | B | 同上 |
| 過去の `src/popup.html` の Material Symbols Rounded | Web・矢印・ウィンドウ・クリップボード等の操作説明。Google Fonts のフォント参照が `43f0079` 以降の履歴にあり、`6ef4be8` で廃止 | B | 既に廃止済み |
| `src/theme.js` 内の SVG パス、`src/popup.js` | `44c4190` でフォルダ、外向き矢印、設定用スライダー。コピー操作には絵柄なし | 下記 C | 開いたフォルダ、書類から出る矢印、歯車。コピーにも追加 |
| `src/theme.js`、`src/options.js` | 同じコミット。設定、重なった紙、左右矢印、タグ、差分、画面、上下矢印、端末 | C | 意味の合うモチーフを継承。チェックリスト・差分書類・虫に改善 |
| `src/options.html`、`options.css`、`popup.css`、`_locales/*/messages.json` | 並べ替え・開閉・成功・外部リンクの文字記号。`44c4190` | UI の文字・CSS、OS のフォントで描画。外部の画像参照なし | 操作は共通 SVG、状態は文字・CSS を維持 |
| `src/options.js`、`options.css`、`popup.css` | 未保存の点、進行中の回転表示等。`aee8efc`、`a3455f3` など | 文字・CSS | 状態表示を維持 |
| `src/content.js`、`_locales/*/messages.json` | Box ページの更新日時の ☆（`8299e3b` 以降）、バッジ（`0759500`）、比較順の番号・閉じる記号（`7866056`） | コードが文字と SVG を描画。Box 側のファイルアイコンはページの既存要素。生成者の詳細は不明 | 閉じる操作のみ共通 SVG 化。更新判定に使う星、番号、ユーザー設定のバッジ、Box 側の絵柄は変更なし |
| `docs/popup.png`、`docs/box-setup.svg`、`README.html` | `ed65a8b`。画面キャプチャと設定図、埋め込み HTML | この作業履歴で制作した文書用画像 | ポップアップ画像と HTML を更新。図の説明用矢印はそのまま |

コンテキストメニューの登録、独自の通知アイコン、動的なツールバー画像の差し替えは基準版で見つからなかった。ブラウザ自身の標準 UI やストアの管理画面は対象外。

## 出典と利用条件

- **A**　旧 README（`4dfc363`、`ed65a8b`）は icon rainbow「シンプルなフォルダのアイコン素材 4」を記載。対応する候補は青いフォルダだが、画像ごとの原本・加工履歴・入手時の条件は未確認。[使用条件](https://icon-rainbow.com/license/)ではアプリへの組み込みを認め、禁止事項に該当しない利用の報告は不要。クレジット不要の回答もあるが、全用途に関する個別許諾は未確認。素材としての再配布・販売、商標登録、ジェネレーター利用等に制限がある。
- **B**　README は Google Fonts の Folder Open、File Open、Content Copy を記載。ファイル名は baseline、リンクの検索条件は Rounded。正確な版・加工の有無までは確定できない。[Material Icons](https://developers.google.com/fonts/docs/material_icons) と [Material Symbols](https://developers.google.com/fonts/docs/material_symbols) は Apache License 2.0。画面上のクレジットは必須ではないが、再配布する場合は [第4条](https://www.apache.org/licenses/LICENSE-2.0#redistribution) のライセンス写し、変更ファイルの明示、該当する権利表示や NOTICE の保持等を確認する必要がある。
- **C**　前回の Codex 作業記録で座標を直接記述したことが確認できる。Git だけでは生成手段や権利帰属までは判定できない。今回の操作アイコンも座標をコードで定義し、外部パスを転用していない。

基準版の `README.md` と `README.html` に旧素材へのリンクがあり、`LICENSE` は BoxUtils 本体の MIT ライセンス。`PrivacyPolicy.md` に対象素材のクレジットはない。過去の配布物のライセンス適合性を断定する調査ではない。

## 新しい図柄と判断理由

製品用は `icons/boxutils.svg` を原版とする。明るいタブと濃い青の面でフォルダの輪郭を出し、白い矢印を一段上げてパスと移動を表した。小さなツールバーでも判別できるよう線幅を 2.6 にした。生成物は `icons/boxutils_{16,32,48,128}.png`。操作用は `icons/actions/<ID>.svg` から `src/icons.js` に生成する 24×24、線幅 2、丸い角と線端、currentColor のインライン SVG。今回 Codex が座標を直接設計した。権利帰属を判断するものではない。

| ID | 図柄と用途 |
| --- | --- |
| folder / file / settings | 開いたフォルダと紙から出る矢印で開く対象を区別。歯車を拡張機能全体の設定に使用 |
| link / web | 鎖で短い URL、地球で閲覧中の URL を区別 |
| path / folderLink / pathLink | 階層で Windows・macOS のパス、フォルダと鎖でパスと URL の併記、階層と鎖でパス自体をリンクにする書式を区別 |
| markdown / name / fileLink | M と下矢印で記法、文字入りの紙でファイル名、紙と鎖でリンク付きの名前を表現 |
| local / dual | PC 内の矢印でローカルを開く操作、分岐でリンク先が二つあることを表現 |
| setupTab / pathCopy / conversion | 手順を追うチェックリスト、複製を表す紙、変換方向を示す左右矢印 |
| badge / diff / appearance | タグで分類、紙の加減記号で変更、画面で表示設定を表現 |
| transfer / debug / guide / external | 入出力の上下矢印、バグ、マニュアル、外部へ出る矢印。ローカルで開く紙の図柄と区別 |
| up / down / grip / chevron / close | 並べ替えの方向、ドラッグ位置、展開方向、比較操作を閉じる × を表示 |

旧版との比較は一時ディレクトリで次のように準備し、`dev/icons.html` の比較欄で出力した 5 ファイルを選ぶ。既存の作業ツリーを切り替える必要はない。

```sh
old=$(mktemp -d)
git show ed65a8b:src/theme.js > "$old/theme.js"
for size in 16 32 48 128; do
  git show "ed65a8b:icons/blue_folder_$size.png" > "$old/blue_folder_$size.png"
done
echo "$old"
```
