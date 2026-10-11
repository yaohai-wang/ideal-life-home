import * as THREE from "three";

/** Subtle, deterministic grain and plaster with filtered world-scale sampling. */
export function createCottageTexture(kind: "wood" | "planks" | "plaster" | "garden") {
  const canvas = document.createElement("canvas");
  canvas.width = kind === "planks" ? 256 : 128;
  canvas.height = kind === "wood" ? 64 : 128;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingEnabled = false;
  let seed = 7391;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const fill = (color: string, x: number, y: number, w: number, h: number) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  };
  if (kind === "garden") {
    fill("#48b8f2", 0, 0, 128, 128);
    for (const [x, y] of [[9, 17], [82, 10], [58, 35]]) {
      fill("#fff7dc", x, y, 24, 7);
      fill("#fff7dc", x + 4, y - 5, 13, 6);
    }
    ctx.fillStyle = "#73a7c8";
    ctx.beginPath();
    ctx.moveTo(0, 81); ctx.lineTo(37, 44); ctx.lineTo(73, 80);
    ctx.lineTo(102, 53); ctx.lineTo(128, 78); ctx.lineTo(128, 111);
    ctx.lineTo(0, 111); ctx.fill();
    fill("#77a92d", 0, 91, 128, 37);
    fill("#b4cf45", 0, 108, 128, 20);
    for (let i = 0; i < 24; i++) {
      const x = Math.floor(random() * 128), y = 59 + Math.floor(random() * 44);
      fill(i % 2 ? "#376e33" : "#438633", x + 5, y + 8, 4, 29);
      fill(["#3f8c3c", "#73b733", "#9bc63a"][i % 3], x, y, 17, 19);
      fill("#b7d447", x + 2, y + 1, 9, 5);
    }
    for (let i = 0; i < 25; i++)
      fill(i % 3 ? "#f8eac2" : "#ebbe42", Math.floor(random() * 128), 107 + Math.floor(random() * 21), 2, 2);
  } else if (kind === "plaster") {
    fill("#faf6e9", 0, 0, 128, 128);
    for (let i = 0; i < 130; i++) {
      const shade = Math.floor(238 + random() * 13);
      fill(`rgb(${shade},${shade},${shade})`, Math.floor(random() * 64) * 2, Math.floor(random() * 64) * 2, 2 + Math.floor(random() * 3) * 2, 2);
    }
  } else {
    fill("#ece5d7", 0, 0, canvas.width, canvas.height);
    const rowHeight = kind === "planks" ? 16 : 64;
    for (let y = 0; y < canvas.height; y += rowHeight) {
      const tint = Math.floor(218 + random() * 24);
      fill(`rgb(${tint},${tint},${tint})`, 0, y, canvas.width, rowHeight);
      if (kind === "planks") {
        fill("#b6a88e", 0, y, canvas.width, 1);
        fill("#fff6dd", 0, y + 1, canvas.width, 1);
        for (let x = (y / rowHeight) % 2 ? 42 : 0; x < canvas.width; x += 85)
          fill("#bcad93", x, y, 1, rowHeight);
      }
      for (let j = 0; j < 27; j++) {
        const shade = Math.floor(214 + random() * 24);
        fill(`rgb(${shade},${shade},${shade})`, Math.floor(random() * canvas.width), y + 2 + Math.floor(random() * (rowHeight - 3)), 3 + Math.floor(random() * 22), 1);
      }
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  if (kind === "planks") texture.repeat.set(2, 2);
  if (kind === "plaster") texture.repeat.set(3, 1);
  return texture;
}
