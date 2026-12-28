"use client";

import { useEffect, useRef } from "react";

/**
 * An <svg> plot whose lettering and dots keep their size at every width.
 *
 * Plots here are drawn in a fixed viewBox and stretched to their panel, so a 9px
 * axis label came out at 4px on a phone and 35px on a wide monitor. This
 * measures the stretch and hands the inverse to CSS (`.plot-svg` in
 * globals.css); the lines still fill the panel, only text and dots are undone.
 */
export default function PlotSvg({ className, children, ...rest }: React.SVGProps<SVGSVGElement>) {
  const ref = useRef<SVGSVGElement>(null);
  const stretched = rest.preserveAspectRatio === "none";
  const autoHeight = rest.style?.height === undefined || rest.style.height === "auto";

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const fit = () => {
      const box = el.viewBox.baseVal, r = el.getBoundingClientRect();
      if (!box?.width || !box.height || !r.width || !r.height) return;
      const sx = r.width / box.width, sy = r.height / box.height;
      const s = Math.min(sx, sy);
      el.style.setProperty("--plot-tx", String(1 / (stretched ? sx : s)));
      el.style.setProperty("--plot-ty", String(1 / (stretched ? sy : s)));
    };
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [rest.viewBox, stretched]);

  return (
    <svg ref={ref} {...rest} className={`plot-svg${stretched && autoHeight ? " plot-auto" : ""}${className ? ` ${className}` : ""}`}>
      {children}
    </svg>
  );
}
