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

import { normalizeEndpoint, PRODUCTION_BACKEND_API_URL, SECONDARY_BACKEND_API_URL } from './serverSelection';

const FORMER_HOSTED_DEFAULTS = [PRODUCTION_BACKEND_API_URL, SECONDARY_BACKEND_API_URL];

export function isSavedHostedDefaultList(servers: readonly unknown[], selection: unknown): boolean {
  return selection === 'auto'
    && servers.length === FORMER_HOSTED_DEFAULTS.length
    && servers.every((server, index) => (
      typeof server === 'object' && server !== null
      && 'endpoint' in server && typeof server.endpoint === 'string'
      && Object.keys(server).length === 1
      && normalizeEndpoint(server.endpoint) === FORMER_HOSTED_DEFAULTS[index]
    ));
}
