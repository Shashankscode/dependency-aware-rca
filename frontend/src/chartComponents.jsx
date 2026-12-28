import { useLayoutEffect, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer as RechartsResponsiveContainer,
  Scatter,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';

export {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  Scatter,
  Tooltip,
  XAxis,
  YAxis
};

export function ResponsiveContainer({
  minWidth = 0,
  minHeight = 220,
  className = '',
  ...props
}) {
  const containerRef = useRef(null);
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  const hasDimensions = dimensions.width > 0 && dimensions.height > 0;

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return undefined;
    }

    const updateDimensions = () => {
      const { width, height } = container.getBoundingClientRect();
      const nextDimensions = width > 0 && height > 0
        ? { width: Math.round(width), height: Math.round(height) }
        : { width: 0, height: 0 };
      setDimensions((current) =>
        current.width === nextDimensions.width && current.height === nextDimensions.height
          ? current
          : nextDimensions
      );
    };

    updateDimensions();
    const observer = new ResizeObserver(updateDimensions);
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={containerRef}
      className={`chart-responsive-container${className ? ` ${className}` : ''}`}
      data-chart-ready={hasDimensions}
      style={{
        width: props.width,
        height: props.height,
        minWidth,
        minHeight,
        ...props.style
      }}
    >
      {hasDimensions && (
        <RechartsResponsiveContainer
          initialDimension={dimensions}
          minWidth={minWidth}
          minHeight={minHeight}
          {...props}
        />
      )}
    </div>
  );
}
