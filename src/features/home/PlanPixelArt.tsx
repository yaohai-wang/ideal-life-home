/** Small grid-drawn sprites share the room's oak, parchment and leaf palette. */
export function PlanPixelGlyph({ name }: { name: "select" | "wall" | "door" | "rotate" }) {
  const paths = {
    select: "M2 1h2v2h2v2h2v2h2v2h2v2H8v4H6v-4H4v2H2zm2 3v5h2V7h2V6H6V4z",
    wall: "M1 2h14v3H1zm0 4h4v3H1zm5 0h5v3H6zm6 0h3v3h-3zM1 10h8v3H1zm9 0h5v3h-5z",
    door: "M2 1h12v14h-3V4H5v11H2zm5 8h2v2H7z",
    rotate: "M4 1h7v2H4zM2 3h2v4H2zM0 7h6v2H2zm11-4h2v2h-2zm2 2h2v6h-2zm-2 6h2v2h-2zm-7 2h7v2H4zm-2-2h2v2H2z",
  };
  return <svg className="plan-pixel-glyph" viewBox="0 0 16 16" width="18" height="18" fill="currentColor" shapeRendering="crispEdges" aria-hidden="true" focusable="false"><path d={paths[name]} fillRule="evenodd" /></svg>;
}

export function PlanFurnitureArt({ kind, x = 0, y = 0, width = 24, height = 20 }: { kind: string; x?: number; y?: number; width?: number; height?: number }) {
  const oak = "#80512f", dark = "#563820", wood = "#c18b46", light = "#efc879", paper = "#fff1cc", green = "#809b4d";
  const cabinet = <><path fill={dark} d="M1 1h22v17H1z" /><path fill={wood} d="M2 2h20v14H2z" /><path fill={light} d="M2 2h20v3H2z" /><path fill={oak} d="M2 15h20v2H2zM3 17h3v3H3zM18 17h3v3h-3z" /></>;
  let drawing;
  if (kind === "vision" || kind === "future" || kind === "gallery") {
    drawing = <>{cabinet}<path fill={kind === "future" ? "#8bb7ad" : "#d6b272"} d="M3 4h18v10H3z" />
      {kind === "vision" ? <><path fill={paper} d="M4 5h6v7H4zM14 6h6v7h-6z" /><path fill="#8d9e5b" d="M12 5h5v5h-5z" /><path fill="#b77840" d="M5 7h4v1H5zM15 8h4v1h-4z" /></>
        : kind === "future" ? <><path fill="#5e813e" d="M3 12h3v-2h4v2h3v-2h4V8h4v6H3z" /><path fill={paper} d="M8 9h6v5H8z" /><path fill="#b56935" d="M7 8h2V6h4v2h2v2H7z" /></>
          : <><path fill={oak} d="M4 5h6v7H4zM13 5h7v7h-7z" /><path fill={paper} d="M5 6h4v5H5zM14 6h5v5h-5z" /><path fill={green} d="M5 8h2v2H5zM15 8h3v2h-3z" /></>}
    </>;
  } else if (kind === "journal" || /desk|table|workbench/.test(kind)) {
    drawing = <><path fill={dark} d="M1 2h22v14H1zM3 16h3v3H3zM18 16h3v3h-3z" /><path fill={wood} d="M2 3h20v11H2z" /><path fill={light} d="M2 3h20v2H2z" /><path fill={oak} d="M3 11h18v1H3z" /><path fill="#587854" d="M9 5h9v7H9z" /><path fill={paper} d="M10 5h3v6h-3zM14 5h3v6h-3zM4 6h3v3H4z" /><path fill={dark} d="M11 16h5v3h-5z" /><path fill="#72934a" d="M10 17h7v3h-7z" /></>;
  } else if (kind === "archive" || /shelf|cabinet|wardrobe/.test(kind)) {
    drawing = <>{cabinet}<path fill={dark} d="M3 4h18v11H3z" /><path fill="#819853" d="M4 5h3v4H4zM12 11h3v4h-3z" /><path fill="#ba6c3c" d="M8 5h3v4H8zM4 11h4v4H4z" /><path fill={paper} d="M12 5h3v4h-3zM16 11h4v4h-4z" /><path fill="#759a93" d="M16 5h4v4h-4zM9 11h2v4H9z" /><path fill={wood} d="M3 9h18v2H3z" /></>;
  } else if (kind === "wallet") {
    drawing = <>{cabinet}<path fill={oak} d="M4 6h16v1H4zM4 11h16v1H4z" /><path fill={paper} d="M10 8h4v2h-4zM10 13h4v1h-4z" /><path fill={dark} d="M8 0h7v7H8z" /><path fill="#dda144" d="M9 1h5v5H9z" /><path fill="#ffe8a0" d="M10 2h2v2h-2zM17 3h4v3h-4z" /></>;
  } else if (/plant|fern|cactus|tree|flower/.test(kind)) {
    drawing = <><path fill={dark} d="M7 12h11v6H7zM9 18h7v2H9z" /><path fill="#b7743e" d="M8 13h9v4H8z" /><path fill="#e5b364" d="M7 11h11v2H7z" /><path fill="#496d34" d="M10 3h4v10h-4zM5 5h5v5H5zM14 1h4v7h-4zM14 8h6v3h-6z" /><path fill="#8dad57" d="M5 5h3v3H5zM10 2h3v5h-3zM15 1h2v4h-2zM17 8h3v2h-3z" /></>;
  } else if (/bed|sofa|couch/.test(kind)) {
    drawing = <><path fill={dark} d="M2 0h20v20H2z" /><path fill={wood} d="M3 1h18v18H3z" /><path fill={paper} d="M4 3h16v5H4z" /><path fill="#6f8b49" d="M4 8h16v9H4z" /><path fill="#a0b56d" d="M4 8h16v2H4z" /><path fill="#d4df9e" d="M5 4h5v2H5zM13 4h6v2h-6z" /></>;
  } else if (/rug/.test(kind)) {
    drawing = <><path fill={oak} d="M0 1h24v18H0z" /><path fill="#dfbe77" d="M1 2h22v16H1z" /><path fill="#9aab65" d="M3 4h18v12H3z" /><path fill="#dfe0ac" d="M5 6h14v8H5z" /><path fill="#9aab65" d="M10 8h4v4h-4z" /></>;
  } else {
    drawing = <>{cabinet}<path fill={light} d="M5 4h3v11H5zM16 4h3v11h-3z" /><path fill={oak} d="M3 7h18v1H3zM3 11h18v1H3z" /><path fill="#f5dda1" d="M10 7h4v5h-4z" /><path fill={wood} d="M11 8h2v1h-2z" /></>;
  }
  return <svg className="plan-furniture-art" x={x} y={y} width={width} height={height} viewBox="0 0 24 20" preserveAspectRatio="none" shapeRendering="crispEdges" aria-hidden="true" focusable="false">{drawing}</svg>;
}
