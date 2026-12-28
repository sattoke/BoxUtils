# レビュー手順

> [!TIP]
> 修正がある場合は、原稿を更新して再度レビューを依頼します。

```mermaid
flowchart LR
  A[原稿] --> B{レビュー}
  B -->|承認| C[公開]
  B -->|修正| A
  style C fill:#dcfce7,stroke:#16803c,color:#14532d
```

## 進捗の計算

確認済みの項目が $n$ 件、全体が $N$ 件なら、進捗率は $\frac{n}{N} \times 100$ % です。

```js
const progress = (done, total) => Math.round(done / total * 100);
console.log(progress(18, 24)); // 75
```
