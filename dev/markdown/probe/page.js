// Page-policy check only. No access to extension messages or document content.
(() => {
  let pending;
  async function test() {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const blob = await new Promise((resolve) => canvas.toBlob(resolve));
    const url = URL.createObjectURL(blob);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      return image.naturalWidth === 1;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  document.addEventListener("bu-md-check-policy", async () => {
    pending ??= test().catch(() => false);
    document.dispatchEvent(
      new CustomEvent("bu-md-check-result", { detail: await pending }),
    );
  });
})();
