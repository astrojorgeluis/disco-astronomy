import React, { useId } from 'react';
import { axisValues } from './axes';
export default function AxisLayer({
  meta,
  wcs,
  view,
  height,
  plot,
  params,
  settings,
  axesVisible = true,
}) {
  const clipId = useId().replace(/:/g, '');
  const color = settings.color || 'var(--disco-wcs-axis)',
    scene = axisValues({ meta, wcs, view, height, plot, params, settings }),
    { left, top, width, height: ph } = plot,
    { fontSize, labelSize } = settings;
  const text = (size) => ({ fill: color, fontSize: size });
  const bottom = top + ph;
  // Drop a label that would run past the drawing instead of cutting it.
  const fits = (centre, label, lo, hi) => {
    const half = label.length * fontSize * 0.29;
    return centre - half >= lo && centre + half <= hi;
  };
  return (
    <svg
      className="science-axes"
      xmlns="http://www.w3.org/2000/svg"
      width="100%"
      height="100%"
      aria-label={scene.labels.join('; ')}
      style={{ fontFamily: 'var(--disco-font)' }}
    >
      <defs>
        <clipPath id={`axes-clip-${clipId}`}>
          <rect x={left} y={top} width={width} height={ph} />
        </clipPath>
      </defs>
      {[0, 1].flatMap((axis) =>
        scene.ticks[axis].map((t) => {
          const x = left + t.fraction * width,
            y = bottom - t.fraction * ph;
          return (
            <g key={`${axis}:${t.value}`}>
              {settings.showGrid && (
                <path d={scene.gridPath(axis, t.value)} fill="none" stroke={color} clipPath={`url(#axes-clip-${clipId})`} opacity=".45" />
              )}
              {axesVisible && (
                <>
                  <path d={axis ? `M${left},${y}h7` : `M${x},${bottom}v-7`} stroke={color} />
                  {axis === 0 && fits(x, t.label, 0, left + width + 24) && (
                    <text x={x} y={bottom + fontSize + 4} textAnchor="middle" style={text(fontSize)}>{t.label}</text>
                  )}
                  {axis === 1 && fits(y, t.label, 0, bottom + 24) && (
                    <text transform={`translate(${left - 6},${y}) rotate(-90)`} textAnchor="middle" style={text(fontSize)}>{t.label}</text>
                  )}
                </>
              )}
            </g>
          );
        }),
      )}
      {settings.showBorder && (
        <rect x={left} y={top} width={width} height={ph} fill="none" stroke={color} />
      )}
      {axesVisible && (
        <>
          <text x={left + width / 2} y={bottom + fontSize + labelSize + 9} textAnchor="middle" style={text(labelSize)}>
            {plot.titles?.[0] || scene.labels[0]}
          </text>
          <text transform={`translate(${labelSize},${top + ph / 2}) rotate(-90)`} textAnchor="middle" style={text(labelSize)}>
            {plot.titles?.[1] || scene.labels[1]}
          </text>
        </>
      )}
      {settings.title && (
        <text x={left + width / 2} y={settings.titleSize + 2} textAnchor="middle" style={{ ...text(settings.titleSize), fontWeight: 600 }}>
          {settings.title}
        </text>
      )}
    </svg>
  );
}
