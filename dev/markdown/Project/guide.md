# 原稿レビューの進め方

> [!IMPORTANT]
> 公開前に、担当者の承認を得てください。

```mermaid
flowchart LR
  A[原稿] --> B{レビュー}
  B -->|承認| C[公開]
  B -->|修正| A
  style C fill:#dcfce7,stroke:#16803c,color:#14532d
```

## レビュー時間のばらつき

原稿 $n$ 件のレビュー時間を $t_i$、平均を $\bar{t}$ とすると、標本標準偏差は次の式で求められます。

$$
s = \sqrt{\frac{1}{n-1} \sum_{i=1}^{n} \left(t_i - \bar{t}\right)^2} = \sqrt{\frac{100+25+25+100}{4-1}} \approx 9.1
$$

20 分、35 分、25 分、40 分の 4 件では、平均は 30 分、標本標準偏差は約 9.1 分です。

```js
const minutes = [20, 35, 25, 40];
const mean = minutes.reduce((sum, t) => sum + t, 0) / minutes.length;
const variance = minutes.reduce((sum, t) => sum + (t - mean) ** 2, 0) / (minutes.length - 1);
console.log(Math.sqrt(variance).toFixed(1)); // 9.1
```
