import React from "react";
import Svg, { Rect, Text as SvgText, Line } from "react-native-svg";

export interface BarDataPoint {
  label: string;
  value: number;
  color?: string;
}

interface SimpleBarChartProps {
  data: BarDataPoint[];
  width: number;
  height?: number;
  barColor?: string;
  labelColor?: string;
  valueColor?: string;
  axisColor?: string;
}

/**
 * Lightweight bar chart built on react-native-svg (already installed).
 * Renders value labels above each bar and category labels below.
 */
export function SimpleBarChart({
  data,
  width,
  height = 180,
  barColor = "#0d6e4a",
  labelColor = "#94a3b8",
  valueColor = "#0d6e4a",
  axisColor = "#e2e8f0",
}: SimpleBarChartProps) {
  if (!data.length) return null;

  const PAD = { top: 28, bottom: 38, left: 8, right: 8 };
  const chartW = width - PAD.left - PAD.right;
  const chartH = height - PAD.top - PAD.bottom;

  const maxVal = Math.max(...data.map((d) => d.value), 1);
  const slotW = chartW / data.length;
  const barW = Math.max(6, slotW * 0.55);
  const baseY = PAD.top + chartH;

  return (
    <Svg width={width} height={height}>
      {/* Baseline */}
      <Line
        x1={PAD.left}
        y1={baseY}
        x2={PAD.left + chartW}
        y2={baseY}
        stroke={axisColor}
        strokeWidth={1}
      />

      {data.map((d, i) => {
        const barH = Math.max(2, (d.value / maxVal) * chartH);
        const x = PAD.left + i * slotW + (slotW - barW) / 2;
        const y = baseY - barH;
        const midX = x + barW / 2;
        const fill = d.color ?? barColor;

        return (
          <React.Fragment key={i}>
            <Rect x={x} y={y} width={barW} height={barH} fill={fill} rx={3} ry={3} />

            {/* Value label above bar */}
            {d.value > 0 && (
              <SvgText
                x={midX}
                y={y - 5}
                textAnchor="middle"
                fontSize={9}
                fill={valueColor}
                fontWeight="bold"
              >
                {d.value % 1 === 0 ? String(d.value) : d.value.toFixed(1)}
              </SvgText>
            )}

            {/* Category label below baseline */}
            <SvgText
              x={midX}
              y={height - 6}
              textAnchor="middle"
              fontSize={9}
              fill={labelColor}
            >
              {d.label}
            </SvgText>
          </React.Fragment>
        );
      })}
    </Svg>
  );
}
