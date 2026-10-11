import { useEffect, useRef } from "react";
import { catalogById } from "../../config/catalog";

export function FurniturePreview({ catalogId }: { catalogId: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const definition = catalogById.get(catalogId);
    const ctx = canvas?.getContext("2d");
    if (!canvas || !definition || !ctx) return;
    ctx.clearRect(0, 0, 180, 110);
    ctx.imageSmoothingEnabled = false;
    if (
      definition.category === "wallpaper" ||
      definition.category === "floor"
    ) {
      ctx.fillStyle = definition.accent;
      ctx.fillRect(48, 14, 84, 82);
      ctx.fillStyle = definition.color;
      ctx.fillRect(51, 17, 78, 76);
      ctx.fillStyle = definition.accent;
      for (let y = 31; y < 92; y += 16) ctx.fillRect(51, y, 78, 2);
      if (definition.category === "floor")
        for (let x = 66; x < 130; x += 25) ctx.fillRect(x, 17, 2, 76);
    }
  }, [catalogId]);
  const definition = catalogById.get(catalogId);
  if (definition && !['wallpaper', 'floor'].includes(definition.category))
    return <img className="furniture-model-preview" src={`/models/previews/${catalogId}.png`} width={180} height={110} alt="" aria-hidden="true" loading="lazy" draggable={false} />;
  return <canvas ref={ref} width={180} height={110} aria-hidden="true" />;
}
