/*
 * This file is part of Nurse Scheduling Project, see <https://github.com/j3soon/nurse-scheduling>.
 *
 * Copyright (C) 2023-2026 Johnson Sun
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Affero General Public License as
 * published by the Free Software Foundation, either version 3 of the
 * License, or (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

// This code is mostly AI generated.

'use client';

import type { OptimizationProgressPoint } from '@/components/OptimizationProgressChart';
import { useI18n } from '@/i18n/I18nProvider';

export function OptimizationSparkline({ points, completed = false }: { points: OptimizationProgressPoint[]; completed?: boolean }) {
  const { t } = useI18n();
  if (points.length < 2) return null;
  const { width, height, inset, bottom } = completed
    ? { width: 332, height: 60, inset: 4, bottom: 46 }
    : { width: 112, height: 28, inset: 2, bottom: 26 };
  const firstTime = points[0].elapsedSeconds;
  const lastTime = points[points.length - 1].elapsedSeconds;
  let minimum = points[0].currentBestScore;
  let maximum = minimum;
  for (const point of points) {
    minimum = Math.min(minimum, point.currentBestScore);
    maximum = Math.max(maximum, point.currentBestScore);
  }
  const coordinates = points.map((point, index) => {
    const timeFraction = lastTime === firstTime ? index / (points.length - 1)
      : (point.elapsedSeconds - firstTime) / (lastTime - firstTime);
    const scoreFraction = maximum === minimum ? 0.5 : (point.currentBestScore - minimum) / (maximum - minimum);
    const x = inset + timeFraction * (width - 2 * inset);
    const y = bottom - scoreFraction * (bottom - inset);
    return { x: x.toFixed(3), y: y.toFixed(3) };
  });
  const last = coordinates[coordinates.length - 1];
  const plot = (
    <svg role="img" aria-label={t("Optimization score trend")} viewBox={`0 0 ${width} ${height}`} width={width} height={height} className={completed ? undefined : "block shrink-0"}>
      {completed && <line x1="2" y1="55" x2="330" y2="55" />}
      <polyline points={coordinates.map(({ x, y }) => `${x},${y}`).join(' ')} fill="none" stroke="currentColor"
        strokeWidth={completed ? 2.5 : 2} strokeLinecap={completed ? "round" : undefined} strokeLinejoin="round" />
      {completed && <circle cx={last.x} cy={last.y} r="3.6" />}
    </svg>
  );
  if (!completed) return plot;
  return (
    <figure className="optimizer-score-chart">
      <figcaption>{t("Best score over time")}</figcaption>
      {plot}
    </figure>
  );
}
