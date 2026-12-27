import React, { memo, useMemo } from 'react';
import { getColormapLUT } from './colormaps';
import { intensityFraction } from './analysisState';
import { niceTicks } from './wcs';
import { formatTick } from './plot';
function ColorbarLayer({
  size,
  plot,
  settings,
  viz,
  limits,
  unit,
  id = 'colorbar',
}) {
  const stops = useMemo(() => {
    const lut = getColormapLUT(viz.cmap, viz.invert);
    return Array.from({ length: 256 }, (_, i) => {
      const j = Math.round(intensityFraction(i / 255, viz) * 255);
      return (
        <stop
          key={i}
          offset={`${(i / 255) * 100}%`}
          stopColor={`rgb(${lut[j * 4]},${lut[j * 4 + 1]},${lut[j * 4 + 2]})`}
        />
      );
    });
  }, [viz]);
  const horizontal = settings.colorbarPosition === 'bottom',
    { fontSize, labelSize, colorbarWidth } = settings,
    span = limits.vmax - limits.vmin,
    // Below the axis titles, or in the narrow column beside the image.
    x = horizontal ? plot.left : plot.left + plot.width + 5,
    y = horizontal ? size.height - colorbarWidth - fontSize - labelSize - 9 : plot.top,
    w = horizontal ? plot.width : colorbarWidth,
    h = horizontal ? colorbarWidth : plot.height,
    length = horizontal ? w : h,
    color = settings.color || 'var(--disco-wcs-axis)';
  const ticks = niceTicks(limits.vmin, limits.vmax, Math.max(2, Math.min(6, Math.floor(length / (fontSize * 5)))))
    .filter((v) => v >= limits.vmin && v <= limits.vmax && span > 0);
  const step = ticks.length > 1 ? ticks[1] - ticks[0] : span;
  const place = (along, away) => horizontal
    ? { x: x + along, y: y + h + away }
    : { transform: `translate(${x + w + away},${y + h - along}) rotate(-90)` };
  return (
    <svg
      className="science-axes colorbar-layer"
      xmlns="http://www.w3.org/2000/svg"
      width={size.width}
      height={size.height}
      aria-label={`Intensity (${unit || 'unknown units'})`}
    >
      <defs>
        <linearGradient id={id} x1="0" y1={horizontal ? '0' : '1'} x2={horizontal ? '1' : '0'} y2="0">
          {stops}
        </linearGradient>
      </defs>
      <rect x={x} y={y} width={w} height={h} fill={`url(#${id})`} stroke={color} />
      {ticks.map((v) => {
        const along = ((v - limits.vmin) / span) * length,
          label = formatTick(v, step),
          half = label.length * fontSize * 0.29;
        return (
          <g key={v}>
            <path d={horizontal ? `M${x + along},${y + h}v-4` : `M${x + w},${y + h - along}h-4`} stroke={color} />
            {along >= half - 6 && along <= length - half + 6 && (
              <text {...place(along, fontSize + 1)} textAnchor="middle" style={{ fontSize, fill: color }}>{label}</text>
            )}
          </g>
        );
      })}
      <text {...place(length / 2, fontSize + labelSize + 4)} textAnchor="middle" style={{ fontSize: labelSize, fill: color }}>
        {unit || 'unknown units'}
      </text>
    </svg>
  );
}
/** Its 256 colours are costly to paint: only a change of size, scale or colours draws it again. */
export default memo(ColorbarLayer);
