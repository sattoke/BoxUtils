# Markdown 表示サンプル

## Mermaid

```mermaid
flowchart LR
  A[原稿] --> B{レビュー}
  B -->|承認| C[公開]
  B -->|修正| A
```

## JavaScript

```js
// 金額の計算
const total = (price, count) => price * count;
console.log("合計", total(120, 3));
```

## 数式

半径 $r$ の円の面積は $S = \pi r^2$ です。

$$
x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}
$$

## Mermaid の色指定

```mermaid
flowchart LR
  A[準備] --> B[完了]
  style B fill:#dcfce7,stroke:#16803c,color:#14532d
```

## 円グラフ

```mermaid
pie
  "完了" : 7
  "作業中" : 3
```

## ガントチャート

```mermaid
gantt
  dateFormat YYYY-MM-DD
  axisFormat %m/%d
  tickInterval 1day
  section 公開準備
  原稿作成 :a1, 2026-12-01, 3d
  レビュー :after a1, 2d
```

## 補足情報

> [!NOTE]
> レビューの結果を記録します。[^review]

> [!TIP]
> コードの右上からコピーできます。

> [!IMPORTANT]
> 公開前に **承認** が必要です。

> [!WARNING]
> 変更後は再度レビューしてください。

> [!CAUTION]
> 機密情報を含めないでください。

詳細は脚注を参照してください。[^review]

[^review]: レビュー記録には担当者と確認日を含めます。
