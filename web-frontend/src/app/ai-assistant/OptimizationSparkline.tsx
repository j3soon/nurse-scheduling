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

export function OptimizationSparkline({ points }: { points: OptimizationProgressPoint[] }) {
  const { t } = useI18n();
  if (points.length < 2) return null;
  const firstTime = points[0].elapsedSeconds;
  const lastTime = points[points.length - 1].elapsedSeconds;
  let minimum = points[0].currentBestScore;
  let maximum = minimum;
  for (const point of points) {
    minimum = Math.min(minimum, point.currentBestScore);
    maximum = Math.max(maximum, point.currentBestScore);
  }
  const path = points.map((point, index) => {
    const x = lastTime === firstTime ? 2 + index * 108 / Math.max(points.length - 1, 1)
      : 2 + (point.elapsedSeconds - firstTime) / (lastTime - firstTime) * 108;
    const y = maximum === minimum ? 14 : 26 - (point.currentBestScore - minimum) / (maximum - minimum) * 24;
    return `${x.toFixed(3)},${y.toFixed(3)}`;
  }).join(' ');
  return (
    <svg role="img" aria-label={t("Optimization score trend")} viewBox="0 0 112 28" width="112" height="28" className="block shrink-0">
      <polyline points={path} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}
