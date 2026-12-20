"""Serialize and replay complete schedule assignments."""

# This file is part of Nurse Scheduling Project, see <https://github.com/j3soon/nurse-scheduling>.
#
# Copyright (C) 2023-2026 Johnson Sun
#
# This program is free software: you can redistribute it and/or modify
# it under the terms of the GNU Affero General Public License as
# published by the Free Software Foundation, either version 3 of the
# License, or (at your option) any later version.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
# GNU Affero General Public License for more details.
#
# You should have received a copy of the GNU Affero General Public License
# along with this program.  If not, see <https://www.gnu.org/licenses/>.

# This test is mostly AI generated.

import csv
import hashlib
import json
from collections.abc import Mapping
from datetime import timedelta
from pathlib import Path

from nurse_scheduling.constants import OFF
from nurse_scheduling.loader import load_schedule_spec

ASSIGNMENT_FIXTURE_SCHEMA_VERSION = 2
PERSON_ID_HEADER = "Person ID"


def _scenario_sha256(file_content: bytes) -> str:
    """Identify Schedule Spec text independently of checkout line endings."""
    return hashlib.sha256(file_content.replace(b"\r\n", b"\n")).hexdigest()


def write_assignment_fixture(
    path: Path,
    file_content: bytes,
    solution: Mapping[tuple[int, int, int], int],
    score: int,
) -> Path:
    """Write an assignment grid and return the path to its replay metadata."""
    scenario = load_schedule_spec(file_content)
    start_date = scenario.dates.range.startDate
    n_days = (scenario.dates.range.endDate - start_date).days + 1
    shift_ids = [str(shift_type.id) for shift_type in scenario.shiftTypes.items]
    n_shift_types = len(shift_ids)
    n_people = len(scenario.people.items)
    expected_keys = {
        (day, shift_type, person)
        for day in range(n_days)
        for shift_type in range(n_shift_types)
        for person in range(n_people)
    }
    provided_keys = set(solution)
    if provided_keys != expected_keys:
        raise ValueError(
            "Solution keys must exactly match the scenario shift variables: "
            f"{len(expected_keys - provided_keys)} missing and "
            f"{len(provided_keys - expected_keys)} unexpected."
        )

    rows = []
    for person, person_item in enumerate(scenario.people.items):
        shifts = []
        for day in range(n_days):
            selected_shift_types = []
            for shift_type in range(n_shift_types):
                value = solution[(day, shift_type, person)]
                if value not in (0, 1):
                    raise ValueError(f"Invalid solution value: {value}")
                if value == 1:
                    selected_shift_types.append(shift_type)
            if len(selected_shift_types) > 1:
                raise ValueError(f"Person index {person} has multiple shifts on day index {day}.")
            shifts.append(shift_ids[selected_shift_types[0]] if selected_shift_types else OFF)
        rows.append([str(person_item.id), *shifts])

    dates = [str(start_date + timedelta(days=day)) for day in range(n_days)]
    with path.open("w", encoding="utf-8", newline="") as csv_file:
        writer = csv.writer(csv_file, lineterminator="\n")
        writer.writerow([PERSON_ID_HEADER, *dates])
        writer.writerows(rows)

    metadata_path = path.with_suffix(".meta.json")
    metadata = {
        "schemaVersion": ASSIGNMENT_FIXTURE_SCHEMA_VERSION,
        "scenarioSha256": _scenario_sha256(file_content),
        "capturedScore": score,
    }
    metadata_path.write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")
    return metadata_path


def read_assignment_fixture(
    path: Path,
    file_content: bytes,
) -> tuple[dict[tuple[int, int, int], int], int]:
    """Return a complete indexed solution and expected score from a fixture."""
    metadata = json.loads(path.with_suffix(".meta.json").read_text(encoding="utf-8"))
    if not isinstance(metadata, dict):
        raise TypeError("Assignment fixture metadata must be an object.")
    if metadata.get("schemaVersion") != ASSIGNMENT_FIXTURE_SCHEMA_VERSION:
        raise ValueError(f"Unsupported assignment fixture schema version: {metadata.get('schemaVersion')!r}")
    if metadata.get("scenarioSha256") != _scenario_sha256(file_content):
        raise ValueError("Assignment fixture does not match the scenario content.")
    expected_score = metadata.get("expectedScore", metadata.get("capturedScore"))
    if not isinstance(expected_score, int) or isinstance(expected_score, bool):
        raise TypeError("Assignment fixture score must be an integer.")

    scenario = load_schedule_spec(file_content)
    start_date = scenario.dates.range.startDate
    n_days = (scenario.dates.range.endDate - start_date).days + 1
    expected_header = [PERSON_ID_HEADER, *(str(start_date + timedelta(days=day)) for day in range(n_days))]
    rows_by_person = {}
    with path.open(encoding="utf-8", newline="") as csv_file:
        reader = csv.reader(csv_file, strict=True)
        if next(reader, None) != expected_header:
            raise ValueError("Assignment fixture header must contain Person ID and the scenario dates in order.")
        for row in reader:
            if len(row) != len(expected_header):
                raise ValueError(f"Assignment row {reader.line_num} must contain one person ID and {n_days} shifts.")
            person_id, *shifts = row
            if person_id in rows_by_person:
                raise ValueError(f"Duplicate assignment row for person: {person_id!r}")
            rows_by_person[person_id] = shifts

    expected_people = {str(person.id) for person in scenario.people.items}
    provided_people = set(rows_by_person)
    if provided_people != expected_people:
        raise ValueError(
            "Assignment fixture people must exactly match the scenario: "
            f"{len(expected_people - provided_people)} missing and "
            f"{len(provided_people - expected_people)} unexpected."
        )

    shift_type_indices = {str(shift_type.id): index for index, shift_type in enumerate(scenario.shiftTypes.items)}
    n_shift_types = len(shift_type_indices)
    solution = {
        (day, shift_type, person): 0
        for day in range(n_days)
        for shift_type in range(n_shift_types)
        for person in range(len(scenario.people.items))
    }
    for person, person_item in enumerate(scenario.people.items):
        for day, shift_type_id in enumerate(rows_by_person[str(person_item.id)]):
            if shift_type_id == OFF:
                continue
            if shift_type_id not in shift_type_indices:
                raise ValueError(f"Unknown shift type in assignment fixture: {shift_type_id!r}")
            solution[(day, shift_type_indices[shift_type_id], person)] = 1

    return solution, expected_score
